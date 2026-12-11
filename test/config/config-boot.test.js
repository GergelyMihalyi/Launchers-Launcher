'use strict';

// lib/config/config-boot.js — the startup config chain in one call.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { useTempConfigHome } = require('../helpers/fs.js');
const { fakeLog } = require('../helpers/ipc.js');

const { dir, reset } = useTempConfigHome('gl-cfgboot-');
const config = require('../../lib/config/config.js');
const { CONFIG_VERSION } = require('../../lib/config/config-migrations.js');
const { bootConfig } = require('../../lib/config/config-boot.js');

const catalog = require('../../data/launcher-catalog.json');
const cfgFile = () => path.join(dir, 'launchers-launcher', 'config.json');

test('bootConfig — on a fresh machine: migrations run, the log shows the steps', () => {
    reset();
    const log = fakeLog();
    const res = bootConfig({ catalog, log });
    assert.equal(res.newerThanCode, false);
    assert.equal(config.get('configVersion', 0), CONFIG_VERSION);
    assert.ok(log.lines.some((l) => /Config migration: v0 →/.test(l)), log.lines.join('\n'));
});

test('bootConfig — corrupt config.json, no backup: set aside + logged, continues with a clean slate (told: backupDate null)', () => {
    reset();
    fs.mkdirSync(path.dirname(cfgFile()), { recursive: true });
    fs.writeFileSync(cfgFile(), '{ this is not json');
    const log = fakeLog();
    const res = bootConfig({ catalog, log });
    assert.deepEqual(res.configRecovery, { backupDate: null });
    assert.ok(log.lines.some((l) => l.startsWith('WARN Corrupt config.json set aside') && l.endsWith('no intact backup, starting with a clean config')),
        log.lines.join('\n'));
    assert.equal(config.get('configVersion', 0), CONFIG_VERSION);
});

const writeIn = (name, content) => {
    fs.mkdirSync(path.dirname(cfgFile()), { recursive: true });
    fs.writeFileSync(path.join(path.dirname(cfgFile()), name), content);
};

test('bootConfig — corrupt config.json + daily backups: the newest intact one restored, the chain runs on it, no bak-<today> this run', () => {
    reset();
    writeIn('config.json.bak-2026-12-01', JSON.stringify({ configVersion: CONFIG_VERSION, language: 'en', setupDone: true }));
    writeIn('config.json.bak-2026-12-03', JSON.stringify({ configVersion: CONFIG_VERSION, language: 'en', setupDone: true,
        customLaunchers: [{ id: 'steam' }], launcherOrder: 'wrong type' }));
    writeIn('config.json.bak-2026-12-04', ''); // emptied by the same power cut
    writeIn('config.json', '');
    const log = fakeLog();
    const res = bootConfig({ catalog, log });
    assert.deepEqual(res.configRecovery, { backupDate: '2026-12-03' });
    assert.equal(res.newerThanCode, false);
    assert.ok(log.lines.some((l) => l.startsWith('WARN Corrupt config.json set aside')
        && l.includes('restored from config.json.bak-2026-12-03') && l.includes('passed over: config.json.bak-2026-12-04')), log.lines.join('\n'));
    // the restored state, normalized (the wrongly typed key dropped) — the setup wizard does not come back
    assert.equal(config.get('setupDone'), true);
    assert.deepEqual(config.get('customLaunchers'), [{ id: 'steam' }]);
    assert.equal(config.get('launcherOrder', 'DROPPED'), 'DROPPED');
    // the daily backup is skipped right after the rescue: no new, misleading bak-<today>, nothing pruned
    assert.ok(log.lines.includes('Config backup: skipped — config.json was just restored from config.json.bak-2026-12-03'));
    assert.deepEqual(config.listBackups().map((b) => b.date), ['2026-12-04', '2026-12-03', '2026-12-01']);
    assert.equal(fs.readdirSync(path.dirname(cfgFile())).filter((n) => n.startsWith('config.json.corrupt-')).length, 1);
    // the next start: an intact config → nothing to tell, the daily backup runs as usual
    const next = fakeLog();
    assert.equal(bootConfig({ catalog, log: next }).configRecovery, null);
    assert.ok(next.lines.some((l) => l.startsWith('Config backup: config.json.bak-')), next.lines.join('\n'));
});

test('bootConfig — a restored backup written by newer code: the downgrade guard applies to it', () => {
    reset();
    writeIn('config.json.bak-2026-12-03', JSON.stringify({ configVersion: CONFIG_VERSION + 5, language: 'en' }));
    writeIn('config.json', '{"trunc');
    const res = bootConfig({ catalog, log: fakeLog() });
    assert.deepEqual(res.configRecovery, { backupDate: '2026-12-03' });
    assert.equal(res.newerThanCode, true);
    assert.equal(config.get('configVersion'), CONFIG_VERSION + 5);
});

test('bootConfig — a MISSING config.json is not corruption: the backups are left alone, nothing to tell', () => {
    reset();
    writeIn('config.json.bak-2026-12-03', JSON.stringify({ configVersion: CONFIG_VERSION, language: 'en', setupDone: true }));
    const log = fakeLog();
    const res = bootConfig({ catalog, log });
    assert.equal(res.configRecovery, null);
    assert.equal(config.get('setupDone', false), false);
    assert.ok(!log.lines.some((l) => l.includes('Corrupt')));
});

test('bootConfig — newer code schema (after a rollback): WARN, the migration is skipped', () => {
    reset();
    config.set('configVersion', CONFIG_VERSION + 5);
    const log = fakeLog();
    const res = bootConfig({ catalog, log });
    assert.equal(res.newerThanCode, true);
    assert.ok(log.lines.some((l) => l.startsWith('WARN Config: carries the schema of a newer launcher version')));
    assert.equal(config.get('configVersion', 0), CONFIG_VERSION + 5);
});
