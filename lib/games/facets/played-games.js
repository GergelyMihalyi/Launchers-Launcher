// @ts-check
'use strict';

// Which games were ever played, from each launcher's / emulator's OWN bookkeeping — for the Games panel's "not played yet" filter (the
// launcher's own launches, the `usage` key, the renderer adds from the sort stats). Heroic: its `store/timestamp.json`; RetroArch: its
// runtime logs (`<logs>/[<core>/]<ROM name>.lrtl`, only with its "Save Runtime Log" switch) + its history playlist; a registry emulator:
// its descriptor's `nativePlay` (the details view's own-playtime row). Steam / Lutris carry it on the list row (`lastPlayed` /
// `lastLaunchedAt`, lib/games/facets/game-facets.js). Never throws: unreadable = nothing played. Background:
// docs/dev/games-panel.md#filters-platform-genre-players-not-played-yet

const fsp = require('fs/promises');
const path = require('path');
const { runtimeLogDir } = require('../../launchers/retroarch-runtime-log.js');
const { labelFromPath } = require('../../launchers/retroarch-history.js');

const MAX_NAMES = 200000;
const readText = (f) => fsp.readFile(f, 'utf8').catch(() => '');

/**
 * Heroic's `store/timestamp.json` (`{ <appName>: { firstPlayed, lastPlayed, totalPlayed } }`) → the appNames with a play record (a
 * last-played date or a playtime). Pure.
 * @param {string} text
 * @returns {Set<string>}
 */
function parseHeroicTimestamps(text) {
    const out = new Set();
    let data;
    try {
        data = JSON.parse(text);
    } catch {
        return out;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return out;
    for (const [appName, t] of Object.entries(data)) {
        if (!t || typeof t !== 'object') continue;
        if ((typeof t.lastPlayed === 'string' && t.lastPlayed) || Number(t.totalPlayed) > 0) out.add(appName);
    }
    return out;
}

/** @param {string} heroicConfigRoot @returns {Promise<Set<string>>} */
async function readHeroicPlayed(heroicConfigRoot) {
    if (!heroicConfigRoot) return new Set();
    return parseHeroicTimestamps(await readText(path.join(heroicConfigRoot, 'store', 'timestamp.json')));
}

/** The `.lrtl` names (without the extension) of one folder. @param {string} dir @param {Set<string>} out */
async function addLogNames(dir, out) {
    let entries = [];
    try {
        entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
        return [];
    }
    const subdirs = [];
    for (const e of entries) {
        if (e.isDirectory()) subdirs.push(path.join(dir, e.name));
        else if (e.name.endsWith('.lrtl') && out.size < MAX_NAMES) out.add(e.name.slice(0, -'.lrtl'.length));
    }
    return subdirs;
}

/**
 * RetroArch: the ROM names (the file name without its extension — a zip member's for `<archive>.zip#<member>`, `labelFromPath`) it has
 * a runtime log of (aggregated or under any core folder) or that are in its history playlist.
 * @param {string} configRoot
 * @returns {Promise<Set<string>>}
 */
async function readRetroarchPlayedNames(configRoot) {
    const out = new Set();
    if (!configRoot) return out;
    const dir = runtimeLogDir(configRoot, await readText(path.join(configRoot, 'retroarch.cfg')));
    const cores = await addLogNames(dir, out);
    for (const core of cores) await addLogNames(core, out);
    const history = await readText(path.join(configRoot, 'playlists', 'builtin', 'content_history.lpl'));
    if (history) {
        try {
            const items = JSON.parse(history).items;
            for (const it of Array.isArray(items) ? items : []) {
                const name = it && typeof it.path === 'string' ? labelFromPath(it.path) : null;
                if (name) out.add(name);
            }
        } catch { /* a broken history adds nothing */ }
    }
    return out;
}

/**
 * Does an emulator's own bookkeeping know the game as played (`nativePlay(row)` of its descriptor → `{ playtimeMs, lastPlayedAt }`)?
 * @param {((row: any) => any) | undefined} nativePlay
 * @param {any} row the list row (it carries the launch params the descriptor reads)
 * @returns {Promise<boolean>}
 */
async function nativePlayed(nativePlay, row) {
    if (typeof nativePlay !== 'function') return false;
    try {
        const pt = await nativePlay(row);
        return !!pt && (Number(pt.playtimeMs) > 0 || !!pt.lastPlayedAt);
    } catch {
        return false;
    }
}

module.exports = { parseHeroicTimestamps, readHeroicPlayed, readRetroarchPlayedNames, nativePlayed };
