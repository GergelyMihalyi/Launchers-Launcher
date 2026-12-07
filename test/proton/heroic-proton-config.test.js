'use strict';

// lib/proton/heroic-proton-config.js — the runner and Heroic's own env of a game, from Heroic's config (read-only).

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseHeroicProtonConfig, heroicAppNameOf, readHeroicProtonConfig, listHeroicAppNames } = require('../../lib/proton/heroic-proton-config.js');
const { tmpDir, writeFile } = require('../helpers/fs.js');

const GE = { type: 'proton', name: 'GE-Proton10-34', bin: '/x/proton' };

test('parse: the game file overlays Heroic\'s defaults; a never-configured game ({}) gets the defaults', () => {
    const heroic = { defaultSettings: { wineVersion: { type: 'wine', name: 'Default Wine - Not Found' }, enableWineWayland: false } };
    assert.deepEqual(parseHeroicProtonConfig({}, 'abc', heroic), { runner: { type: 'wine', name: 'Default Wine - Not Found' }, env: {} });
    const own = { abc: { wineVersion: GE, enableWineWayland: false, enableHDR: false, enviromentOptions: [] }, version: 'v0', explicit: true };
    assert.deepEqual(parseHeroicProtonConfig(own, 'abc', heroic), { runner: { type: 'proton', name: 'GE-Proton10-34' }, env: {} });
    assert.deepEqual(parseHeroicProtonConfig(null, 'abc', null), { runner: null, env: {} });
});

test('parse: Heroic\'s Wine-Wayland + HDR switches (Proton only) and its environment variables', () => {
    const cfg = (s) => ({ abc: { wineVersion: GE, ...s } });
    assert.deepEqual(parseHeroicProtonConfig(cfg({ enableWineWayland: true, enableHDR: true }), 'abc', null).env,
        { PROTON_ENABLE_WAYLAND: '1', PROTON_ENABLE_HDR: '1' });
    assert.deepEqual(parseHeroicProtonConfig(cfg({ enableWineWayland: false, enableHDR: true }), 'abc', null).env, {});
    const wine = { abc: { wineVersion: { type: 'wine', name: 'w' }, enableWineWayland: true } };
    assert.deepEqual(parseHeroicProtonConfig(wine, 'abc', null).env, {}); // a Wine runner gets DISPLAY="" from Heroic, not ours to report
    const opts = cfg({ enviromentOptions: [{ key: 'PROTON_FSR4_UPGRADE', value: '0' }, { key: '', value: '1' }, { key: 'X', value: 5 }] });
    assert.deepEqual(parseHeroicProtonConfig(opts, 'abc', null).env, { PROTON_FSR4_UPGRADE: '0' });
});

test('heroicAppNameOf — only `heroic-game-<plain name>`', () => {
    assert.equal(heroicAppNameOf('heroic-game-1310521702'), '1310521702');
    assert.equal(heroicAppNameOf('heroic-game-02107cba432c4551a027d25d597adc49'), '02107cba432c4551a027d25d597adc49');
    for (const k of ['steam-game-1', 'heroic-game-', 'heroic-game-../x', 'heroic-game-a/b', 'heroic-game-..', null]) {
        assert.equal(heroicAppNameOf(k), null, String(k));
    }
});

test('read: from a Heroic config root on disk; missing files → no runner', () => {
    const root = tmpDir('heroic-proton-');
    writeFile(root, 'GamesConfig/abc.json', JSON.stringify({ abc: { wineVersion: GE, enableWineWayland: true } }));
    writeFile(root, 'config.json', JSON.stringify({ defaultSettings: { enableHDR: true } }));
    assert.deepEqual(readHeroicProtonConfig('abc', root),
        { runner: { type: 'proton', name: 'GE-Proton10-34' }, env: { PROTON_ENABLE_WAYLAND: '1', PROTON_ENABLE_HDR: '1' } });
    assert.deepEqual(readHeroicProtonConfig('nope', tmpDir('heroic-proton-empty-')), { runner: null, env: {} });
});

test('listHeroicAppNames — the GamesConfig/*.json names that make a valid key; no folder → []', () => {
    const root = tmpDir('heroic-proton-list-');
    for (const f of ['abc.json', '1310521702.json', 'x-lastPlay.log', 'bad name.json']) writeFile(root, `GamesConfig/${f}`, '{}');
    assert.deepEqual(listHeroicAppNames(root).sort(), ['1310521702', 'abc']);
    assert.deepEqual(listHeroicAppNames(tmpDir('heroic-proton-nolist-')), []);
});
