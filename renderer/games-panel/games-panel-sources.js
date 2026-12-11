// Games panel — source tables: which launchers/emulators show up as sources (`GAME_SOURCES`: Steam/GOG/Epic/Amazon/Lutris;
// `EMULATOR_SOURCES`: the root-list emulators), how a row launches (`launch(row)`), and whether there is something to show from a card
// quick menu. RetroArch is NOT here (per-system summary, see `retroSystemsHtml` in games-panel-cells.js). The tables +
// `gameRowKey`/`gameListRowFromApi`/`pickHeroicSource` are exported (test/games-panel/games-panel-sources.test.js). Background:
// docs/dev/games-panel.md#data-flow-and-the-single-source-table

import { gameKey } from '../../shared/game-key.js';
import { CUSTOM_GAMES_SOURCE_ID, EMULATOR_REGISTRY, launchParamsFor } from '../../shared/launcher-registry.js';
import { openGamesPanel } from './games-panel.js';
import { OVERLAY_STACK } from '../overlay-stack.js';
import { isLaunching } from '../state.js';

// The SINGLE table of game sources (the Steam/Heroic rows of the root view). Adding a new store = 1 standalone row here: `id` = the `source`
// field of `list-games` (Steam or the Heroic "runner"); `label` = the cell badge + the source-filter chip label; `launch` = the
// `{ kind, params }` argument of `startGameLaunch()` for that row. RetroArch is NOT here (not a "game" row but a per-system summary).
export const GAME_SOURCES = [
    { id: 'steam', label: 'STEAM', launch: (row) => ({ kind: 'steam', params: { appid: row.appid } }) },
    { id: 'gog', label: 'GOG', launch: (row) => ({ kind: 'heroic', params: { appName: row.appName, runner: 'gog' } }) },
    { id: 'legendary', label: 'EPIC', launch: (row) => ({ kind: 'heroic', params: { appName: row.appName, runner: 'legendary' } }) },
    { id: 'nile', label: 'AMAZON', launch: (row) => ({ kind: 'heroic', params: { appName: row.appName, runner: 'nile' } }) },
    { id: 'lutris', label: 'LUTRIS', launch: (row) => ({ kind: 'lutris', params: { id: row.lutrisId } }) },
];
export const GAME_SOURCE_BY_ID = Object.fromEntries(GAME_SOURCES.map((s) => [s.id, s]));

// Table of the emulator launchers that show up as root-list rows WITHOUT a drill-down — DERIVED from `EMULATOR_REGISTRY` of
// `launcher-registry.js` (a new emulator = 1 row in the registry, not here). Fields: `type` (`<id>-game`), `label` (chip/badge),
// `idField` for the favorite key (`emulatorRowKey`: `<id>-game-<row[idField]>`; `titleId` for RPCS3), `subheadKey` for the header of
// `emulatorGamesHtml()`, `launch(row)` the `{kind,params}` of `startGameLaunch()` (from the registry's `launchParams`). Grid vs. list:
// `gamesViewMode` decides (`row.grid` at render time), not a table field. `networkCover: true` — the covers come FROM THE NETWORK
// (Ryujinx/PCSX2/Dolphin/DuckStation), in windowed batches through `ensureEmulatorCovers({ source, ids })` (games-panel-covers.js);
// Cemu/RPCS3/PPSSPP/melonDS decode locally. `background: true` — the list loads in the background AFTER the panel opens.
/**
 * @typedef {{ id: string, type: string, label: string, idField: string, subheadKey: string,
 *   networkCover?: boolean, background?: boolean, custom?: boolean, freshEnv?: boolean,
 *   launch: (row: any) => { kind: string, params: Record<string, any> } }} EmulatorSource
 */
/** @type {EmulatorSource[]} */
export const EMULATOR_SOURCES = EMULATOR_REGISTRY.map((e) => ({
    id: e.id,
    type: `${e.id}-game`,
    label: e.chip,
    idField: e.idField,
    subheadKey: e.subheadKey,
    ...(e.networkCover ? { networkCover: true } : {}),
    ...(e.background ? { background: true } : {}),
    ...(e.freshEnv ? { freshEnv: true } : {}),
    launch: (row) => ({ kind: e.id, params: launchParamsFor(e, row) }),
}));
// The custom ROM-folder sources — a row at the end of the table with the SAME shape as the registry emulators (so the chip, the ALL list,
// favorites, the grid/list mode and the section drawing handle it unchanged), with `custom: true`: the list comes from `listCustomGames()`
// (not `list-emulator-games`), the launch is the `custom` kind of `launch-game`, the cell badge is the row's `badge` (the launcher name).
EMULATOR_SOURCES.push({
    id: CUSTOM_GAMES_SOURCE_ID,
    type: 'custom-game',
    label: 'OTHER',
    idField: 'id',
    subheadKey: 'games.customSubhead',
    custom: true,
    launch: (row) => ({ kind: 'custom', params: { launcherId: row.launcherId, path: row.path } }),
});
export const EMULATOR_SOURCE_BY_ID = Object.fromEntries(EMULATOR_SOURCES.map((s) => [s.id, s]));
export const EMULATOR_SOURCE_BY_TYPE = Object.fromEntries(EMULATOR_SOURCES.map((s) => [s.type, s]));

// Labels of the source-filter chips: the stores + the emulators (the registry's `chip` field).
export const SOURCE_FILTER_LABELS = Object.assign(
    { retro: 'RETRO' },
    Object.fromEntries([...GAME_SOURCES, ...EMULATOR_SOURCES].map((s) => [s.id, s.label])),
);

// The "Open games" row of the launcher card's quick menu (renderer/home/card-menu.js) uses this to decide which source filter to open. Most
// launcher ids equal their own source-filter id; RetroArch -> 'retro' (there is no single "list", the system picker opens). Heroic is
// DELIBERATELY not in the table — there is no single 'heroic' source id (GOG/Epic/Amazon are separate chips), `pickHeroicGamesSource()`
// decides. The emulators (launcher id = source id) come from the registry.
export const LAUNCHER_ID_TO_GAMES_SOURCE = {
    steam: 'steam', lutris: 'lutris', retroarch: 'retro',
    ...Object.fromEntries(EMULATOR_REGISTRY.map((e) => [e.id, e.id])),
};
// Order of the Heroic "first non-empty store" decision (user decision).
export const HEROIC_SOURCE_PRIORITY = ['gog', 'legendary', 'nile'];

// The launchers whose games come from the shared `list-games` list → the `source` ids of their rows (Heroic: its three stores). The ONE
// launcher → source mapping of that list — the per-launcher game counts (`launcherGameCounts`, the sidebar tiles) and the "has games" check
// (`LAUNCHER_GAMES_COUNT_CHECK`, the launcher popup's "Its games" row) both read it.
const LIST_GAMES_SOURCES_BY_LAUNCHER = { steam: ['steam'], heroic: HEROIC_SOURCE_PRIORITY, lutris: ['lutris'] };

// The number of games per launcher id from the list responses. Pure (test/games-panel/games-panel-sources.test.js).
//   games: `list-games` items ({ source }), retroSystems: `list-retroarch-systems` items ({ count }), emulators: { id: n },
//   custom: `list-custom-games` items ({ launcherId })
export function launcherGameCounts({ games = [], retroSystems = [], emulators = {}, custom = [] }) {
    /** @type {Record<string, number>} */
    const out = { ...emulators };
    for (const [launcherId, sources] of Object.entries(LIST_GAMES_SOURCES_BY_LAUNCHER)) {
        out[launcherId] = games.filter((g) => g && sources.includes(g.source)).length;
    }
    out.retroarch = retroSystems.reduce((n, x) => n + (Number(x && x.count) || 0), 0);
    for (const g of custom) if (g && g.launcherId) out[g.launcherId] = (out[g.launcherId] || 0) + 1;
    return out;
}

// Pure helper: the id of the first non-empty Heroic store among the already resolved `list-games` rows (gameListRowFromApi), in
// HEROIC_SOURCE_PRIORITY order, or `null`.
export function pickHeroicSource(gameRows) {
    for (const id of HEROIC_SOURCE_PRIORITY) {
        if (gameRows.some((r) => r.type === 'game' && r.source === id)) return id;
    }
    return null;
}

// Does a source filter have at least one recognized game — for the pre-check of the "Open games" quick-menu row (the panel does not open
// for an empty list). A small per-source IPC call (cheap thanks to the main-side TTL cache); the emulators go through the shared
// `listEmulatorGames({ source })`. The ids of launchers with a custom ROM source (`refreshCustomGameSourceIds`: at startup + when the source
// is saved) are needed for the card menu's row.
export let customGameLauncherIds = new Set();

export async function refreshCustomGameSourceIds() {
    const res = await window.launcher.getCustomGameSources();
    customGameLauncherIds = new Set((res && res.ok && Array.isArray(res.sources) ? res.sources : []).map((s) => s.launcherId));
}

export const LAUNCHER_GAMES_COUNT_CHECK = {
    // Steam / Lutris (launcher id = source id); Heroic is decided by `pickHeroicGamesSourceAsync`
    ...Object.fromEntries(['steam', 'lutris'].map((id) => [
        id, async () => (await window.launcher.listGames()).items?.some((g) => LIST_GAMES_SOURCES_BY_LAUNCHER[id].includes(g.source)),
    ])),
    retro: async () => (await window.launcher.listRetroarchSystems()).items?.length > 0,
    ...Object.fromEntries(EMULATOR_REGISTRY.map((e) => [
        e.id, async () => (await window.launcher.listEmulatorGames({ source: e.id })).items?.length > 0,
    ])),
    [CUSTOM_GAMES_SOURCE_ID]: async () => (await window.launcher.listCustomGames()).items?.length > 0,
};

async function pickHeroicGamesSourceAsync() {
    const res = await window.launcher.listGames();
    if (!res || !res.ok) return null;
    return pickHeroicSource((res.items || []).map(gameListRowFromApi));
}

// Entry point of the launcher card's "Open games" row (called by renderer/home/card-menu.js). `true` -> the Games panel opened filtered to
// the launcher's source; `false` -> no matching source OR the source is empty right now (the caller toasts then, the panel does not open).
export async function openGamesPanelForLauncher(launcherId) {
    if (launcherId === 'heroic') {
        const source = await pickHeroicGamesSourceAsync();
        if (!source) return false;
        openIfStillHome(source);
        return true;
    }
    const source = LAUNCHER_ID_TO_GAMES_SOURCE[launcherId]
        || (customGameLauncherIds.has(launcherId) ? CUSTOM_GAMES_SOURCE_ID : null);
    const check = source && LAUNCHER_GAMES_COUNT_CHECK[source];
    if (!check || !(await check())) return false;
    openIfStillHome(source);
    return true;
}

// The count check may take seconds (a cold scan, a sleeping NAS): if the user opened something else or started a launch meanwhile, the
// panel does not open under / over it.
/** @param {string} source */
function openIfStillHome(source) {
    if (isLaunching || OVERLAY_STACK.some((o) => o.isOpen())) return;
    openGamesPanel(source);
}

// --- Pinning favorite games ---
// The `key` format matches `recentGames` (shared/game-key.js): steam-game-<appid> / heroic-game-<appName> / lutris-game-<id>.
export function gameRowKey(row) {
    if (row.source === 'steam') return gameKey('steam', row.appid);
    if (row.source === 'lutris') return gameKey('lutris', row.lutrisId);
    if (GAME_SOURCE_BY_ID[row.source]) return gameKey('heroic', row.appName); // gog / legendary / nile
    return null;
}

/** The favorite / recent key of an `EMULATOR_SOURCES` row: `<id>-game-<row[idField]>`. @param {EmulatorSource} src @param {any} row */
export function emulatorRowKey(src, row) {
    return gameKey(src.id, row[src.idField]);
}

// THE favorite / recent key of a Games panel row (the ★ marker, the sort stats, the hidden games, the details): an ALL row's `favKey`, a
// pinned row's `key`, a store game's `gameRowKey`, an emulator row's `emulatorRowKey`; null for anything else (the RetroArch summary).
export function favoriteKeyOfRow(row) {
    if (row.type === 'unified') return row.favKey || null;
    if (row.type === 'favorite') return row.key || null;
    if (row.type === 'game') return gameRowKey(row);
    const src = EMULATOR_SOURCE_BY_TYPE[row.type];
    return src ? emulatorRowKey(src, row) : null;
}

// Turns a raw `list-games` entry into the `gamesPanelRows` schema — a separate helper so the field filtering is testable (the id field
// differing per `source` — Steam `appid`, Heroic `appName`, Lutris `lutrisId` — must ALL be carried over, otherwise `launch(row)` of
// `GAME_SOURCES` sends an `undefined` id to the launch IPC; this once broke launching Lutris games).
// The rows of `list-custom-games` → `custom-game` root rows; the badge is the launcher name (games of a launcher no longer added are left
// out). Pure — `launcherList` is the renderer's `launchers`.
export function customGameRowsFromApi(items, launcherList) {
    const names = new Map((launcherList || []).map((l) => [l.id, l.name]));
    return (Array.isArray(items) ? items : [])
        .filter((g) => names.has(g.launcherId))
        .map((g) => ({ type: 'custom-game', ...g, badge: String(names.get(g.launcherId)).toUpperCase() }));
}

export function gameListRowFromApi(g) {
    return {
        type: 'game', name: g.name, source: g.source, appid: g.appid, appName: g.appName,
        lutrisId: g.lutrisId, cover: g.cover || null,
    };
}
