// @ts-check
'use strict';

// The Games panel's stored view choices (source filter of the ALL view, grid/list and sort order per source, individually hidden
// games) — validated get/set on top of lib/config/config.js. Reached from the renderer through lib/prefs.js `PREFS` (re-exported
// there). Background: docs/dev/games-panel.md

const config = require('../config/config.js');

// --- Games panel source filter (`gamesHiddenSources` config key) ---
// Source ids excluded from the ALL view; ONLY narrows the ALL aggregation (the source's own chip and the
// card menu still reach it). Main ONLY stores, filtering is renderer-side. Source ids come from the shared
// launcher registry. Default = empty array.
const { GAMES_SOURCE_IDS } = require('../../shared/launcher-registry.js');

function getGamesHiddenSources() {
    const raw = config.get('gamesHiddenSources', []);
    return Array.isArray(raw) ? [...new Set(raw.filter((id) => GAMES_SOURCE_IDS.includes(id)))] : [];
}

function setGamesHiddenSources(list) {
    const next = Array.isArray(list) ? [...new Set(list.filter((id) => GAMES_SOURCE_IDS.includes(id)))] : [];
    config.set('gamesHiddenSources', next);
    return next;
}

// --- Games panel grid/list view (`gamesViewMode` config key) ---
// Per source (`GAMES_SOURCE_IDS` + the virtual `'all'` view) the Games panel shows that source's games as a
// cover grid or a text list — Settings → Games → "Grid or list" (renderer/settings/settings-games-view.js).
// The stored map only holds the DEVIATIONS; `resolveGamesViewMode` supplies the default
// (`all` -> 'list', everything else -> 'grid').
const GAMES_VIEW_MODES = ['grid', 'list'];
const GAMES_VIEW_MODE_IDS = ['all', ...GAMES_SOURCE_IDS];

function getGamesViewMode() {
    const raw = config.get('gamesViewMode', {});
    return (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
}

// Pure helper: stored map + a source id -> the mode to apply. Missing/invalid entry -> the
// per-source default.
function resolveGamesViewMode(map, id) {
    const v = map && map[id];
    return GAMES_VIEW_MODES.includes(v) ? v : (id === 'all' ? 'list' : 'grid');
}

function setGamesViewMode(id, mode) {
    if (!GAMES_VIEW_MODE_IDS.includes(id) || !GAMES_VIEW_MODES.includes(mode)) return getGamesViewMode();
    const next = { ...getGamesViewMode(), [id]: mode };
    config.set('gamesViewMode', next);
    return next;
}

// --- Games panel sort order (`gamesSortMode` config key; toggled with R3) ---
// Per source (`GAMES_VIEW_MODE_IDS`: the virtual 'all' + every game source) the list order:
// name (default) / last played / playtime. Only DEVIATIONS are stored.
const GAMES_SORT_MODES = ['name', 'recent', 'playtime', 'added'];

function getGamesSortMode() {
    const raw = config.get('gamesSortMode', {});
    return (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
}

function setGamesSortMode(id, mode) {
    if (!GAMES_VIEW_MODE_IDS.includes(id) || !GAMES_SORT_MODES.includes(mode)) return getGamesSortMode();
    const next = { ...getGamesSortMode(), [id]: mode };
    config.set('gamesSortMode', next);
    return next;
}

// --- Individually hidden games (`hiddenGames` config key) ---
// The games' favorite keys (`<source>-game-<id>` / `retroarch:<system>:<name>`); hidden / restored in the
// Games panel's game details. String keys only, no duplicates, at most MAX_HIDDEN_GAMES (a runaway
// renderer must not bloat the config).
const MAX_HIDDEN_GAMES = 5000;

function cleanHiddenGames(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    const seen = new Set();
    for (const k of list) {
        if (typeof k !== 'string' || !k || k.length > 600 || seen.has(k)) continue;
        seen.add(k);
        out.push(k);
        if (out.length >= MAX_HIDDEN_GAMES) break;
    }
    return out;
}

function getHiddenGames() {
    return cleanHiddenGames(config.get('hiddenGames', []));
}

function setHiddenGames(list) {
    const next = cleanHiddenGames(list);
    config.set('hiddenGames', next);
    return next;
}

module.exports = {
    GAMES_SOURCE_IDS, GAMES_VIEW_MODES, GAMES_VIEW_MODE_IDS, GAMES_SORT_MODES,
    getGamesHiddenSources, setGamesHiddenSources,
    getGamesViewMode, setGamesViewMode, resolveGamesViewMode,
    getGamesSortMode, setGamesSortMode,
    getHiddenGames, setHiddenGames, cleanHiddenGames,
};
