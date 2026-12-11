'use strict';

// lib/config/config-migrations.js — numbered schema migrations + the downgrade guard.

const test = require('node:test');
const assert = require('node:assert/strict');
const { useTempConfigHome, writeRawConfigKey } = require('../helpers/fs.js');

const { reset } = useTempConfigHome('gl-migr-');
const config = require('../../lib/config/config.js');
const {
    MIGRATIONS, CONFIG_VERSION, storedConfigVersion, isConfigNewerThanCode, runMigrations,
} = require('../../lib/config/config-migrations.js');

const quiet = { catalog: [], logInfo: () => {}, logError: () => {} };

test('MIGRATIONS — strictly increasing `to` with no gaps from 1; CONFIG_VERSION = the last one', () => {
    MIGRATIONS.forEach((m, i) => assert.equal(m.to, i + 1, `${m.name}: to=${m.to}, expected ${i + 1}`));
    assert.equal(CONFIG_VERSION, MIGRATIONS[MIGRATIONS.length - 1].to);
    assert.equal(new Set(MIGRATIONS.map((m) => m.name)).size, MIGRATIONS.length);
});

test('storedConfigVersion — missing / invalid → 0', () => {
    reset();
    assert.equal(storedConfigVersion(), 0);
    config.set('configVersion', -3);
    assert.equal(storedConfigVersion(), 0);
    config.set('configVersion', 2);
    assert.equal(storedConfigVersion(), 2);
});

test('runMigrations — runs in order, advances the version step by step, no-op the second time', () => {
    reset();
    const order = [];
    const steps = [
        { to: 2, name: 'b', run: () => order.push(['b', storedConfigVersion()]) },
        { to: 1, name: 'a', run: () => order.push(['a', storedConfigVersion()]) },
    ];
    const res = runMigrations(quiet, { steps, codeVersion: 2 });
    assert.deepEqual(order, [['a', 0], ['b', 1]]);
    assert.deepEqual(res, { from: 0, to: 2, ran: ['a', 'b'], failed: null, newerConfig: false });
    assert.equal(storedConfigVersion(), 2);
    assert.deepEqual(runMigrations(quiet, { steps, codeVersion: 2 }).ran, []);
});

test('runMigrations — stops at a failing step, the version does NOT advance past it (the next start retries)', () => {
    reset();
    const errors = [];
    const steps = [
        { to: 1, name: 'ok', run: () => {} },
        { to: 2, name: 'bad', run: () => { throw new Error('boom'); } },
        { to: 3, name: 'never', run: () => assert.fail('must not run after the failing one') },
    ];
    const res = runMigrations({ ...quiet, logError: (m) => errors.push(m) }, { steps, codeVersion: 3 });
    assert.equal(res.failed, 'bad');
    assert.equal(storedConfigVersion(), 1);
    assert.match(errors[0], /bad.*boom/);
});

test('runMigrations — a failing version write (full / read-only disk) is a failed step, not an exception out of the boot', (t) => {
    reset();
    const realSet = config.set;
    t.mock.method(config, 'set', (key, value) => {
        if (key === 'configVersion') throw new Error('ENOSPC');
        return realSet.call(config, key, value);
    });
    const errors = [];
    const steps = [{ to: 1, name: 'one', run: () => {} }];
    const res = runMigrations({ ...quiet, logError: (m) => errors.push(m) }, { steps, codeVersion: 1 });
    assert.equal(res.failed, 'one');
    assert.equal(res.to, 0);
    assert.match(errors[0], /one.*ENOSPC/);
});

test('downgrade — config of newer code: migration skipped, normalizeConfig in lenient mode does not delete', () => {
    reset();
    config.set('configVersion', CONFIG_VERSION + 5);
    writeRawConfigKey(config.CONFIG_FILE, 'uiScale', { future: 'object-shape' }); // suppose a newer version changed its type
    assert.equal(isConfigNewerThanCode(), true);
    const res = runMigrations(quiet, { steps: [{ to: 1, name: 'x', run: () => assert.fail('must not run') }] });
    assert.equal(res.newerConfig, true);

    const lenient = config.normalizeConfig({ lenient: true });
    assert.deepEqual(lenient, { normalized: false, dropped: [], kept: ['uiScale'] });
    assert.deepEqual(config.get('uiScale', null), { future: 'object-shape' });

    const strict = config.normalizeConfig();
    assert.deepEqual(strict.dropped, ['uiScale']);
});

test('the real migrations — a fresh config runs them all (the retired launcher-model-v2 row is a no-op) and lands on CONFIG_VERSION', () => {
    reset();
    const res = runMigrations(quiet);
    assert.deepEqual(res.ran, ['launcher-model-v2', 'drop-lutris-recent-mirror']);
    assert.equal(config.get('customLaunchers', undefined), undefined, 'the retired row writes nothing');
    assert.equal(storedConfigVersion(), CONFIG_VERSION);
});

test('drop-lutris-recent-mirror — removes the stored Lutris copy, keeps the other sources; idempotent', () => {
    reset();
    config.set('configVersion', 1);
    config.set('recentGames', { lutris: [{ key: 'lutris-game-1' }], heroic: [{ key: 'heroic-game-x' }] });
    assert.deepEqual(runMigrations(quiet).ran, ['drop-lutris-recent-mirror']);
    assert.deepEqual(config.get('recentGames', {}), { heroic: [{ key: 'heroic-game-x' }] });
    MIGRATIONS.find((m) => m.name === 'drop-lutris-recent-mirror').run(quiet);
    assert.deepEqual(config.get('recentGames', {}), { heroic: [{ key: 'heroic-game-x' }] });
});
