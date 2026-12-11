// The launcher menu's "Keep open after the game" row (card-menu-rows.js) — only for a launcher games are played THROUGH that may stay
// running after the game (the registry's `outlivesGame`: RecompLauncher). Its state mirrors the `launcherStayOpen` pref (refetched when
// such a launcher's menu opens), ✕ toggles it in place; the `pref-changed` push redraws + says it. Default: closed after the game (main:
// lib/launch/launcher-after-game.js). Background: docs/dev/renderer/home.md#launcher-menu

import { OUTLIVES_GAME_IDS } from '../../shared/launcher-registry.js';
import { feedback } from '../feedback.js';
import { tr } from '../i18n/i18n.js';
import { showStatus } from '../toast.js';
import { ignoreError } from '../util.js';
import { cardMenu, cardMenuLauncher, cardMenuPage, renderCardMenu } from './card-menu.js';

// `{ <launcher id>: boolean }` — the stored pref (a missing id = false: closed after the game).
let cardMenuStayOpenPref = {};

function rerenderStayOpenRow() {
    if (cardMenu.isOpen() && cardMenuPage === 'root') renderCardMenu();
}

/** @param {unknown} value */
function setStayOpenPref(value) {
    cardMenuStayOpenPref = value && typeof value === 'object' ? /** @type {Record<string, boolean>} */ (value) : {};
}

// The menu of such a launcher opened: its switch is read again (another window / a hand config edit may have changed it).
/** @param {string} launcherId */
export function loadCardMenuStayOpen(launcherId) {
    if (!OUTLIVES_GAME_IDS.includes(launcherId)) return;
    window.launcher.getPref('launcherStayOpen').then((value) => {
        setStayOpenPref(value);
        rerenderStayOpenRow();
    }).catch(ignoreError);
}

// The row of the launcher's settings page, or null for a launcher that does not outlive its game.
/** @param {string} launcherId */
export function cardMenuStayOpenRow(launcherId) {
    if (!OUTLIVES_GAME_IDS.includes(launcherId)) return null;
    const state = tr(cardMenuStayOpenPref[launcherId] === true ? 'card.stayOpenYes' : 'card.stayOpenNo');
    return { id: 'stayOpen', label: tr('card.menuStayOpen', { state }) };
}

/** @param {string} launcherId */
export function toggleCardMenuStayOpen(launcherId) {
    feedback('nav');
    window.launcher.setPref('launcherStayOpen', { [launcherId]: cardMenuStayOpenPref[launcherId] !== true });
}

// The `pref-changed` push (renderer/ipc/pref-pushes.js PREF_PUSH): `value` is the STORED map — on a failed write the old one.
export function onLauncherStayOpenPref(value, ok) {
    setStayOpenPref(value);
    rerenderStayOpenRow();
    const l = cardMenuLauncher();
    const name = l ? l.name : '';
    const on = !!l && cardMenuStayOpenPref[l.id] === true;
    showStatus(tr(!ok ? 'toast.stayOpenFailed' : (on ? 'toast.stayOpenOn' : 'toast.stayOpenOff'), { name }), !ok);
}
