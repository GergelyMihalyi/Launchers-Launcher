// The per-launcher menu (`#cardMenuOverlay`), opened anchored next to a launcher tile of the sidebar's grids (sidebar-launcher-grid.js
// `openAnchoredCardMenu`): ✕ on a launcher / emulator tile = the 'actions' page (launch / its games / settings ▸), □ = the settings page
// directly. Only the small 'actions' page stays next to the tile; the settings page and its sub-pages open in the middle (`data-page`). The
// settings page is the ONE place of every per-launcher setting: category ▸, accent ▸, native/flatpak, manual folder, ROM folder, frame
// generation (the emulator's Lossless Scaling wizard), RetroArch's "one entry per game" + "Download missing covers" (its page:
// card-menu-covers.js), "keep open after the game" (card-menu-stay-open.js), move to the start, remove. This file: the menu's state, lifecycle (+ the launcher facts its rows depend on: the
// catalog entry, the frame-generation status, RetroArch's switch), render and input; the rows and what choosing one does:
// card-menu-rows.js; the category / accent pick pages: card-menu-pick-pages.js. A launcher whose program is gone (`missing`) gets its fix
// rows first on the 'actions' page. Background: docs/dev/renderer/home.md#launcher-menu

import { navList, stepIndex } from '../controller/controller-edge.js';
import { btnGlyph } from '../controller/controller-labels.js';
import { createOverlay } from '../controller/overlay-lifecycle.js';
import { tr } from '../i18n/i18n.js';
import { subviewHint } from '../settings/settings-subview-kit.js';
import { HOME_EDGE_KEYS, buttonStates, homeView, launchers } from '../state.js';
import { showStatus } from '../toast.js';
import { $, ignoreError, safeHtml } from '../util.js';
import { handleRetroCoversInput, renderRetroCoversPage } from './card-menu-covers.js';
import { handleCardAccentInput, handleCardCategoryInput, renderCardAccentPage, renderCardCategoryPage } from './card-menu-pick-pages.js';
import { cardMenuActionRows, cardMenuRemoveArmed, cardMenuRootRows, cardMenuRows, clearCardMenuArm, selectCardMenuRow } from './card-menu-rows.js';
import { loadCardMenuStayOpen } from './card-menu-stay-open.js';

export let cardMenuLauncherId = null;
/** @param {typeof cardMenuLauncherId} v */
export function setCardMenuLauncherId(v) { cardMenuLauncherId = v; }
// 'actions' (the launcher popup: launch / its games / settings ▸) | 'root' (the launcher's settings — the ONE place of every per-launcher
// setting) | 'accent' | 'category' | 'covers' (RetroArch: card-menu-covers.js)
export let cardMenuPage = 'root';
/** @param {typeof cardMenuPage} v */
export function setCardMenuPage(v) { cardMenuPage = v; }
export let cardMenuFocus = 0;
/** @param {typeof cardMenuFocus} v */
export function setCardMenuFocus(v) { cardMenuFocus = v; }
export let cardMenuFromActions = false; // the settings page was entered from 'actions' → ○ steps back there
/** @param {typeof cardMenuFromActions} v */
export function setCardMenuFromActions(v) { cardMenuFromActions = v; }
// The catalog's static fields (which ids are dual-variant, their Flathub id), fetched once on the first open — the variant / manual-folder
// rows and a missing launcher's fix rows depend on it.
export let cardMenuCatalog = null;
// The launcher's entry in the frame-generation status (`get-frame-gen-status`, main-side TTL-cached — cheap after the first), fetched on
// every open: the "Frame generation" row only shows for an emulator it can work with. null = not known (yet) / not such a launcher.
export let cardMenuFrameGen = null;
// The RetroArch launcher's "one entry per game" switch (`retroOneVariant`: the region / revision / beta versions of a title collapsed in the
// Games panel, lib/games/retroarch-lists.js) — mirrored here, refetched when the RetroArch menu opens.
export const RETROARCH_LAUNCHER_ID = 'retroarch';
export let cardMenuRetroOneVariant = true;
// `launchers-changed` (set-launcher-order / remove-launcher / set-launcher-accent) triggers a generic "ORDER SAVED" toast in
// renderer/ipc/home-pushes.js — the card menu shows its own, more precise toast, so the next generic one is suppressed (once).
export let suppressLaunchersToast = false;
/** @param {typeof suppressLaunchersToast} v */
export function setSuppressLaunchersToast(v) { suppressLaunchersToast = v; }

// Lifecycle on the shared `createOverlay` (renderer/controller/overlay-lifecycle.js).
export const cardMenu = createOverlay({
    elementId: 'cardMenuOverlay',
    // The opening ✕ hold / □ may still be held — the menu must not take it as an immediate selection.
    enterStates: { cross: true },
    // The main nav's ✕/PS edge state: if an action was chosen with ✕, the main branch must not take it as a new launch on the next frame.
    syncOnClose: () => ({ states: buttonStates, keys: HOME_EDGE_KEYS }),
    onOpen: (launcherId, page) => {
        cardMenuLauncherId = launcherId;
        cardMenuPage = page === 'actions' ? 'actions' : 'root';
        cardMenuFromActions = false;
        cardMenuFocus = 0;
        cardMenuFrameGen = null;
        clearCardMenuArm();
        renderCardMenu();
        loadCardMenuFrameGen(launcherId);
        if (launcherId === RETROARCH_LAUNCHER_ID) loadCardMenuRetroOneVariant();
        loadCardMenuStayOpen(launcherId);
        if (!cardMenuCatalog) {
            window.launcher.listLauncherCatalog().then(({ items: list }) => {
                // rows appear (variant / path, a missing launcher's fix rows): the focus stays on its row by id — on the first row it stays
                // first (a missing launcher's fix row then)
                const focusedId = cardMenuFocus > 0 ? (cardMenuRows()[cardMenuFocus] || {}).id : null;
                cardMenuCatalog = (Array.isArray(list) ? list : []).map((e) => ({
                    id: e.id, dual: !!e.nativeCmd, flathubId: e.flathubId || null, flathubPending: !!e.flathubPending,
                }));
                if (!cardMenu.isOpen() || (cardMenuPage !== 'root' && cardMenuPage !== 'actions')) return;
                if (focusedId) cardMenuFocus = Math.max(0, cardMenuRows().findIndex((r) => r.id === focusedId));
                renderCardMenu();
            }).catch(ignoreError);
        }
    },
    onClose: () => {
        clearCardMenuArm();
        // The anchored position belongs to this one opening (sidebar-launcher-grid.js openAnchoredCardMenu sets it again on the next one).
        $('cardMenuOverlay').classList.remove('anchored');
    },
});

// The frame-generation entry of the opened launcher → the settings page gets its row (the focus stays on the same row).
function loadCardMenuFrameGen(launcherId) {
    window.launcher.getFrameGenStatus().then((status) => {
        const app = status && status.ok ? (status.apps || []).find((a) => a.launcherId === launcherId) : null;
        if (!app || app.unsupported || !cardMenu.isOpen() || cardMenuLauncherId !== launcherId) return;
        const focusedId = (cardMenuRows()[cardMenuFocus] || {}).id;
        cardMenuFrameGen = { ready: !!app.ready };
        if (cardMenuPage !== 'root') return;
        cardMenuFocus = Math.max(0, cardMenuRows().findIndex((r) => r.id === focusedId));
        renderCardMenu();
    }).catch(ignoreError);
}

function loadCardMenuRetroOneVariant() {
    window.launcher.getPref('retroOneVariant').then((on) => {
        cardMenuRetroOneVariant = on !== false;
        if (cardMenu.isOpen() && cardMenuPage === 'root') renderCardMenu();
    }).catch(ignoreError);
}

// The `pref-changed` push of the switch (renderer/ipc/pref-pushes.js PREF_PUSH): the row, the toast, and the tiles' game counts (they count by it).
export function onRetroOneVariantPref(value, ok) {
    cardMenuRetroOneVariant = value !== false;
    if (cardMenu.isOpen() && cardMenuPage === 'root') renderCardMenu();
    showStatus(tr(!ok ? 'toast.retroOneVariantFailed' : (cardMenuRetroOneVariant ? 'toast.retroOneVariantOn' : 'toast.retroOneVariantOff')), !ok);
    if (ok) homeView.refreshGameCounts();
}

// `page`: 'actions' = the launcher popup, otherwise the settings page.
export function openCardMenu(launcherId, page) { cardMenu.open(launcherId, page); }

export function closeCardMenu(gp) { cardMenu.close(gp); }

export function cardMenuLauncher() {
    return launchers.find((l) => l.id === cardMenuLauncherId) || null;
}

// The page into the overlay's `data-page` (only 'actions' is anchored next to the tile — styles/sidebar/04-sidebar-grids.css; a long
// settings list ran off the screen next to a lower tile), then the page, then the focused row into view (a long list scrolls).
export function renderCardMenu() {
    $('cardMenuOverlay').dataset.page = cardMenuPage;
    renderCardMenuPage();
    const f = document.querySelector('#cardMenuContent .settings-item.focused');
    if (f) f.scrollIntoView({ block: 'nearest' });
}

function renderCardMenuPage() {
    const l = cardMenuLauncher();
    $('cardMenuTitle').textContent = l ? l.name : tr('card.menuTitle');
    $('cardMenuHint').innerHTML = subviewHint('hint.select');
    if (cardMenuPage === 'covers') { renderRetroCoversPage(); return; }
    if (cardMenuPage === 'category') { renderCardCategoryPage(); return; }
    if (cardMenuPage === 'accent') { renderCardAccentPage(); return; }

    const rows = cardMenuRows();
    $('cardMenuContent').innerHTML = rows.map((r, i) => {
        const armed = r.id === 'remove' && cardMenuRemoveArmed();
        const label = armed ? tr('sv.powerConfirm', { confirm: btnGlyph('confirm') }) : r.label;
        const cls = ['settings-item'];
        if (i === cardMenuFocus) cls.push('focused');
        if (armed) cls.push('armed');
        return safeHtml`<div class="${cls.join(' ')}"><span class="bt-name">${label}</span></div>`;
    }).join('');
}

// ○ inside a sub-page: back to the settings page, from the settings page back to the actions (if it came from there).
export function cardMenuBackToRoot(fromRow) {
    cardMenuPage = 'root';
    cardMenuFocus = Math.max(0, cardMenuRootRows().findIndex((r) => r.id === fromRow));
    renderCardMenu();
}

export function handleCardMenuInput(gp) {
    if (cardMenuPage === 'covers') { handleRetroCoversInput(gp); return; }
    if (cardMenuPage === 'category') { handleCardCategoryInput(gp); return; }
    if (cardMenuPage === 'accent') { handleCardAccentInput(gp); return; }
    const rows = cardMenuRows();
    navList(gp, cardMenu.states, {
        count: rows.length,
        move: (d, repeated) => { cardMenuFocus = stepIndex(cardMenuFocus, d, rows.length, repeated); clearCardMenuArm(); renderCardMenu(); },
        onSelect: () => selectCardMenuRow(gp, rows[cardMenuFocus]),
        onBack: () => {
            if (cardMenuPage === 'root' && cardMenuFromActions) {
                clearCardMenuArm();
                cardMenuPage = 'actions';
                cardMenuFromActions = false;
                cardMenuFocus = Math.max(0, cardMenuActionRows().findIndex((r) => r.id === 'settings'));
                renderCardMenu();
                return;
            }
            closeCardMenu(gp);
        },
    });
}
