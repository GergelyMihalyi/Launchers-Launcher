// The game details view's "Proton" row (Heroic and Steam games with a Proton runner — a Steam game gets them through its launch option's
// env wrapper, games-panel-steam-env.js): the row shows the switches the game will run with ("Proton: Wayland · FSR4 4.0.0"); ✕ opens a
// list inside the view where every switch steps Default → On → Off (✕) and a VALUE row (right under the switch it needs: the Wayland
// monitor, the FSR4 version) steps automatic → its choices (✕), ○ goes back. The table and the resolution are main's
// (lib/proton/proton-switches.js) — the renderer only draws the `get-proton-game` payload. The global defaults: Settings → Games → Proton
// (settings-proton.js). Also the cover BADGE (`protonBadge`, put together by games-panel-badges.js) of every Heroic / Steam game that runs
// with a switch active: Proton's logo from the user's Steam cache (`get-proton-games` `badge`), our own drawing without it. Background:
// docs/dev/proton.md

import { nextTriState } from '../../shared/tri-state.js';
import { navList, stepIndex } from '../controller/controller-edge.js';
import { currentTag, tr } from '../i18n/i18n.js';
import { showStatus } from '../toast.js';
import { $, ignoreError, rawHtml, safeHtml } from '../util.js';
import { rerenderCoverBadges } from './games-panel-badges.js';

// null = no row; { key, info: null (loading) | the `get-proton-game` payload, list: null | { focus } }
export let protonRow = null;
/** @param {typeof protonRow} v */
export function setProtonRow(v) { protonRow = v; }
// The cover badge's data (`get-proton-games`): the keys of the games with a switch active + the logo (`file://` URL or null).
export let protonBadgeData = { games: new Set(), src: null };
/** The fallback badge (our own drawing, a wine glass) — when the Steam cache has no Proton logo. */
const PROTON_BADGE_SRC = 'assets/icons/proton-badge.svg';

/** The next value of a value row's ✕ cycle: automatic ('') → its choices → automatic; a value no longer offered → automatic. Pure. */
export function nextProtonValue(val) {
    const cycle = ['', ...((val && val.options) || []).map((o) => o.value)];
    const i = cycle.indexOf(val ? val.value : '');
    return cycle[(i + 1) % cycle.length];
}

/** The list's rows: every switch, each value row right under the switch it needs (`requires`). Pure. */
export function protonListItems(info) {
    const values = (info && info.values) || [];
    const items = [];
    for (const sw of (info && info.switches) || []) {
        items.push({ kind: 'switch', id: sw.id, sw });
        for (const val of values) if (val.requires === sw.id) items.push({ kind: 'value', id: val.id, val });
    }
    return items;
}

/** The row's label: "Proton: Wayland · FSR4 4.0.0" / "Proton: nothing on" (an active value follows its switch). Pure (`t` = `tr`,
 * overridable for tests). */
export function protonRowLabel(info, t = tr) {
    const values = (info && info.values) || [];
    const on = ((info && info.switches) || []).filter((s) => s.active).map((s) => {
        const val = values.find((v) => v.requires === s.id && v.active);
        return val ? `${t(`proton.sw.${s.id}`)} ${val.value}` : t(`proton.sw.${s.id}`);
    });
    return `${t('games.detailsProton')}: ${on.length ? on.join(' · ') : t('games.protonNone')}`;
}

/** One switch's value text: "Default (off)" / "On" / "Off" + the notes. Pure. `client` = `heroic` / `steam`. */
export function protonSwitchValue(sw, t = tr, client = 'heroic') {
    const onOff = (b) => t(b ? 'settings.valueOn' : 'settings.valueOff');
    const value = sw.mode === 'default' ? t('games.protonDefault', { state: onOff(sw.defaultOn) }) : onOff(sw.mode === 'on');
    const notes = [];
    if (sw.heroic !== null) {
        // `heroic` = the client's own value (Heroic's, or the Steam launch option's — `client`)
        // `heroicOn` from main (a `value` switch: only its own value is "on" — `MESA_LOADER_DRIVER_OVERRIDE=radeonsi` is not Zink)
        const on = typeof sw.heroicOn === 'boolean' ? sw.heroicOn : sw.heroic === '1';
        const value = on ? onOff(true) : (sw.heroic === '0' ? onOff(false) : sw.heroic);
        notes.push(t(client === 'steam' ? 'games.protonInSteam' : 'games.protonInHeroic', { value }));
    }
    if (sw.blocked && sw.on) notes.push(t('games.protonNeeds', { name: t(`proton.sw.${sw.requires}`) }));
    return { value, notes };
}

/** One value row's text: "automatic (newest)" / the choice's label ("DP-3 — 2560×1080") + the notes. Pure. */
export function protonValueText(val, t = tr, client = 'heroic') {
    const notes = [];
    let value = t(`proton.valAuto.${val.id}`);
    if (val.value) {
        const opt = (val.options || []).find((o) => o.value === val.value);
        value = opt ? opt.label : val.value;
        if (!opt) notes.push(t(`proton.valMissing.${val.id}`));
    }
    if (val.heroic !== null) {
        const shown = val.heroic === '1' ? t('settings.valueOn') : (val.heroic === '0' ? t('settings.valueOff') : val.heroic);
        notes.push(t(client === 'steam' ? 'games.protonInSteam' : 'games.protonInHeroic', { value: shown }));
    }
    if (val.blocked && val.value) notes.push(t('games.protonNeeds', { name: t(`proton.sw.${val.requires}`) }));
    return { value, notes };
}

/** Called when the details view opens: only for a Heroic / Steam game; the row appears once main says it has a Proton runner. */
export function loadProtonRow(entry, key, isCurrent, rerender) {
    protonRow = null;
    if (!entry || (entry.kind !== 'heroic' && entry.kind !== 'steam') || !key) return;
    const row = { key, info: null, list: null };
    protonRow = row;
    window.launcher.getProtonGame(key).then((res) => {
        if (row !== protonRow || !isCurrent()) return;
        if (!res || !res.ok || !res.available) { protonRow = null; rerender(); return; }
        row.info = res;
        rerender();
    }).catch(ignoreError);
}

/** The details view's Proton row (or none). */
export function protonDetailsActions(t = tr) {
    return protonRow && protonRow.info ? [{ id: 'proton', label: protonRowLabel(protonRow.info, t) }] : [];
}

/** The warning above the switch list (i18n key), or ''. Pure. */
function protonListWarning(info) {
    if (info.client === 'steam' && info.wrapped === false) return 'games.protonSteamNoWrapper';
    if (info.runnerMissing) return 'games.protonToolMissing';
    return info.readsSwitches ? '' : 'games.protonNotGe';
}

export function protonListOpen() {
    return !!(protonRow && protonRow.info && protonRow.list);
}

export function openProtonList() {
    if (!protonRow || !protonRow.info) return;
    protonRow.list = { focus: 0 };
}

/** Draws the list into the details view's content (instead of the card). */
export function renderProtonList() {
    const { info, list } = protonRow;
    const items = protonListItems(info);
    if (list.focus >= items.length) list.focus = Math.max(0, items.length - 1);
    const runnerName = info.runner || (info.client === 'steam' ? tr('games.protonSteamDefault') : '?');
    const runner = safeHtml`<div class="settings-subhead">${tr('games.protonRunner', { name: runnerName })}</div>`;
    const warnKey = protonListWarning(info);
    const warn = warnKey ? safeHtml`<div class="game-details-note">${tr(warnKey)}</div>` : '';
    const rows = items.map((item, i) => {
        const isValue = item.kind === 'value';
        const { value, notes } = isValue ? protonValueText(item.val, tr, info.client) : protonSwitchValue(item.sw, tr, info.client);
        const note = notes.length ? rawHtml(` ${currentTag(notes.join(' · '), { paren: true })}`) : '';
        const cls = `settings-item settings-row${isValue ? ' proton-value-row' : ''}${i === list.focus ? ' focused' : ''}`;
        return safeHtml`<div class="${cls}"><span class="settings-row-main">`
            + safeHtml`<span class="settings-row-label">${tr(isValue ? `proton.val.${item.id}` : `proton.sw.${item.id}`)}${note}</span>`
            + safeHtml`<span class="settings-row-value">${value}</span></span></div>`;
    }).join('');
    const focused = items[list.focus];
    const hintKey = focused && (focused.kind === 'value' ? `proton.valHint.${focused.id}` : `proton.swHint.${focused.id}`);
    const hint = focused ? safeHtml`<div class="game-details-note">${tr(hintKey)}</div>` : '';
    $('gamesDetailsContent').innerHTML = runner + warn + rows + hint;
    const f = document.querySelector('#gamesDetailsContent .settings-item.focused');
    if (f) f.scrollIntoView({ block: 'nearest' });
}

/** ✕ on a row: a switch's next mode / a value row's next value is saved, main sends back the whole fresh state. */
function stepProtonItem(rerender) {
    const row = protonRow;
    const item = row && row.info && protonListItems(row.info)[row.list.focus];
    if (!item) return;
    const saved = item.kind === 'value'
        ? window.launcher.setProtonGameValue(row.key, item.id, nextProtonValue(item.val))
        : window.launcher.setProtonGame(row.key, item.id, nextTriState(item.sw.mode));
    saved.then((res) => {
        if (row !== protonRow) return;
        if (!res || !res.ok || !res.available) { showStatus(tr('toast.protonFailed'), true); return; }
        row.info = res;
        refreshProtonGames().catch(ignoreError);
        rerender();
    }).catch(ignoreError);
}

/** Input while the list is open (`rerender` = the details view's render: it draws this list while `protonListOpen()`). */
export function handleProtonListInput(gp, states, rerender) {
    const n = protonListItems(protonRow.info).length;
    navList(gp, states, {
        count: n,
        move: (d, repeated) => { protonRow.list.focus = stepIndex(protonRow.list.focus, d, n, repeated); rerender(); },
        onSelect: () => stepProtonItem(rerender),
        onBack: () => { protonRow.list = null; rerender(); },
    });
}

/** The cover badge of a game with a Proton switch active, else ''. `.proton-logo` crops the logo out of the Steam header image
 * and keys out its grey background (the `#protonLogoKey` SVG filter in index.html). */
export function protonBadge(key) {
    if (!key || !protonBadgeData.games.has(key)) return '';
    return protonBadgeData.src
        ? safeHtml`<img class="cover-badge proton-logo" src="${protonBadgeData.src}" alt="" aria-hidden="true">`
        : safeHtml`<img class="cover-badge" src="${PROTON_BADGE_SRC}" alt="" aria-hidden="true">`;
}

/** Loads the badge data (startup, and after a per-game or default change), then redraws the covers. */
export async function refreshProtonGames() {
    const res = await window.launcher.getProtonGames().catch(() => null);
    if (!res || !res.ok) return;
    protonBadgeData = {
        games: new Set(Array.isArray(res.games) ? res.games : []),
        src: typeof res.badge === 'string' && res.badge.startsWith('file://') ? res.badge : null,
    };
    rerenderCoverBadges();
}

/** Tests: the badge's data. */
export function setProtonBadgeData(d) { protonBadgeData = d; }
