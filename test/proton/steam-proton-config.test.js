'use strict';

// lib/proton/steam-proton-config.js — a Steam game's Proton tool, its launch option's own env, the wrapper.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { tmpDir, writeFile, mkdirp } = require('../helpers/fs.js');
const { readSteamProtonConfig, listWrappedSteamAppIds } = require('../../lib/proton/steam-proton-config.js');

test('readSteamProtonConfig / listWrappedSteamAppIds — from the fake Steam root', () => {
    const root = tmpDir('steam-proton-');
    writeFile(root, 'userdata/5/config/localconfig.vdf', `"UserLocalConfigStore" { "Software" { "Valve" { "Steam" { "apps" {
        "10" { "LaunchOptions" "PROTON_ENABLE_HDR=1 ~/.local/share/launchers-launcher/steam-env.sh %command%" }
        "20" { "LaunchOptions" "mangohud %command%" }
    } } } } }`);
    writeFile(root, 'config/config.vdf', '"InstallConfigStore" { "Software" { "Valve" { "Steam" { "CompatToolMapping" { "10" { "name" "GE-Proton11-11" } } } } } }');
    writeFile(root, 'compatibilitytools.d/GE-Proton11-11/proton', '');
    mkdirp(path.join(root, 'steamapps/compatdata/10'));
    assert.deepEqual(readSteamProtonConfig('10', root), {
        runner: { type: 'proton', name: 'GE-Proton11-11', installed: true }, env: { PROTON_ENABLE_HDR: '1' }, wrapped: true,
    });
    assert.deepEqual(readSteamProtonConfig('20', root), { runner: null, env: {}, wrapped: false });
    assert.deepEqual(listWrappedSteamAppIds(root), ['10']);
});
