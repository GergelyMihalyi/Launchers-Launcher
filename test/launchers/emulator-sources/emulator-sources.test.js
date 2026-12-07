'use strict';

// The descriptor fields main.js builds on without emulator names:
//   - `cover.configKey` → launch-time recorded recent + immediate cover fetch (main.js recordRecentGame)
//   - `onStartup({ log })` → one-time startup step (main.js whenReady)
//   - `nativePlay(p)` / `recent` of the Dolphin / Ryujinx / Cemu own bookkeeping (the file formats: their library tests)

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir, mkdirp } = require('../../helpers/fs.js');
const { createEmulatorSources, runStartupSteps, envBlockedFor, DEFAULT_LIBS } = require('../../../lib/launchers/emulator-sources/emulator-sources.js');

function make(libsOver = {}, cfg = {}, workerScans = {}) {
    return createEmulatorSources({
        config: { get: (k, d) => (k in cfg ? cfg[k] : d) },
        workerScans,
        activeRpcs3ConfigRoot: () => '/x',
        libs: libsOver,
    });
}

test('envBlockedFor — the source\'s `launch.envBlocked(id)` by the per-game key; no hook / unknown key / a throwing hook → \'\'', () => {
    const seen = [];
    const sources = {
        recomplauncher: { launch: { envBlocked: (id) => { seen.push(id); return id === 'totk' ? 'setup' : ''; } } },
        rpcs3: { launch: {} },
        broken: { launch: { envBlocked: () => { throw new Error('x'); } } },
    };
    assert.equal(envBlockedFor(sources, 'recomplauncher-game-totk'), 'setup');
    assert.equal(envBlockedFor(sources, 'recomplauncher-game-a--b'), '');
    assert.deepEqual(seen, ['totk', 'a--b']);
    assert.equal(envBlockedFor(sources, 'rpcs3-game-BLUS1'), '');
    assert.equal(envBlockedFor(sources, 'broken-game-x'), '');
    for (const key of ['retroarch-rom:/r/x.sfc', 'nope-game-x', '', null]) assert.equal(envBlockedFor(sources, key), '', String(key));
    assert.equal(envBlockedFor(null, 'recomplauncher-game-totk'), '');
});

test('cover.configKey — exactly the network-cover sources booked at launch time', () => {
    const src = make();
    const withKey = Object.keys(src).filter((id) => src[id].cover && src[id].cover.configKey).sort();
    assert.deepEqual(withKey, ['dolphin', 'ryujinx']);
    for (const id of withKey) assert.equal(typeof src[id].ensureCovers, 'function', `${id}: configKey without a network cover`);
});

test('onStartup — a function if present', () => {
    const src = make();
    for (const [id, s] of Object.entries(src)) {
        if ('onStartup' in s) assert.equal(typeof s.onStartup, 'function', id);
    }
});

test('runStartupSteps — runs every onStartup with the log; a throwing / rejecting step is logged and does not stop the others', async () => {
    const ran = [];
    const lines = [];
    runStartupSteps({
        a: { onStartup: ({ log }) => { ran.push('a'); log('a ran'); } },
        b: { label: 'Bee', onStartup: () => { throw new Error('boom'); } },
        c: { onStartup: async () => { ran.push('c'); throw new Error('late'); } },
        d: {},
    }, (m) => lines.push(m));
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(ran, ['a', 'c']);
    assert.deepEqual(lines.sort(), ['Bee startup step error: boom', 'a ran', 'c startup step error: late']);
});

test('nativePlay — Dolphin `TimePlayed.ini` (total only), Ryujinx `metadata.json`, Cemu `PlayStats.dat`; none → null', () => {
    const dolphinRoot = tmpDir('gl-es-dolphin-');
    fs.writeFileSync(path.join(dolphinRoot, 'TimePlayed.ini'), '[TimePlayed]\nSMNP77 = 0x0000000000016d23\n');
    const ryuRoot = tmpDir('gl-es-ryu-');
    mkdirp(path.join(ryuRoot, 'games', '0100f2c0115b6000', 'gui'));
    fs.writeFileSync(path.join(ryuRoot, 'games', '0100f2c0115b6000', 'gui', 'metadata.json'),
        JSON.stringify({ timespan_played: '01:00:00', last_played_utc: '2026-12-03T21:11:06Z' }));
    const mlc = tmpDir('gl-es-mlc-');
    const pdm = path.join(mlc, 'usr', 'save', 'system', 'pdm', '80000001');
    mkdirp(pdm);
    const buf = Buffer.alloc(4 + 256 * 20);
    buf.writeUInt32BE(1, 0);
    buf.writeUInt32BE(0x00050000, 4);
    buf.writeUInt32BE(0x10143600, 8);
    buf.writeUInt32BE(90, 12);
    buf.writeUInt16BE(0x2619, 20);
    fs.writeFileSync(path.join(pdm, 'PlayStats.dat'), buf);
    fs.utimesSync(path.join(pdm, 'PlayStats.dat'), new Date('2026-12-01T00:00:00Z'), new Date('2026-12-01T00:00:00Z'));

    const src = make({
        dolphin: { ...DEFAULT_LIBS.dolphin(), dolphinConfigRoot: () => dolphinRoot },
        ryujinx: { ...DEFAULT_LIBS.ryujinx(), ryujinxConfigRoot: () => ryuRoot },
        cemu: { ...DEFAULT_LIBS.cemu(), mlcRoot: () => mlc },
    });
    assert.deepEqual(src.dolphin.nativePlay({ gameId: 'SMNP77' }), { playtimeMs: 93475, lastPlayedAt: null, label: 'Dolphin' });
    assert.equal(src.dolphin.nativePlay({ gameId: 'GALE01' }), null);
    assert.equal(src.dolphin.nativePlay({ gameId: null }), null);
    assert.deepEqual(src.ryujinx.nativePlay({ titleId: '0100F2C0115B6000' }),
        { playtimeMs: 3600000, lastPlayedAt: Date.parse('2026-12-03T21:11:06Z'), label: 'Ryujinx' });
    assert.equal(src.ryujinx.nativePlay({ titleId: null }), null);
    assert.deepEqual(src.cemu.nativePlay({ titleId: '0005000010143600' }),
        { playtimeMs: 90 * 60000, lastPlayedAt: Date.UTC(2026, 8, 14), label: 'Cemu' });
    assert.equal(src.cemu.nativePlay({ titleId: '0005000010101c00' }), null);
});

test('recent — the nativeRecent sources join their bookkeeping with the worker-scan rows', async () => {
    const ryuRoot = tmpDir('gl-es-ryu2-');
    mkdirp(path.join(ryuRoot, 'games', '0100f2c0115b6000', 'gui'));
    fs.writeFileSync(path.join(ryuRoot, 'games', '0100f2c0115b6000', 'gui', 'metadata.json'),
        JSON.stringify({ timespan_played: '01:00:00', last_played_utc: '2026-12-03T21:11:06Z' }));
    const rows = [{ id: '0100F2C0115B6000', name: 'TotK', path: '/r/totk.xci', titleId: '0100F2C0115B6000', cover: '/c.jpg' }];
    const src = make({ ryujinx: { ...DEFAULT_LIBS.ryujinx(), ryujinxConfigRoot: () => ryuRoot } }, {}, { ryujinx: async () => rows });
    assert.equal(src.ryujinx.recent.background, true);
    const list = await src.ryujinx.recent.fetch();
    assert.deepEqual(list.map((e) => [e.key, e.lastLaunchedAt]), [['ryujinx-game-0100F2C0115B6000', '2026-12-03T21:11:06.000Z']]);
});

// The composer: what follows from the registry is derived, never repeated in a `<id>-source.js`.
test('composer — one `<id>-source.js` per registry emulator; scan → loader + romDirArgs (the scan\'s first and last argument)', async () => {
    const { EMULATOR_REGISTRY } = require('../../../shared/launcher-registry.js');
    const dir = path.join(__dirname, '..', '..', '..', 'lib', 'launchers', 'emulator-sources');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('-source.js')).map((f) => f.replace(/-source\.js$/, '')).sort();
    assert.deepEqual(files, EMULATOR_REGISTRY.map((e) => e.id).sort(), 'a source file without a registry row, or the reverse');

    const calls = [];
    const scanner = (id) => Object.assign(async (...args) => { calls.push([id, ...args]); return []; },
        { invalidate: () => calls.push([id, 'inv']) });
    const workerScans = Object.fromEntries(EMULATOR_REGISTRY.map((e) => [e.id, scanner(e.id)]));
    const src = make({}, { romRoot: '/roms', melondsRomDirs: ['/nds-extra'] }, workerScans);
    for (const [id, s] of Object.entries(src)) {
        if (!s.romDirArgs) continue;
        await s.loader.load();
        const args = calls.filter((c) => c[0] === id && c[1] !== 'inv').pop().slice(1);
        assert.deepEqual(s.romDirArgs(), [args[0], args[args.length - 1]], id);
        assert.ok(Array.isArray(args[args.length - 1]), `${id}: the last scan argument is the ROM folder list`);
    }
    assert.deepEqual(src.melonds.romDirArgs()[1], ['/nds-extra', '/roms/nds']);
    assert.equal(src.dolphin.romDirArgs().length, 2, 'the cache root is a scan argument only');
});

test('composer — invalidateModuleCache only for derivedRecent; recent always background; cover only for a networkCover source', async () => {
    const { EMULATOR_REGISTRY } = require('../../../shared/launcher-registry.js');
    const fetched = [];
    const scanner = Object.assign(async () => [], { invalidate: () => {} });
    const src = createEmulatorSources({
        config: { get: (k, d) => d },
        workerScans: Object.fromEntries(EMULATOR_REGISTRY.map((e) => [e.id, scanner])),
        activeRpcs3ConfigRoot: () => '/x',
        coverFetcher: (kind) => (list) => fetched.push(kind),
    });
    for (const e of EMULATOR_REGISTRY) {
        const s = src[e.id];
        assert.equal(typeof s.invalidateModuleCache === 'function', !!(e.derivedRecent && s.loader), `${e.id}: invalidateModuleCache`);
        if (s.recent) assert.equal(s.recent.background, true, e.id);
        if (s.cover) {
            assert.ok(e.networkCover, `${e.id}: a cover without networkCover`);
            assert.equal(s.cover.hasParams({ params: { [e.networkCover.keyField]: 'K' } }), true, e.id);
            assert.equal(s.cover.hasParams({ params: {} }), false, e.id);
        }
        assert.equal(s.label, e.name);
    }
    await src.pcsx2.recent.fetch();
    await src.ppsspp.recent.fetch();
    assert.deepEqual(fetched, ['pcsx2'], 'the recent list of a networkCover source downloads its covers, a local-cover one never');
});
