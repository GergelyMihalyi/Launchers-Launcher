// The game details view's "Steam launch option" row (Steam games). The per-game env (Proton switches, MangoHud, frame generation) reaches a
// Steam game only through its launch option `<wrapper> %command%` (lib/ipc/steam-env-ipc.js): the row shows whether it is there, ✕ puts the
// line on the clipboard (the game's own launch option kept) for pasting into Steam → Properties → Launch options — Steam's files are never
// written. Once copied, the row says so and a note under the actions shows the line + where it goes: Steam saves a launch option only when
// a game starts / quits, so a freshly pasted line still reads "missing" until then (`steamEnvCopied`, kept for the session). Also the set
// of games whose launch option runs the wrapper (`steamEnvGames`): a Steam game's cover badges only show for those (games-panel-badges.js).
// Background: docs/dev/proton.md#steam-games

import { steamAppIdOf } from '../../shared/game-key.js';
import { tr } from '../i18n/i18n.js';
import { showStatus } from '../toast.js';
import { ignoreError, safeHtml } from '../util.js';
import { rerenderCoverBadges } from './games-panel-badges.js';

export let steamEnvRow = null; // null = no row; { key, info: null (loading) | the `get-steam-env-game` payload }
/** @param {typeof steamEnvRow} v */
export function setSteamEnvRow(v) { steamEnvRow = v; }
let steamEnvGames = new Set(); // the appids whose launch option runs the wrapper
/** @type {Map<string, { text: string, copied: boolean }>} the lines handed out this session (appid → the line; `copied` = on the clipboard) */
export let steamEnvCopied = new Map();

/** Does a Steam game's launch option run the wrapper (its env reaches the game)? @param {unknown} key */
export function steamKeyWrapped(key) {
    const appid = steamAppIdOf(key);
    return !!appid && steamEnvGames.has(appid);
}

/** The row's label: "Steam launch option: set" / "on the clipboard — paste it in Steam" / "missing — ✕ copies it". Pure (`t` = `tr`,
 *  overridable for tests; `handed` = this game's `steamEnvCopied` entry). */
export function steamEnvRowLabel(info, t = tr, handed = null) {
    const head = t('games.detailsSteamEnv');
    if (!info) return `${head}: …`;
    if (info.supported === false) return `${head}: ${t('games.steamEnvFlatpak')}`;
    if (info.wrapped) return `${head}: ${t('games.steamEnvSet')}`;
    if (handed) return `${head}: ${t(handed.copied ? 'games.steamEnvOnClipboard' : 'games.steamEnvTypeIt')}`;
    return `${head}: ${t('games.steamEnvMissing')}`;
}

/** Forgets a handed-out line once Steam's launch option has the wrapper. @param {string} appid @param {boolean} wrapped */
function settleSteamEnvCopied(appid, wrapped) {
    if (wrapped) steamEnvCopied.delete(appid);
}

/** Called when the details view opens: only for a Steam game. */
export function loadSteamEnvRow(entry, key, isCurrent, rerender) {
    steamEnvRow = null;
    if (!entry || entry.kind !== 'steam' || !steamAppIdOf(key)) return;
    const row = { key, info: null };
    steamEnvRow = row;
    window.launcher.getSteamEnvGame(key).then((res) => {
        if (row !== steamEnvRow || !isCurrent()) return;
        if (!res || !res.ok || !res.available) { steamEnvRow = null; rerender(); return; }
        row.info = res;
        // Steam writes its launch options when a game starts: the badges follow what this fresh read says.
        const appid = steamAppIdOf(key);
        settleSteamEnvCopied(appid, !!res.wrapped);
        if (res.wrapped !== steamEnvGames.has(appid)) {
            if (res.wrapped) steamEnvGames.add(appid); else steamEnvGames.delete(appid);
            rerenderCoverBadges();
        }
        rerender();
    }).catch(ignoreError);
}

/** The handed-out line of the open row's game, or null. */
function steamEnvRowHanded() {
    return steamEnvRow ? steamEnvCopied.get(steamAppIdOf(steamEnvRow.key)) || null : null;
}

/** The details view's Steam row (or none). */
export function steamEnvDetailsActions(t = tr) {
    return steamEnvRow ? [{ id: 'steam-env', label: steamEnvRowLabel(steamEnvRow.info, t, steamEnvRowHanded()) }] : [];
}

/** The note under the details view's actions after ✕: where the line goes + the line itself (to type when the clipboard refused it). */
export function steamEnvDetailsNote(t = tr) {
    const handed = steamEnvRowHanded();
    if (!handed || !steamEnvRow.info || steamEnvRow.info.wrapped) return '';
    return safeHtml`<div class="game-details-note steam-env-note">${t(handed.copied ? 'games.steamEnvPasteHow' : 'games.steamEnvTypeHow')}`
        + safeHtml`<div class="steam-env-line">${handed.text}</div>${t('games.steamEnvSavedOnLaunch')}</div>`;
}

/** ✕ on the row: the launch option with the wrapper goes to the clipboard; the row + a note under the actions say where to paste it. */
export function copySteamEnvLine(rerender) {
    const row = steamEnvRow;
    if (!row || !row.info) return;
    if (row.info.supported === false) { showStatus(tr('toast.steamEnvFlatpak'), true, { ms: 5000 }); return; }
    window.launcher.copySteamLaunchOption(row.key).then((res) => {
        if (!res || !res.ok || typeof res.text !== 'string') { showStatus(tr('toast.steamEnvCopyFailed'), true); return; }
        if (!res.wrapped) steamEnvCopied.set(steamAppIdOf(row.key), { text: res.text, copied: res.copied !== false });
        if (res.copied === false) showStatus(tr('toast.steamEnvClipboardFailed'), true, { ms: 8000 });
        else showStatus(tr(res.wrapped ? 'toast.steamEnvCopiedAgain' : 'toast.steamEnvCopied'), false, { ms: 8000 });
        if (row !== steamEnvRow || typeof rerender !== 'function') return;
        rerender();
        const note = document.querySelector('#gamesDetailsContent .steam-env-note');
        if (note) note.scrollIntoView({ block: 'nearest' });
    }).catch(ignoreError);
}

/** Loads the games whose launch option runs the wrapper (startup, after a game), then redraws the covers. */
export async function refreshSteamEnvGames() {
    const res = await window.launcher.getSteamEnvGames().catch(() => null);
    if (!res || !res.ok) return;
    steamEnvGames = new Set(Array.isArray(res.games) ? res.games.map(String) : []);
    for (const appid of steamEnvGames) settleSteamEnvCopied(appid, true);
    rerenderCoverBadges();
}

/** Tests: the row + the configured games + the copied wrappers at once. */
export function setSteamEnvState(row, games, copied) {
    steamEnvRow = row; steamEnvGames = new Set(games || []); steamEnvCopied = new Map(Object.entries(copied || {}));
}
