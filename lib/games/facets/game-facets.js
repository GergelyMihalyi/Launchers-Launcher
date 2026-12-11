// @ts-check
'use strict';

// The Games panel filter's data ("facets"): every game of the panel → `{ platform?, genres?, players?, played? }` (facet-rules.js
// `compactFacets`), keyed the way the renderer keys its rows (the favorite key) — the answer of the `get-game-facets` channel
// (lib/ipc/game-details-ipc.js). Built from the `GAME_LOADERS` lists (`loadGames`, warm after the startup warmup), the metadata providers'
// caches (game-metadata.js `facts` — never the network) and each launcher's own play bookkeeping (played-games.js). The RetroArch ROM
// set (~15,700 items) goes per system (`retro`: `{ <system>: { platform, games: { <label>: facets } } }`), its platform once. A source
// that fails is left out (logged). Background: docs/dev/games-panel.md#filters-platform-genre-players-not-played-yet

const { EMULATOR_REGISTRY } = require('../../../shared/launcher-registry.js');
const {
    genreIds, steamGenreIds, steamLocalPlayers, modesLocalPlayers, playerCount, platformOfRetroSystem, compactFacets,
} = require('./facet-rules.js');
const { readHeroicPlayed, readRetroarchPlayedNames, nativePlayed } = require('./played-games.js');
const { labelFromPath } = require('../../launchers/retroarch-history.js');
const { gameKey } = require('../../../shared/game-key.js');

// Every store game (Steam, Heroic's GOG / Epic / Amazon, Lutris) is a PC game.
const STORE_PLATFORM = 'pc';
const ID_FIELD = Object.fromEntries(EMULATOR_REGISTRY.map((e) => [e.id, e.idField]));

/**
 * The renderer's key of a list row (games-panel-sources.js `gameRowKey`, games-panel-unified.js `sortKeyOfRow`): `steam-game-<appid>`,
 * `heroic-game-<appName>`, `lutris-game-<id>`, `<emulator>-game-<row[idField]>`. Pure.
 * @param {string} source a `GAME_LOADERS` id
 * @param {any} row
 * @returns {string|null}
 */
function facetKey(source, row) {
    if (!row) return null;
    if (source === 'steam') return row.appid != null ? gameKey('steam', row.appid) : null;
    if (source === 'heroic') return typeof row.appName === 'string' ? gameKey('heroic', row.appName) : null;
    if (source === 'lutris') return row.id != null ? gameKey('lutris', row.id) : null;
    const field = ID_FIELD[source];
    return field && row[field] != null ? gameKey(source, row[field]) : null;
}

/** The platform of a registry emulator's row: its descriptor's `platform` (an id, or `(row) => id`). @param {any} desc @param {any} row */
function descriptorPlatform(desc, row) {
    const p = desc && desc.platform;
    return typeof p === 'function' ? p(row) || null : p || null;
}

/**
 * @param {Object} deps
 * @param {(id: string) => Promise<any>} deps.loadGames the source loader of lib/games/game-loaders.js
 * @param {{ steam: (appid: unknown) => Promise<any>, heroic: (p: Record<string, any>) => Promise<any>,
 *   retroarch: (system: string) => Promise<Record<string, any> | null>, emulator: (id: string, rows: any[]) => Promise<any[]> }} deps.facts
 *   the metadata providers' cached data (game-metadata.js `facts`)
 * @param {Record<string, any>} deps.emulatorSources the emulator descriptors (lib/launchers/emulator-sources/ — `platform`, `nativePlay`)
 * @param {() => string} deps.heroicConfigRoot
 * @param {() => string} deps.retroarchConfigRoot
 * @param {(msg: string) => void} [deps.log]
 */
function createGameFacets({ loadGames, facts, emulatorSources, heroicConfigRoot, retroarchConfigRoot, log = () => {} }) {
    const rowsOf = async (id) => {
        const rows = await loadGames(id);
        return Array.isArray(rows) ? rows.filter(Boolean) : [];
    };

    /** @param {Record<string, any>} keys */
    async function steam(keys) {
        const rows = await rowsOf('steam');
        const data = await Promise.all(rows.map((r) => facts.steam(r.appid).catch(() => null)));
        rows.forEach((r, i) => {
            const d = data[i] || {};
            const key = facetKey('steam', r);
            if (key) {
                keys[key] = compactFacets({
                    platform: STORE_PLATFORM, genres: steamGenreIds(d.genreIds), players: steamLocalPlayers(d.categories),
                    played: Number(r.lastPlayed) > 0,
                });
            }
        });
    }

    /** @param {Record<string, any>} keys */
    async function heroic(keys) {
        const [rows, played] = await Promise.all([rowsOf('heroic'), readHeroicPlayed(heroicConfigRoot())]);
        const data = await Promise.all(rows.map((r) => facts.heroic({ appName: r.appName, runner: r.runner }).catch(() => null)));
        rows.forEach((r, i) => {
            const d = data[i] || {};
            const key = facetKey('heroic', r);
            if (key) {
                keys[key] = compactFacets({
                    platform: STORE_PLATFORM, genres: genreIds(d.genres), players: modesLocalPlayers(d.modes), played: played.has(r.appName),
                });
            }
        });
    }

    /** @param {Record<string, any>} keys */
    async function lutris(keys) {
        for (const r of await rowsOf('lutris')) {
            const key = facetKey('lutris', r);
            if (key) keys[key] = compactFacets({ platform: STORE_PLATFORM, played: !!r.lastLaunchedAt });
        }
    }

    /** @param {string} id @param {Record<string, any>} keys */
    async function emulator(id, keys) {
        const desc = emulatorSources[id];
        const rows = await rowsOf(id);
        if (!rows.length) return;
        const [meta, played] = await Promise.all([
            facts.emulator(id, rows).catch(() => []),
            Promise.all(rows.map((r) => nativePlayed(desc.nativePlay, r))),
        ]);
        rows.forEach((r, i) => {
            const m = meta[i] || {};
            const key = facetKey(id, r);
            if (key) {
                keys[key] = compactFacets({
                    platform: descriptorPlatform(desc, r), genres: genreIds(m.genres), players: playerCount(m.players), played: played[i],
                });
            }
        });
    }

    /** @returns {Promise<Record<string, { platform: string, games: Record<string, any> }>>} */
    async function retroarch() {
        const groups = await loadGames('retroAll');
        if (!Array.isArray(groups) || !groups.length) return {};
        const played = await readRetroarchPlayedNames(retroarchConfigRoot());
        /** @type {Record<string, { platform: string, games: Record<string, any> }>} */
        const out = {};
        for (const grp of groups) {
            if (!grp || typeof grp.system !== 'string' || !Array.isArray(grp.games)) continue;
            const index = (await facts.retroarch(grp.system).catch(() => null)) || {};
            /** @type {Map<string, any>} a Map: a `__proto__` label stays a plain key */
            const games = new Map();
            for (const g of grp.games) {
                const label = g && typeof g.label === 'string' ? g.label : '';
                if (!label) continue;
                const m = Object.hasOwn(index, label) ? index[label] || {} : {};
                const name = labelFromPath(g.path);
                const f = compactFacets({ genres: genreIds(m.genres), players: playerCount(m.players), played: !!name && played.has(name) });
                // the copies of a ROM share the label — one with a play record marks the title played
                if (Object.keys(f).length) games.set(label, { ...(games.get(label) || {}), ...f });
            }
            out[grp.system] = { platform: platformOfRetroSystem(grp.system), games: Object.fromEntries(games) };
        }
        return out;
    }

    /**
     * Every source's facets. Never throws: a failing source is logged and left out.
     * @returns {Promise<{ keys: Record<string, any>, retro: Record<string, { platform: string, games: Record<string, any> }> }>}
     */
    async function build() {
        /** @type {Record<string, any>} */
        const keys = {};
        const guard = (label, job) => job.catch((err) => log(`[facets] ${label}: ${err.message}`));
        const [, retro] = await Promise.all([
            Promise.all([
                guard('steam', steam(keys)), guard('heroic', heroic(keys)), guard('lutris', lutris(keys)),
                ...Object.keys(emulatorSources).filter((id) => ID_FIELD[id]).map((id) => guard(id, emulator(id, keys))),
            ]),
            retroarch().catch((err) => { log(`[facets] retroarch: ${err.message}`); return {}; }),
        ]);
        return { keys, retro };
    }

    return { build };
}

module.exports = { createGameFacets, facetKey, descriptorPlatform };
