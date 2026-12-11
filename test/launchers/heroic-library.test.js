'use strict';

// lib/launchers/heroic-library.js — Heroic (GOG/Epic/Amazon) library discovery.
// The sample JSONs follow a shortened structure copied from a real Heroic
// config found on the machine.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../helpers/fs.js');
const crypto = require('crypto');
const {
    parseGogInstalled, parseLegendaryInstalled, parseNileInstalled,
    libraryEntriesByName, resolveHeroicCover, findInstalledGames,
} = require('../../lib/launchers/heroic-library.js');

test('parseGogInstalled — skips the DLC entries', () => {
    const data = {
        installed: [
            { appName: '1669367757', is_dlc: false },
            { appName: '1947927225', is_dlc: false },
            { appName: 'some-dlc', is_dlc: true },
        ],
    };
    assert.deepEqual(parseGogInstalled(data), ['1669367757', '1947927225']);
});

test('parseGogInstalled — an empty list for a missing "installed" array', () => {
    assert.deepEqual(parseGogInstalled({}), []);
    assert.deepEqual(parseGogInstalled(null), []);
});

test('parseLegendaryInstalled — the keys of legendary\'s installed.json, DLCs and non-entry values skipped', () => {
    const data = {
        abc123: { app_name: 'abc123', title: 'Brotato', is_dlc: false },
        def456: { app_name: 'def456', title: 'Barony' },
        dlc789: { app_name: 'dlc789', title: 'Some DLC', is_dlc: true },
        __timestamp: 123,
    };
    assert.deepEqual(parseLegendaryInstalled(data).sort(), ['abc123', 'def456']);
    assert.deepEqual(parseLegendaryInstalled(null), []);
    assert.deepEqual(parseLegendaryInstalled([]), []);
});

test('parseNileInstalled — the ids of nile\'s installed.json array', () => {
    assert.deepEqual(parseNileInstalled([{ id: 'amzn1.a', path: '/g/a' }, { id: 'amzn1.b' }, null, { path: '/x' }]),
        ['amzn1.a', 'amzn1.b']);
    assert.deepEqual(parseNileInstalled({}), []);
    assert.deepEqual(parseNileInstalled(null), []);
});

test('findInstalledGames — ignores the "is_installed" field of the cache, only the store tools\' installed lists decide', () => {
    const root = tmpDir('gl-heroic-');
    fs.mkdirSync(path.join(root, 'gog_store'), { recursive: true });
    fs.mkdirSync(path.join(root, 'store_cache'), { recursive: true });
    fs.mkdirSync(path.join(root, 'legendaryConfig', 'legendary'), { recursive: true });
    fs.mkdirSync(path.join(root, 'nile_config', 'nile'), { recursive: true });

    // GOG: per installed.json only "1669367757" is installed, BUT in the library
    // cache "gog-redist" is also is_installed:true (stale data) — it must not
    // end up in the result.
    fs.writeFileSync(path.join(root, 'gog_store', 'installed.json'), JSON.stringify({
        installed: [{ appName: '1669367757', is_dlc: false }],
    }));
    fs.writeFileSync(path.join(root, 'store_cache', 'gog_library.json'), JSON.stringify({
        games: [
            { app_name: 'gog-redist', title: 'Galaxy Common Redistributables', is_installed: true },
            { app_name: '1669367757', title: 'The First Templar - Special Edition', is_installed: false },
        ],
    }));

    // Epic: per legendary's installed.json "e8bbb84be" + "1bcd791d5" are installed (the latter missing from
    // the library cache -> its own title), the library cache has a stale "is_installed:true" entry, and
    // Heroic's store_cache/legendary_install_info.json (the install dialog's cache, NOT an installed list —
    // the real bug: only 2 of 13 installed Epic games were listed) names a non-installed game.
    fs.writeFileSync(path.join(root, 'legendaryConfig', 'legendary', 'installed.json'), JSON.stringify({
        e8bbb84be: { app_name: 'e8bbb84be', title: 'Brotato', is_dlc: false },
        '1bcd791d5': { app_name: '1bcd791d5', title: 'Gloomhaven', is_dlc: false },
    }));
    fs.writeFileSync(path.join(root, 'store_cache', 'legendary_install_info.json'), JSON.stringify({
        f00: { game: { app_name: 'f00', title: 'Not Installed' } },
        __timestamp: 123,
    }));
    fs.writeFileSync(path.join(root, 'store_cache', 'legendary_library.json'), JSON.stringify({
        library: [
            { app_name: 'e8bbb84be', title: 'Brotato', is_installed: true },
            { app_name: 'c98c4cd6d', title: 'Barony', is_installed: true },
        ],
    }));

    // Amazon: per nile's installed.json one game; nile_install_info.json is ignored the same way.
    fs.writeFileSync(path.join(root, 'nile_config', 'nile', 'installed.json'), JSON.stringify([{ id: 'amzn1.x', path: '/g/x' }]));
    fs.writeFileSync(path.join(root, 'store_cache', 'nile_library.json'), JSON.stringify({
        library: [{ app_name: 'amzn1.x', title: 'Amazon Game' }],
    }));
    fs.writeFileSync(path.join(root, 'store_cache', 'nile_install_info.json'), JSON.stringify({ 'amzn1.y': {} }));

    const games = findInstalledGames(root);
    assert.deepEqual(games, [
        { appName: 'amzn1.x', name: 'Amazon Game', runner: 'nile', cover: null },
        { appName: 'e8bbb84be', name: 'Brotato', runner: 'legendary', cover: null },
        { appName: '1bcd791d5', name: 'Gloomhaven', runner: 'legendary', cover: null },
        { appName: '1669367757', name: 'The First Templar - Special Edition', runner: 'gog', cover: null },
    ]);
});

test('resolveHeroicCover — sha256(art_square) precedence, art_cover fallback, finally null', () => {
    const dir = tmpDir('gl-heroic-cover-');
    const sq = 'https://images.gog.com/square.jpg';
    const cv = 'https://images.gog.com/cover.jpg';
    const digest = (u) => crypto.createHash('sha256').update(u).digest('hex');

    // art_square cached -> returns it
    fs.writeFileSync(path.join(dir, digest(sq)), 'x');
    assert.equal(resolveHeroicCover(dir, { art_square: sq, art_cover: cv }), path.join(dir, digest(sq)));

    // only art_cover cached -> fallback
    fs.writeFileSync(path.join(dir, digest(cv)), 'x');
    assert.equal(resolveHeroicCover(dir, { art_cover: cv }), path.join(dir, digest(cv)));

    // no matching file / no entry -> null
    assert.equal(resolveHeroicCover(dir, { art_square: 'https://x/none.jpg' }), null);
    assert.equal(resolveHeroicCover(dir, null), null);
});

test('libraryEntriesByName — app_name -> raw entry map (gog "games" / legendary "library")', () => {
    const gog = libraryEntriesByName({ games: [{ app_name: 'a', title: 'A', art_square: 'u' }] }, 'games');
    assert.equal(gog.get('a').art_square, 'u');
    const epic = libraryEntriesByName({ library: [{ app_name: 'b', art_cover: 'v' }] }, 'library');
    assert.equal(epic.get('b').art_cover, 'v');
    assert.equal(libraryEntriesByName(null, 'games').size, 0);
});

test('findInstalledGames — neither store is used (empty Heroic config) -> empty array', () => {
    const root = tmpDir('gl-heroic-empty-');
    assert.deepEqual(findInstalledGames(root), []);
});

test('findInstalledGames — the library cache is parsed again only when it changed (mtime + size)', (t) => {
    const root = tmpDir('gl-heroic-memo-');
    fs.mkdirSync(path.join(root, 'gog_store'), { recursive: true });
    fs.mkdirSync(path.join(root, 'store_cache'), { recursive: true });
    fs.writeFileSync(path.join(root, 'gog_store', 'installed.json'), JSON.stringify({ installed: [{ appName: '1', is_dlc: false }] }));
    const lib = path.join(root, 'store_cache', 'gog_library.json');
    fs.writeFileSync(lib, JSON.stringify({ games: [{ app_name: '1', title: 'First' }] }));
    const reads = t.mock.method(fs, 'readFileSync');
    const libReads = () => reads.mock.calls.filter((c) => c.arguments[0] === lib).length;

    assert.equal(findInstalledGames(root)[0].name, 'First');
    assert.equal(findInstalledGames(root)[0].name, 'First');
    assert.equal(libReads(), 1);

    fs.writeFileSync(lib, JSON.stringify({ games: [{ app_name: '1', title: 'First Renamed' }] }));
    assert.equal(findInstalledGames(root)[0].name, 'First Renamed');
    assert.equal(libReads(), 2);
});
