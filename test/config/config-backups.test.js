'use strict';

// lib/config/config-backups.js — the daily backups of config.json (write, list, manual restore with the pre-restore undo) and the
// corrupt-file rescue from the newest intact one. XDG_CONFIG_HOME is pointed at a temp directory BEFORE the `require`.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { useTempConfigHome } = require('../helpers/fs.js');

const { reset } = useTempConfigHome('gl-xdg-');
const config = require('../../lib/config/config.js');
const backups = require('../../lib/config/config-backups.js');

test('recoverCorruptConfig — no config.json -> nothing to do', () => {
    reset();
    assert.deepEqual(backups.recoverCorruptConfig(), { recovered: false });
});

test('recoverCorruptConfig — leaves an intact config.json alone', () => {
    reset();
    config.set('theme', { theme: 'oled' });
    assert.deepEqual(backups.recoverCorruptConfig(), { recovered: false });
    assert.deepEqual(config.get('theme', null), { theme: 'oled' });
});

test('recoverCorruptConfig — sets corrupt JSON aside, get starts with a clean slate', () => {
    reset();
    fs.mkdirSync(path.dirname(config.CONFIG_FILE), { recursive: true });
    fs.writeFileSync(config.CONFIG_FILE, '{ "theme": { "theme": "neon" }, THIS IS NOT JSON');
    const r = backups.recoverCorruptConfig();
    assert.equal(r.recovered, true);
    assert.match(r.backup, /config\.json\.corrupt-\d+$/);
    assert.ok(fs.existsSync(r.backup), 'the backup was kept');
    assert.ok(!fs.existsSync(config.CONFIG_FILE), 'the corrupt file disappeared from its place');
    // the launcher starts from clean defaults here
    assert.equal(config.get('theme', 'FALLBACK'), 'FALLBACK');
});

test('recoverCorruptConfig — valid JSON but not an object (array / number) is set aside too', () => {
    reset();
    fs.mkdirSync(path.dirname(config.CONFIG_FILE), { recursive: true });
    fs.writeFileSync(config.CONFIG_FILE, '[1, 2, 3]');
    assert.equal(backups.recoverCorruptConfig().recovered, true);
    assert.ok(!fs.existsSync(config.CONFIG_FILE));
});

// --- Daily snapshot + restore ---

const cfgDir = () => path.dirname(config.CONFIG_FILE);
const day = (s) => new Date(`${s}T12:00:00`);

test('backupDaily — no config.json -> does not back up', () => {
    reset();
    assert.deepEqual(backups.backupDaily({ now: day('2026-09-20') }), { created: false });
});

test('backupDaily — one backup per day, no duplicate for identical content', () => {
    reset();
    config.set('language', 'neon');
    const a = backups.backupDaily({ now: day('2026-09-20') });
    assert.equal(a.created, true);
    assert.equal(a.name, 'config.json.bak-2026-09-20');
    // same day again -> no new one
    assert.equal(backups.backupDaily({ now: day('2026-09-20') }).created, false);
    // next day, unchanged content -> no new one
    assert.equal(backups.backupDaily({ now: day('2026-09-21') }).created, false);
    // next day, changed content -> new one
    config.set('language', 'win31');
    assert.equal(backups.backupDaily({ now: day('2026-09-22') }).created, true);
    assert.deepEqual(backups.listBackups().map((b) => b.date), ['2026-09-22', '2026-09-20']);
});

test('backupDaily — the most recent `keep` ones remain', () => {
    reset();
    for (let d = 1; d <= 7; d++) {
        config.set('language', `t${d}`);
        backups.backupDaily({ now: day(`2026-09-0${d}`), keep: 3 });
    }
    assert.deepEqual(backups.listBackups().map((b) => b.date), ['2026-09-07', '2026-09-06', '2026-09-05']);
});

test('restoreBackup — restores + puts the current one into pre-restore (undoable)', () => {
    reset();
    config.set('language', 'old');
    backups.backupDaily({ now: day('2026-09-20') });
    config.set('language', 'new');
    assert.deepEqual(backups.restoreBackup('config.json.bak-2026-09-20'), { ok: true });
    assert.equal(config.get('language'), 'old');
    const list = backups.listBackups();
    assert.equal(list[0].kind, 'pre-restore');
    // undo
    assert.deepEqual(backups.restoreBackup(list[0].name), { ok: true });
    assert.equal(config.get('language'), 'new');
});

test('restoreBackup — unknown name / path traversal / bad content rejected', () => {
    reset();
    config.set('language', 'x');
    assert.equal(backups.restoreBackup('../../etc/passwd').ok, false);
    assert.equal(backups.restoreBackup('config.json').ok, false);
    assert.equal(backups.restoreBackup('config.json.bak-2026-01-01').ok, false); // does not exist
    fs.writeFileSync(path.join(cfgDir(), 'config.json.bak-2026-01-02'), '[1,2]');
    assert.equal(backups.restoreBackup('config.json.bak-2026-01-02').ok, false);
    assert.equal(config.get('language'), 'x');
});

// --- The corrupt-config rescue: set aside + the newest intact daily backup restored ---

const writeBackup = (name, content) => {
    fs.mkdirSync(cfgDir(), { recursive: true });
    fs.writeFileSync(path.join(cfgDir(), name), typeof content === 'string' ? content : JSON.stringify(content));
};
const writeCorrupt = (content) => {
    fs.mkdirSync(cfgDir(), { recursive: true });
    fs.writeFileSync(config.CONFIG_FILE, content);
};

test('recoverCorruptConfig — a 0-byte config.json: set aside (kept), the NEWEST intact daily backup restored', () => {
    reset();
    writeBackup('config.json.bak-2026-12-05', { language: 'older' });
    writeBackup('config.json.bak-2026-12-07', { language: 'newest', customLaunchers: [{ id: 'steam' }] });
    writeCorrupt('');
    const r = backups.recoverCorruptConfig();
    assert.equal(r.recovered, true);
    assert.equal(r.restoredFrom, 'config.json.bak-2026-12-07');
    assert.equal(r.restoredDate, '2026-12-07');
    assert.deepEqual(r.skipped, []);
    assert.equal(fs.readFileSync(r.backup, 'utf8'), '', 'the corrupt file is kept as it was');
    assert.equal(config.get('language'), 'newest');
    assert.deepEqual(config.get('customLaunchers'), [{ id: 'steam' }]);
    assert.ok(fs.readFileSync(config.CONFIG_FILE, 'utf8').endsWith('}\n'), 'written whole by the store (writeAll)');
    // the backups stay as they were, and a rescue is not a manual restore: no pre-restore
    assert.deepEqual(backups.listBackups().map((b) => b.name), ['config.json.bak-2026-12-07', 'config.json.bak-2026-12-05']);
});

test('a restore (automatic rescue or manual) never brings back a run-only marker: an old self-update rollback marker', () => {
    reset();
    const marker = { fromSha: 'abc1234', appliedAt: 1 };
    writeBackup('config.json.bak-2026-12-07', { language: 'en', pendingUpdateRollback: marker });
    writeCorrupt('{"trunc');
    assert.equal(backups.recoverCorruptConfig().restoredFrom, 'config.json.bak-2026-12-07');
    assert.equal(config.get('language'), 'en');
    assert.equal(config.get('pendingUpdateRollback', 'none'), 'none');
    assert.equal(backups.restoreBackup('config.json.bak-2026-12-07').ok, true);
    assert.equal(config.get('pendingUpdateRollback', 'none'), 'none');
    assert.ok(fs.readFileSync(path.join(cfgDir(), 'config.json.bak-2026-12-07'), 'utf8').includes('abc1234'), 'the backup file itself is untouched');
});

test('recoverCorruptConfig — a broken newest backup (empty / not an object) is passed over: the next intact one', () => {
    reset();
    writeBackup('config.json.bak-2026-12-05', { language: 'intact' });
    writeBackup('config.json.bak-2026-12-06', '[1, 2]');
    writeBackup('config.json.bak-2026-12-07', '');
    writeCorrupt('{ "language": "half-writ');
    const r = backups.recoverCorruptConfig();
    assert.equal(r.restoredFrom, 'config.json.bak-2026-12-05');
    assert.deepEqual(r.skipped, ['config.json.bak-2026-12-07', 'config.json.bak-2026-12-06']);
    assert.equal(config.get('language'), 'intact');
});

test('recoverCorruptConfig — no intact backup: a clean start, as before', () => {
    reset();
    writeCorrupt('not json');
    const none = backups.recoverCorruptConfig();
    assert.equal(none.recovered, true);
    assert.equal(none.restoredFrom, null);
    assert.deepEqual(none.skipped, []);
    assert.ok(fs.existsSync(none.backup));
    assert.ok(!fs.existsSync(config.CONFIG_FILE));
    // only broken backups
    reset();
    writeBackup('config.json.bak-2026-12-07', '');
    writeCorrupt('not json');
    const broken = backups.recoverCorruptConfig();
    assert.equal(broken.restoredFrom, null);
    assert.deepEqual(broken.skipped, ['config.json.bak-2026-12-07']);
    assert.equal(config.get('language', 'FALLBACK'), 'FALLBACK');
});

test('recoverCorruptConfig — the pre-restore (a state the user left on purpose) is never a rescue source', () => {
    reset();
    writeBackup('config.json.pre-restore', { language: 'abandoned' });
    writeCorrupt('');
    assert.equal(backups.recoverCorruptConfig().restoredFrom, null);
    assert.equal(config.get('language', 'FALLBACK'), 'FALLBACK');
});

test('recoverCorruptConfig — a MISSING config.json (fresh install / deleted to reset) restores nothing', () => {
    reset();
    writeBackup('config.json.bak-2026-12-07', { language: 'old' });
    assert.deepEqual(backups.recoverCorruptConfig(), { recovered: false });
    assert.ok(!fs.existsSync(config.CONFIG_FILE));
});

test('recoverCorruptConfig — an intact `{}` (emptied by hand) is not corruption', () => {
    reset();
    writeBackup('config.json.bak-2026-12-07', { language: 'old' });
    writeCorrupt('{}');
    assert.deepEqual(backups.recoverCorruptConfig(), { recovered: false });
    assert.equal(config.get('language', 'FALLBACK'), 'FALLBACK');
});
