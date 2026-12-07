// @ts-check
'use strict';

// The read-only views of the `usage` bookkeeping (lib/recent/usage.js writes it): the "Statistics" subview's rows and the Games panel's
// sort data. Pure reads of the config + the passed library lists. Background: docs/dev/games-panel.md

const { parseGameKey, RETROARCH_LAUNCH_APP_ID } = require('../../shared/game-key.js');

// Playtime stats for the "Statistics" subview. Resolves every entry of the `usage` config key into a displayable row: the static launcher
// ids from the `launchers` list, the `steam-game-*`/`heroic-game-*` ids from the steam/heroic library lists (passed by the caller),
// fallback the raw key. Read-only — no reset. `launchers` changes in the caller: it is passed fresh on every call.
/**
 * @param {Object} deps
 * @param {typeof import('../config/config.js')} deps.config
 * @param {import('../types.js').Launcher[]} deps.launchers
 * @param {import('../types.js').Logger} [deps.log]
 * @param {(root: string) => {appid: string|number, name: string}[]} deps.findSteamGames
 * @param {() => string} deps.defaultSteamRoot
 * @param {(root: string) => {appName: string, name: string}[]} deps.findHeroicGames
 * @param {() => string} deps.heroicConfigRoot
 */
function buildUsageStats({
    config, launchers, log = () => {}, findSteamGames, defaultSteamRoot, findHeroicGames, heroicConfigRoot,
}) {
    const usageMap = config.get('usage', {});
    const steamNames = new Map();
    const heroicNames = new Map();
    try {
        for (const g of findSteamGames(defaultSteamRoot())) steamNames.set(String(g.appid), g.name);
    } catch (err) { log(`Statistics: Steam name resolution error: ${err.message}`); }
    try {
        for (const g of findHeroicGames(heroicConfigRoot())) heroicNames.set(g.appName, g.name);
    } catch (err) { log(`Statistics: Heroic name resolution error: ${err.message}`); }

    const stored = storedGameNames(config);
    const rows = [];
    for (const [key, u] of Object.entries(usageMap)) {
        if (!u || typeof u !== 'object') continue;
        let kind = 'unknown';
        let name = key;
        const ownName = (typeof u.name === 'string' && u.name) || stored.get(key) || '';
        const launcher = launchers.find((l) => l.id === key);
        if (launcher) {
            kind = 'launcher';
            name = launcher.name;
        } else if (key === RETROARCH_LAUNCH_APP_ID) {
            kind = 'retroarch';
            name = null;
        } else {
            const game = parseGameKey(key);
            if (game && game.source === 'steam') {
                kind = 'steam';
                name = steamNames.get(game.id) || ownName || `Steam ${game.id}`;
            } else if (game && game.source === 'heroic') {
                kind = 'heroic';
                name = heroicNames.get(game.id) || ownName || game.id;
            } else if (game) {
                // An emulator / Lutris / custom-ROM game: the name booked at launch or kept in a list, else "<launcher> · <id>".
                const sourceLauncher = launchers.find((l) => l.id === game.source);
                kind = game.source;
                name = ownName || `${sourceLauncher ? sourceLauncher.name : game.source} · ${game.id}`;
            }
        }
        rows.push({
            key, kind, name,
            count: u.count || 0,
            totalMs: u.totalMs || 0,
            lastSessionMs: u.lastSessionMs || 0,
            lastLaunchedAt: u.lastLaunchedAt || null,
        });
    }
    return rows;
}

/**
 * `key → name` of the games the config's own lists keep (recently played, favorites, collections) — the Playtime view's name for an
 * older `usage` entry booked before the name was stored with it. An entry whose name is just its key is skipped. Pure read.
 * @param {typeof import('../config/config.js')} config
 * @returns {Map<string, string>}
 */
function storedGameNames(config) {
    /** @type {Map<string, string>} */
    const names = new Map();
    /** @param {any} list */
    const add = (list) => {
        if (!Array.isArray(list)) return;
        for (const e of list) {
            if (e && typeof e.key === 'string' && typeof e.name === 'string' && e.name && e.name !== e.key && !names.has(e.key)) {
                names.set(e.key, e.name);
            }
        }
    };
    for (const list of Object.values(config.get('recentGames', {}) || {})) add(list);
    add(config.get('favoriteGames', []));
    for (const c of config.get('gameCollections', []) || []) add(c && c.games);
    return names;
}

/**
 * Sort data of the Games panel: ONLY the game-level entries of the `usage` map (`<source>-game-<id>`; launcher-level ones with a
 * "<launcher-id>" key are not games), per key `{ at: last launch in ms, totalMs, added: first seen in ms }`. Invalid/empty entries
 * are skipped.
 * @param {Record<string, any>} usageMap @param {Record<string, number>} [firstSeen]
 * @returns {Record<string, { at: number, totalMs: number, added: number }>}
 */
function buildGamesSortStats(usageMap, firstSeen = {}) {
    /** @type {Record<string, { at: number, totalMs: number, added: number }>} */
    const out = {};
    if (usageMap && typeof usageMap === 'object') {
        for (const [key, u] of Object.entries(usageMap)) {
            if (!parseGameKey(key) || !u || typeof u !== 'object') continue;
            const at = typeof u.lastLaunchedAt === 'string' ? Date.parse(u.lastLaunchedAt) : NaN;
            const totalMs = Number(u.totalMs) || 0;
            if (!(at > 0) && !(totalMs > 0)) continue;
            out[key] = { at: at > 0 ? at : 0, totalMs, added: 0 };
        }
    }
    // "Recently added": the launcher's "first seen" record (only a value > 0 counts; 0 = seen in the baseline).
    for (const [key, ts] of Object.entries(firstSeen || {})) {
        if (!(ts > 0)) continue;
        if (out[key]) out[key].added = ts;
        else out[key] = { at: 0, totalMs: 0, added: ts };
    }
    return out;
}

module.exports = { buildUsageStats, storedGameNames, buildGamesSortStats };
