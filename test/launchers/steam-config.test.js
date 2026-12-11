'use strict';

// lib/launchers/steam-config.js — Steam's launch options + compatibility tool mapping, read-only.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir, writeFile, mkdirp } = require('../helpers/fs.js');
const {
    parseLaunchOptions, parseCompatToolMapping, newestLocalConfig, installedCompatTools, createSteamConfigReader, steamCompatToolOf, steamUserDirs,
} = require('../../lib/launchers/steam-config.js');

const LOCALCONFIG = (opts) => `"UserLocalConfigStore"
{
    "Software" { "Valve" { "Steam" { "apps" {
${Object.entries(opts).map(([id, o]) => `        "${id}" { "LaunchOptions" "${o}" "LastPlayed" "1" }`).join('\n')}
        "7" { "LastPlayed" "1" }
    } } } }
}`;

const CONFIG = `"InstallConfigStore" { "Software" { "Valve" { "Steam" {
    "CompatToolMapping" {
        "0" { "name" "proton_experimental" "config" "" "priority" "75" }
        "10" { "name" "GE-Proton11-11-x86_64" "config" "" "priority" "250" }
        "30" { "name" "GE-Proton10-34" "config" "" "priority" "250" }
        "40" { "name" "" "config" "" "priority" "250" }
    }
} } } }`;

test('parseLaunchOptions / parseCompatToolMapping — only the non-empty values', () => {
    assert.deepEqual(parseLaunchOptions(LOCALCONFIG({ 10: 'x %command%', 20: ' ' })), { 10: 'x %command%' });
    assert.deepEqual(parseCompatToolMapping(CONFIG), { 0: 'proton_experimental', 10: 'GE-Proton11-11-x86_64', 30: 'GE-Proton10-34' });
    assert.deepEqual(parseLaunchOptions('junk'), {});
});

function fakeSteam() {
    const root = tmpDir('steam-cfg-');
    writeFile(root, 'userdata/111/config/localconfig.vdf', LOCALCONFIG({ 10: 'old %command%' }));
    writeFile(root, 'userdata/222/config/localconfig.vdf', LOCALCONFIG({ 10: 'new %command%' }));
    const older = new Date(Date.now() - 60000);
    fs.utimesSync(path.join(root, 'userdata/111/config/localconfig.vdf'), older, older);
    mkdirp(path.join(root, 'userdata/0'));
    writeFile(root, 'config/config.vdf', CONFIG);
    writeFile(root, 'compatibilitytools.d/GE-Proton11-11-x86_64/compatibilitytool.vdf',
        '"compatibilitytools" { "compat_tools" { "GE-Proton11-11-x86_64" { "install_path" "." } } }');
    writeFile(root, 'compatibilitytools.d/my-dir/compatibilitytool.vdf', '"compatibilitytools" { "compat_tools" { "Custom-GE" { } } }');
    for (const id of ['10', '30', '50']) mkdirp(path.join(root, 'steamapps/compatdata', id));
    return root;
}

test('the newest user\'s localconfig; user 0 is skipped; installed tools by folder AND manifest name', () => {
    const root = fakeSteam();
    assert.equal(steamUserDirs(root).length, 2);
    assert.equal(newestLocalConfig(root), path.join(root, 'userdata/222/config/localconfig.vdf'));
    assert.deepEqual([...installedCompatTools(root)].sort(), ['Custom-GE', 'GE-Proton11-11-x86_64', 'my-dir']);
    assert.equal(newestLocalConfig(tmpDir('steam-empty-')), null);
});

test('createSteamConfigReader — re-read only after a file changed', () => {
    const root = fakeSteam();
    const read = createSteamConfigReader();
    const a = read(root);
    assert.equal(a.launchOptions['10'], 'new %command%');
    assert.equal(a.localConfigFound, true);
    assert.equal(read(root), a); // cached
    const file = path.join(root, 'userdata/222/config/localconfig.vdf');
    fs.writeFileSync(file, LOCALCONFIG({ 10: 'newer %command%' }));
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(file, later, later);
    assert.equal(read(root).launchOptions['10'], 'newer %command%');
    assert.equal(read(tmpDir('steam-none-')).localConfigFound, false);
});

test('steamCompatToolOf — own mapping; Steam\'s default only with a Proton prefix; a missing GE version', () => {
    const root = fakeSteam();
    const map = parseCompatToolMapping(CONFIG);
    assert.deepEqual(steamCompatToolOf(root, '10', map), { name: 'GE-Proton11-11-x86_64', installed: true });
    assert.deepEqual(steamCompatToolOf(root, '30', map), { name: 'GE-Proton10-34', installed: false });
    assert.deepEqual(steamCompatToolOf(root, '50', map), { name: 'proton_experimental', installed: true }); // the "0" default
    assert.equal(steamCompatToolOf(root, '60', map), null); // no prefix: a native game
    assert.deepEqual(steamCompatToolOf(root, '50', {}), { name: '', installed: true }); // no mapping at all: Steam's own default
});

test('steamCompatToolOf — a game in a second Steam library has its Proton prefix there (libraryfolders.vdf)', () => {
    const root = tmpDir('steam-root-');
    const second = tmpDir('steam-lib2-');
    writeFile(root, 'steamapps/libraryfolders.vdf', `"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"${root}"\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"${second}"\n\t}\n}\n`);
    mkdirp(path.join(second, 'steamapps', 'compatdata', '70', 'pfx'));
    assert.deepEqual(steamCompatToolOf(root, '70', { 0: 'proton_experimental' }), { name: 'proton_experimental', installed: true });
    assert.equal(steamCompatToolOf(root, '71', { 0: 'proton_experimental' }), null);
});
