'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const config = require('../../lib/config/config.js');
const prefs = require('../../lib/prefs.js');
const { createGameDataServices } = require('../../lib/games/game-data-services.js');
const { SCAN_SOURCES } = require('../../lib/scan/scan-sources.js');
const { fakeLog } = require('../helpers/ipc.js');

/** @param {Partial<Record<string, any>>} over */
function build(over = {}) {
    return createGameDataServices({
        config, log: fakeLog(), prefs, sendToRenderer: () => {}, getLaunchers: () => [], launchersPayload: () => [],
        onDerivedChanged: () => {}, ...over,
    });
}

test('createGameDataServices — a missing dependency throws at construction (startup), naming it', () => {
    assert.throws(() => createGameDataServices(/** @type {any} */ ({ config, log: fakeLog() })),
        /createGameDataServices: missing deps: prefs, sendToRenderer, getLaunchers, launchersPayload, onDerivedChanged/);
});

test('createGameDataServices — hands back every part main.js wires into the IPC registrations', (t) => {
    const s = build();
    t.after(() => s.scanPool.terminate());
    assert.deepEqual(Object.keys(s).sort(), ['coverDownload', 'coverMisses', 'emulatorSources', 'ensureRetroarchThumbnails',
        'recentCovers', 'recentGamesMerge', 'scanPool', 'thumbIndex', 'usage', 'workerScans']);
    assert.deepEqual(Object.keys(s.workerScans).sort(), Object.keys(SCAN_SOURCES).sort(), 'one TTL cache per heavy scan source');
    assert.equal(typeof s.recentCovers.RECENT_COVER_FETCHERS.retroarch, 'function');
});

test('createGameDataServices — the circular dependency resolves lazily: the RPCS3 descriptor follows the added launcher variant', (t) => {
    let launchers = [];
    const s = build({ getLaunchers: () => launchers });
    t.after(() => s.scanPool.terminate());
    const shotDir = () => s.emulatorSources.rpcs3.screenshots({ titleId: 'BLUS00001' })[0].dir;
    assert.ok(shotDir().startsWith(path.join(process.env.HOME || '', '.config', 'rpcs3')), 'not added → the native root');
    launchers = [{ id: 'rpcs3', cmd: 'flatpak', args: ['run', 'net.rpcs3.RPCS3'] }];
    assert.match(shotDir(), /\.var\/app\/net\.rpcs3\.RPCS3\//, 'added as flatpak → the sandbox root, read at call time');
});
