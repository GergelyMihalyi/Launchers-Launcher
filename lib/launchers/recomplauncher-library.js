// @ts-check
'use strict';

// RecompLauncher (recomplauncher.com — native PC recomps of console games) installed-game discovery, read from its own data folder.
// No folder walk: its `library.json` `installed` map IS the installed list (id → { name, path, played_secs, last_played, games, cover_file });
// names of the games of a multi-game recomp + the picture addresses + the details' facts come from its on-disk catalog copy
// (`cache/pc-catalog.json`), the cover FILE from its own picture cache (`cache/img/<sha256(url)[:32]>`, no extension), else from our cover
// cache, downloaded from the catalog's address (`ensureRecomplauncherCovers`, the `coverDownload` switch). A game is launched THROUGH
// RecompLauncher (`--play <id>`: setup, cloud saves and playtime stay its job); that process waits until the game ends.
// Details: docs/dev/launchers/recomplauncher.md

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { appDataRoot } = require('../xdg.js');
const { createTtlCache, GAMES_CACHE_TTL_MS } = require('../ttl-cache.js');
const { buildRecentEntries } = require('../recent/recent-games.js');
const { coverPath, resolveCachedCover, ensureCoversForEntries } = require('./shared/cover-cache.js');
const { gameKey } = require('../../shared/game-key.js');
const { sortGamesByName } = require('./shared/game-id.js');

// Not on Flathub yet (2026-12) — the id of its own Flathub manifest; the native variant is the AppImage / .deb / Arch package.
const RECOMPLAUNCHER_FLATPAK_ID = 'com.recomplauncher.RecompLauncher';
// Its Tauri identifier = the name of its data folder (the same for every variant).
const DATA_DIR_NAME = 'com.recomplauncher.app';
// What joins a recomp's id and one of its games' ids (RecompLauncher `games::SEP`).
const GAME_SEP = '--';
// A recomp / game id as RecompLauncher's own links accept it (letters, digits, `-`, `_`; no leading `-` — it is a CLI argument).
const RECOMP_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/;

// The data root of the added variant: native `~/.local/share/com.recomplauncher.app`, flatpak
// `~/.var/app/com.recomplauncher.RecompLauncher/data/com.recomplauncher.app`.
function recomplauncherDataRoot() {
    return appDataRoot(RECOMPLAUNCHER_FLATPAK_ID, DATA_DIR_NAME);
}

/** @param {unknown} id */
function isRecompId(id) {
    return typeof id === 'string' && RECOMP_ID_RE.test(id);
}

// The flatpak-shaped launch arguments (`variantExecSpec` makes the native form). `--bigpicture`: a setup step / cloud-save choice that
// comes before the game is then shown in its controller UI.
/** @param {string} recompId */
function recomplauncherGameArgs(recompId) {
    return ['run', RECOMPLAUNCHER_FLATPAK_ID, '--bigpicture', '--play', recompId];
}

function readJson(file) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
        return null;
    }
}

// The cover address of a catalog entry, as RecompLauncher's `art_url(entry, "cover", false)`: the project's cover first, then the game's —
// never the developer's avatar.
/** @param {any} entry */
function catalogCoverUrl(entry) {
    if (!entry || typeof entry !== 'object') return '';
    const avatar = typeof entry.developer_avatar === 'string' ? entry.developer_avatar : '';
    const pick = (v) => (typeof v === 'string' && v && v !== avatar ? v : '');
    return pick(entry.project_cover) || pick(entry.cover);
}

const str = (v, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const pickUrl = (v) => (typeof v === 'string' && /^https:\/\//.test(v) ? v : '');

// The details' raw facts of a catalog entry (its `about` block is the ORIGINAL game's, from IGDB); recomp-metadata.js formats them.
/** @param {any} e */
function catalogFacts(e) {
    const about = e && e.about && typeof e.about === 'object' ? e.about : {};
    return {
        author: str(e.author, 120), blurb: str(e.blurb), description: str(e.description), summary: str(about.summary),
        developer: str(about.developer, 120), released: str(about.released, 20),
        genres: (Array.isArray(about.genres) ? about.genres : []).map((g) => str(g, 40)).filter(Boolean).slice(0, 4),
    };
}

// The save templates (`{local}/Game/saves`) of a `recomplauncher.json` — the release's own or the catalog's copy of it (`launcher`): its
// `saves` and those of its games (a recomp with several games in it). Resolved by lib/saves/recomplauncher-saves.js.
/** @param {any} profile @returns {string[]} */
function profileSaves(profile) {
    const list = (v) => (Array.isArray(v) ? v : []).filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim());
    if (!profile || typeof profile !== 'object') return [];
    const games = Array.isArray(profile.games) ? profile.games : [];
    return [...list(profile.saves), ...games.flatMap((g) => list(g && g.saves))];
}

// What lib/launchers/recomplauncher-setup.js needs of a `recomplauncher.json` profile (the release's own, or the catalog's copy of it,
// `launcher`): its format, whether it has the old `game` block, and its inputs' fields that decide "set up" — `role` defaults to `game`,
// as RecompLauncher's own does. Not an object → null.
/** @param {any} profile @returns {{ format: number, hasGame: boolean, inputs: Array<{ id: string, role: string, optional: boolean, shared: string, into: string }> }|null} */
function setupProfileOf(profile) {
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return null;
    const text = (v) => (typeof v === 'string' ? v.trim() : '');
    const inputs = (Array.isArray(profile.inputs) ? profile.inputs : [])
        .filter((i) => i && typeof i === 'object' && text(i.id))
        .map((i) => ({ id: text(i.id), role: text(i.role) || 'game', optional: i.optional === true, shared: text(i.shared), into: text(i.into) }));
    return { format: Number(profile.format), hasGame: profile.game != null, inputs };
}

// The `cache/pc-catalog.json` copy (~10 MB) → Map id → { name, cover, hero, logo, facts, games: [{ id, name, cover, hero, logo, facts }],
// saves, setup }.
// Parsed once per file version (mtime + size), only the fields needed are kept. `saves` = the places the catalog names + its copy of the
// release's file names (for a game whose folder has no file of its own). `hero` = the store page's text-less landscape banner,
// `logo` = the title art (transparent PNG) the store lays over it — a game of a series with its own hero uses its own logo only.
let catalogMemo = { key: '', map: new Map() };
/** @param {string} root */
function readCatalogIndex(root) {
    const file = path.join(root, 'cache', 'pc-catalog.json');
    let st;
    try { st = fs.statSync(file); } catch (err) { return new Map(); }
    const key = `${file}|${st.mtimeMs}|${st.size}`;
    if (catalogMemo.key === key) return catalogMemo.map;
    const json = readJson(file);
    const map = new Map();
    for (const a of (json && Array.isArray(json.apps) ? json.apps : [])) {
        if (!a || !isRecompId(a.id)) continue;
        const cover = catalogCoverUrl(a);
        const hero = pickUrl(a.project_hero) || pickUrl(a.hero);
        const logo = pickUrl(a.project_logo) || pickUrl(a.logo);
        const facts = catalogFacts(a);
        const games = (Array.isArray(a.games) ? a.games : [])
            .filter((g) => g && isRecompId(g.id) && typeof g.name === 'string' && g.name.trim())
            .map((g) => ({
                id: g.id, name: g.name.trim(), cover: catalogCoverUrl(g) || cover, hero: pickUrl(g.hero) || hero,
                logo: pickUrl(g.logo) || (pickUrl(g.hero) ? '' : logo),
                // a game of a series: its own original-game facts, the recomp's own text
                facts: g.about ? { ...catalogFacts(g), author: facts.author, blurb: facts.blurb, description: facts.description } : facts,
            }));
        const saves = [...profileSaves({ saves: a.saves }), ...profileSaves(a.launcher)];
        map.set(a.id, { name: typeof a.name === 'string' ? a.name : '', cover, hero, logo, facts, games, saves, setup: setupProfileOf(a.launcher) });
    }
    catalogMemo = { key, map };
    return map;
}

// The catalog entry of a row's `recompId` (`<recomp>` or `<recomp>--<game>`) → { name, cover, hero, logo, facts } or null.
/** @param {string} root @param {unknown} recompId */
function catalogEntryFor(root, recompId) {
    if (!isRecompId(recompId)) return null;
    const id = String(recompId);
    const catalog = readCatalogIndex(root);
    const whole = catalog.get(id);
    if (whole) return { name: whole.name, cover: whole.cover, hero: whole.hero, logo: whole.logo, facts: whole.facts };
    const sep = id.indexOf(GAME_SEP);
    const parent = sep > 0 ? catalog.get(id.slice(0, sep)) : null;
    const game = parent ? parent.games.find((g) => g.id === id.slice(sep + GAME_SEP.length)) : null;
    return game ? { name: game.name, cover: game.cover, hero: game.hero, logo: game.logo, facts: game.facts } : null;
}

// The file extension of a picture address (our cache keeps it; RecompLauncher's has none).
/** @param {string} url */
function imageExt(url) {
    const m = /\.(jpe?g|png|webp)(?:[?#]|$)/i.exec(url || '');
    return m ? m[1].toLowerCase().replace('jpeg', 'jpg') : 'jpg';
}

// RecompLauncher's own picture cache: `cache/img/<first 32 hex of sha256(url)>` (its `media::cache_file`) — or null if not downloaded yet.
/** @param {string} root @param {string} url */
function cachedImagePath(root, url) {
    if (!url) return null;
    const file = path.join(root, 'cache', 'img', crypto.createHash('sha256').update(url).digest('hex').slice(0, 32));
    try { return fs.statSync(file).isFile() ? file : null; } catch (err) { return null; }
}

// The player's own cover (Customize) — absolute, or relative to its `covers` folder.
/** @param {string} root @param {unknown} p */
function customCoverPath(root, p) {
    if (typeof p !== 'string' || !p) return null;
    const file = path.isAbsolute(p) ? p : path.join(root, 'covers', p);
    try { return fs.statSync(file).isFile() ? file : null; } catch (err) { return null; }
}

// Our downloaded copy of a game's catalog cover (`covers/recomplauncher/<recompId>.<ext>`) — or null. Never goes to the network.
/** @param {string} root @param {unknown} recompId */
function resolveRecompCover(root, recompId) {
    const entry = catalogEntryFor(root, recompId);
    return entry && entry.cover ? resolveCachedCover('recomplauncher', String(recompId), imageExt(entry.cover)) : null;
}

// Downloads the missing covers of `entries` (rows / recent / favorite entries carrying `params.recompId`) from the catalog's address — the
// visible ones only (the Games panel's focus window, the recently played strips, the favorites). The shared `ensureCoversForEntries` loop.
/**
 * @param {Array<{ cover?: string|null, params?: { recompId?: string } }>} entries
 * @param {{ download?: (url: string, dest: string) => Promise<boolean>, log?: import('../types.js').Logger, root?: string }} [opts]
 */
async function ensureRecomplauncherCovers(entries, { download, log = () => {}, root = recomplauncherDataRoot() } = {}) {
    const urlOf = (e) => {
        const entry = catalogEntryFor(root, e.params && e.params.recompId);
        return entry ? pickUrl(entry.cover) : '';
    };
    return ensureCoversForEntries(entries, {
        hasKey: (e) => !!urlOf(e),
        destPath: (e) => coverPath('recomplauncher', e.params.recompId, imageExt(urlOf(e))),
        buildUrl: urlOf,
        logKey: (e) => e.params.recompId,
        logLabel: 'RecompLauncher',
        download,
        log,
    });
}

const secsToMs = (v) => (Number.isFinite(v) && v > 0 ? v * 1000 : 0);

// The installed recomps as Games-panel rows. A recomp that carries several games (the catalog lists 2+) gives one row per game
// (`<recomp>--<game>`, its own playtime from the entry's `games` map); otherwise one row for the recomp.
/** @param {string} root */
function findInstalledGames(root) {
    const lib = readJson(path.join(root, 'library.json'));
    const installed = lib && lib.installed && typeof lib.installed === 'object' ? lib.installed : {};
    const catalog = readCatalogIndex(root);
    const rows = [];
    for (const [id, g] of Object.entries(installed)) {
        if (!isRecompId(id) || !g || typeof g !== 'object') continue;
        const cat = catalog.get(id);
        const name = (typeof g.name === 'string' && g.name.trim()) || (cat && cat.name) || id;
        const ownCover = customCoverPath(root, g.cover_file);
        const base = { path: typeof g.path === 'string' ? g.path : null };
        const subGames = cat && cat.games.length >= 2 ? cat.games : [];
        if (!subGames.length) {
            rows.push({
                ...base, id, recompId: id, name,
                cover: ownCover || cachedImagePath(root, cat ? cat.cover : '') || resolveRecompCover(root, id),
                lastPlayedAt: secsToMs(g.last_played) || null,
                playtimeMs: secsToMs(g.played_secs),
            });
            continue;
        }
        const played = g.games && typeof g.games === 'object' ? g.games : {};
        for (const sub of subGames) {
            const p = played[sub.id] || {};
            const recompId = `${id}${GAME_SEP}${sub.id}`;
            rows.push({
                ...base, id: recompId, recompId, name: sub.name,
                cover: cachedImagePath(root, sub.cover) || resolveRecompCover(root, recompId) || ownCover,
                lastPlayedAt: secsToMs(p.last_played) || null,
                playtimeMs: secsToMs(p.played_secs),
            });
        }
    }
    return sortGamesByName(rows);
}

const findInstalledGamesCached = createTtlCache(findInstalledGames, GAMES_CACHE_TTL_MS);

// "Recently played" from its own `last_played` (seconds) — the SAME cache key as the list IPC (one read, not two).
/** @param {string} root @param {number} [max] */
function findRecentlyPlayed(root, max = 3) {
    return buildRecentEntries(findInstalledGamesCached(root), {
        timeMs: (g) => g.lastPlayedAt,
        max,
        key: (g) => gameKey('recomplauncher', g.recompId),
        kind: 'recomplauncher',
        params: (g) => ({ recompId: g.recompId }),
    });
}

// Its own playtime of one game, for the details view (`nativePlay`) — or null.
/** @param {string} root @param {string} recompId */
function readPlaytime(root, recompId) {
    const row = findInstalledGamesCached(root).find((g) => g.recompId === recompId);
    if (!row || (!row.playtimeMs && !row.lastPlayedAt)) return null;
    return { playtimeMs: row.playtimeMs, lastPlayedAt: row.lastPlayedAt };
}

module.exports = {
    RECOMPLAUNCHER_FLATPAK_ID,
    GAME_SEP,
    recomplauncherDataRoot,
    isRecompId,
    recomplauncherGameArgs,
    catalogCoverUrl,
    profileSaves,
    setupProfileOf,
    readCatalogIndex,
    catalogEntryFor,
    imageExt,
    cachedImagePath,
    resolveRecompCover,
    ensureRecomplauncherCovers,
    findInstalledGames,
    findInstalledGamesCached,
    findRecentlyPlayed,
    readPlaytime,
};
