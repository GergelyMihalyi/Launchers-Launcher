// The per-launcher menu (`#cardMenuOverlay`), opened anchored next to a launcher tile of the sidebar's grids (sidebar-views.js
// `openAnchoredCardMenu`): ✕ on a launcher / emulator tile = the 'actions' page (launch / its games / settings ▸), □ = the settings page
// directly. Only the small 'actions' page stays next to the tile; the settings page and its sub-pages open in the middle (`data-page`). The
// settings page is the ONE place of every per-launcher setting: category ▸, accent ▸, native/flatpak, manual folder, ROM folder, frame
// generation (the emulator's Lossless Scaling wizard), RetroArch's "one entry per game" + "Download missing covers" (its page:
// card-menu-covers.js), move to the start, remove. Background: docs/dev/renderer/sidebar.md

import { navList, stepIndex } from '../controller/controller-edge.js';
import { btnGlyph } from '../controller/controller-labels.js';
import { feedback } from '../feedback.js';
import { launchLauncher } from '../gamepad.js';
import { LAUNCHER_ID_TO_GAMES_SOURCE, customGameLauncherIds, openGamesPanelForLauncher } from '../games-panel/games-panel-sources.js';
import { currentTag, tr } from '../i18n/i18n.js';
import { EMU_SETUP_LAUNCHER_IDS } from '../settings/settings-emu-setup.js';
import { openFrameGenWizardFor } from '../settings/settings-frame-gen.js';
import { launcherCanHaveRomSource, openLauncherRowAction } from '../settings/settings-launcher-row-menu.js';
import { launcherHasRomDirs } from '../settings/settings-melonds-rom-dirs.js';
import { subviewHint } from '../settings/settings-subview-kit.js';
import { openSettingsView } from '../settings/settings.js';
import { HOME_EDGE_KEYS, LAUNCHER_CATEGORIES, buttonStates, customSections, homeView, launchers } from '../state.js';
import { showStatus } from '../toast.js';
import { $, createOverlay, esc, ignoreError } from '../util.js';
import { handleRetroCoversInput, openRetroCoversPage, renderRetroCoversPage } from './card-menu-covers.js';
import { CARD_REMOVE_ARM_MS, removeLauncherWithUndo } from './launcher-remove-undo.js';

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
let cardMenuFromActions = false; // the settings page was entered from 'actions' → ○ steps back there
// The catalog's static fields (which ids are dual-variant), fetched once on the first open — the variant / manual-folder rows depend on it.
export let cardMenuCatalog = null;
// The launcher's entry in the frame-generation status (`get-frame-gen-status`, main-side TTL-cached — cheap after the first), fetched on
// every open: the "Frame generation" row only shows for an emulator it can work with. null = not known (yet) / not such a launcher.
let cardMenuFrameGen = null;
// The RetroArch launcher's "one entry per game" switch (`retroOneVariant`: the region / revision / beta versions of a title collapsed in the
// Games panel, lib/games/retroarch-lists.js) — mirrored here, refetched when the RetroArch menu opens.
const RETROARCH_LAUNCHER_ID = 'retroarch';
let cardMenuRetroOneVariant = true;
// `launchers-changed` (set-launcher-order / remove-launcher / set-launcher-accent) triggers a generic "ORDER SAVED" toast in
// renderer/ipc.js — the card menu shows its own, more precise toast, so the next generic one is suppressed (once).
export let suppressLaunchersToast = false;
/** @param {typeof suppressLaunchersToast} v */
export function setSuppressLaunchersToast(v) { suppressLaunchersToast = v; }

// Remove = confirmation + undo (renderer/home/launcher-remove-undo.js): the first ✕ on the "Remove" row only ARMS it (the system menu
// pattern, resets by itself after `CARD_REMOVE_ARM_MS`), the second executes.
let cardMenuRemoveArmed = false;
let cardMenuArmTimer = null;

function clearCardMenuArm() {
    if (cardMenuArmTimer) { clearTimeout(cardMenuArmTimer); cardMenuArmTimer = null; }
    cardMenuRemoveArmed = false;
}

// A fixed palette for the kiosk (not a full HSV picker) — reuses the `.theme-swatch` pattern. `hex: null` = "Default" (deletes the
// `launcherAccents` entry → back to the default / the global --accent).
export const CARD_ACCENT_PALETTE = [
    { hex: null },
    { hex: '#1a9fff' }, { hex: '#7a5cff' }, { hex: '#ff7a2f' }, { hex: '#2ecc71' },
    { hex: '#ff4f9d' }, { hex: '#e74c3c' }, { hex: '#22d3ee' }, { hex: '#f5b301' },
];

// Lifecycle on the shared `createOverlay` (renderer/util.js).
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
        if (!cardMenuCatalog) {
            window.launcher.listLauncherCatalog().then((list) => {
                cardMenuCatalog = (Array.isArray(list) ? list : []).map((e) => ({ id: e.id, dual: !!e.nativeCmd }));
                if (cardMenu.isOpen() && cardMenuPage === 'root') renderCardMenu();
            }).catch(ignoreError);
        }
    },
    onClose: () => {
        clearCardMenuArm();
        // The anchored position belongs to this one opening (sidebar-views.js openAnchoredCardMenu sets it again on the next one).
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

// The `pref-changed` push of the switch (renderer/ipc.js PREF_PUSH): the row, the toast, and the tiles' game counts (they count by it).
export function onRetroOneVariantPref(value, ok) {
    cardMenuRetroOneVariant = value !== false;
    if (cardMenu.isOpen() && cardMenuPage === 'root') renderCardMenu();
    showStatus(tr(!ok ? 'toast.retroOneVariantFailed' : (cardMenuRetroOneVariant ? 'toast.retroOneVariantOn' : 'toast.retroOneVariantOff')), !ok);
    if (ok) homeView.refreshGameCounts();
}

// `page`: 'actions' = the launcher popup, otherwise the settings page.
export function openCardMenu(launcherId, page) { cardMenu.open(launcherId, page); }

export function closeCardMenu(gp) { cardMenu.close(gp); }

function cardMenuLauncher() {
    return launchers.find((l) => l.id === cardMenuLauncherId) || null;
}

// Is the launcher id known in the Games panel's source model (renderer/games-panel/games-panel-sources.js LAUNCHER_ID_TO_GAMES_SOURCE) — the
// "Open games" row only appears for such a launcher (a custom/unknown launcher has no "game list").
function launcherHasGamesEntry(id) {
    return id === 'heroic' || !!LAUNCHER_ID_TO_GAMES_SOURCE[id] || customGameLauncherIds.has(id);
}

// The category choices: the built-in ones + the user-made sections (`customSections`, renderer/state.js).
export function cardMenuCategoryRows() {
    return [
        ...LAUNCHER_CATEGORIES.map((id) => ({ id, label: tr(`category.${id}`) })),
        ...customSections.map((x) => ({ id: x.id, label: x.name })),
    ];
}

// The display name of a category id (built-in → tr, section → its name).
function launcherCategoryLabel(id) {
    if (LAUNCHER_CATEGORIES.includes(id)) return tr(`category.${id}`);
    const sec = customSections.find((x) => x.id === id);
    return sec ? sec.name : tr('category.launcher');
}

// The launcher popup's rows: launch, its games (if it has a game list), the settings.
export function cardMenuActionRows() {
    const l = cardMenuLauncher();
    const rows = [{ id: 'launch', label: tr('card.menuLaunch') }];
    if (l && launcherHasGamesEntry(l.id)) rows.push({ id: 'games', label: tr('card.menuItsGames') });
    rows.push({ id: 'settings', label: tr('card.menuSettings') });
    return rows;
}

// The launcher's settings — every per-launcher setting in one list. The variant / manual-folder / ROM-folder rows start their flow in
// Settings → Launchers on this launcher (`openLauncherRowAction`, settings-launcher-row-menu.js) — the multi-step pickers live there.
export function cardMenuRootRows() {
    const l = cardMenuLauncher();
    const cat = cardMenuCatalog && l ? cardMenuCatalog.find((e) => e.id === l.id) : null;
    const rows = [
        { id: 'category', label: tr('card.menuCategory', { category: launcherCategoryLabel(l && l.category) }) },
        { id: 'accent', label: tr('card.menuAccent') },
    ];
    if (cat && cat.dual) {
        rows.push({ id: 'variant', label: tr('card.menuVariant') });
        rows.push({ id: 'setPath', label: tr('card.menuSetPath') });
    }
    if (l && launcherCanHaveRomSource(l.id)) rows.push({ id: 'romSource', label: tr('card.menuRomSource') });
    if (l && launcherHasRomDirs(l.id)) rows.push({ id: 'romDirs', label: tr('card.menuRomDirs') });
    if (l && EMU_SETUP_LAUNCHER_IDS.includes(l.id)) rows.push({ id: 'emuSetup', label: tr('card.menuEmuSetup') });
    if (cardMenuFrameGen) {
        const state = tr(cardMenuFrameGen.ready ? 'card.frameGenReady' : 'card.frameGenTodo');
        rows.push({ id: 'frameGen', label: tr('card.menuFrameGen', { state }) });
    }
    if (l && l.id === RETROARCH_LAUNCHER_ID) {
        const state = tr(cardMenuRetroOneVariant ? 'card.retroOneVariantOn' : 'card.retroOneVariantOff');
        rows.push({ id: 'retroOneVariant', label: tr('card.menuRetroOneVariant', { state }) });
        rows.push({ id: 'retroCovers', label: tr('card.menuRetroCovers') });
    }
    rows.push({ id: 'toFront', label: tr('card.menuToFront') });
    if (l && l.custom) rows.push({ id: 'remove', label: tr('card.menuRemove') });
    return rows;
}

function cardMenuRows() {
    if (cardMenuPage === 'actions') return cardMenuActionRows();
    if (cardMenuPage === 'category') return cardMenuCategoryRows();
    return cardMenuRootRows();
}

// Choosing the "Open games" row: the card menu closes in any case (the user lands either in the Games panel or — for an empty source,
// by user decision — in the card view); openGamesPanelForLauncher (renderer/games-panel/games-panel.js) decides asynchronously whether
// there is a source to open.
function openLauncherGamesFromCardMenu(launcherId, gp) {
    const name = (cardMenuLauncher() || {}).name || '';
    closeCardMenu(gp);
    openGamesPanelForLauncher(launcherId).then((opened) => {
        if (!opened) showStatus(tr('toast.cardGamesEmpty', { name }));
    }).catch(ignoreError);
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

    if (cardMenuPage === 'category') {
        const cur = l && l.category;
        $('cardMenuContent').innerHTML = cardMenuCategoryRows().map((r, i) => {
            const tag = r.id === cur ? ` ${currentTag()}` : '';
            return `<div class="settings-item ${i === cardMenuFocus ? 'focused' : ''}"><span class="bt-name">${esc(r.label)}</span>${tag}</div>`;
        }).join('');
        return;
    }

    if (cardMenuPage === 'accent') {
        const cur = (l && l.accent) || null;
        $('cardMenuContent').innerHTML = CARD_ACCENT_PALETTE.map((c, i) => {
            const sw = c.hex
                ? `<span class="theme-swatch"><span style="background:${c.hex}"></span></span>`
                : '';
            const label = c.hex ? c.hex.toUpperCase() : tr('card.accentDefault');
            const tag = (c.hex || null) === cur ? ` ${currentTag()}` : '';
            return `<div class="settings-item ${i === cardMenuFocus ? 'focused' : ''}">${sw}<span class="bt-name">${esc(label)}</span>${tag}</div>`;
        }).join('');
        return;
    }

    const rows = cardMenuRows();
    $('cardMenuContent').innerHTML = rows.map((r, i) => {
        const armed = r.id === 'remove' && cardMenuRemoveArmed;
        const label = armed ? tr('sv.powerConfirm', { confirm: btnGlyph('confirm') }) : r.label;
        const cls = ['settings-item'];
        if (i === cardMenuFocus) cls.push('focused');
        if (armed) cls.push('armed');
        return `<div class="${cls.join(' ')}"><span class="bt-name">${esc(label)}</span></div>`;
    }).join('');
}

export function selectCardMenuRow(gp, row) {
    if (!row) return;
    if (row.id === 'launch') {
        const id = cardMenuLauncherId;
        closeCardMenu(gp);
        launchLauncher(id);
        return;
    }
    if (row.id === 'settings') {
        cardMenuPage = 'root';
        cardMenuFromActions = true;
        cardMenuFocus = 0;
        feedback('nav');
        renderCardMenu();
        return;
    }
    if (row.id === 'category') {
        const cur = (cardMenuLauncher() || {}).category;
        cardMenuPage = 'category';
        cardMenuFocus = Math.max(0, cardMenuCategoryRows().findIndex((r) => r.id === cur));
        renderCardMenu();
        return;
    }
    if (row.id === 'variant' || row.id === 'setPath' || row.id === 'romSource' || row.id === 'romDirs') {
        const id = cardMenuLauncherId;
        const item = row.id === 'romSource' && customGameLauncherIds.has(id) ? 'romSourceEdit' : row.id;
        closeCardMenu(gp);
        openLauncherRowAction(id, item);
        return;
    }
    if (row.id === 'games') {
        openLauncherGamesFromCardMenu(cardMenuLauncherId, gp);
        return;
    }
    if (row.id === 'emuSetup') { closeCardMenu(gp); openSettingsView('emu-setup'); return; }
    if (row.id === 'frameGen') {
        const id = cardMenuLauncherId;
        feedback('nav');
        closeCardMenu(gp);
        openFrameGenWizardFor(id);
        return;
    }
    if (row.id === 'retroCovers') { feedback('nav'); openRetroCoversPage(); return; }
    if (row.id === 'retroOneVariant') {
        feedback('nav');
        window.launcher.setPref('retroOneVariant', !cardMenuRetroOneVariant); // the push redraws (onRetroOneVariantPref)
        return;
    }
    if (row.id === 'accent') {
        const cur = (cardMenuLauncher() || {}).accent || null;
        const idx = CARD_ACCENT_PALETTE.findIndex((c) => (c.hex || null) === cur);
        cardMenuPage = 'accent';
        cardMenuFocus = idx >= 0 ? idx : 0;
        renderCardMenu();
        return;
    }
    if (row.id === 'toFront') {
        const ids = [cardMenuLauncherId, ...launchers.filter((l) => l.id !== cardMenuLauncherId).map((l) => l.id)];
        suppressLaunchersToast = true;
        window.launcher.setLauncherOrder(ids);
        showStatus(tr('toast.cardToFront'));
        closeCardMenu(gp);
        return;
    }
    if (row.id === 'remove') {
        if (!cardMenuRemoveArmed) {
            cardMenuRemoveArmed = true;
            feedback('nav');
            renderCardMenu();
            cardMenuArmTimer = setTimeout(() => {
                cardMenuArmTimer = null;
                cardMenuRemoveArmed = false;
                if (cardMenu.isOpen()) renderCardMenu();
            }, CARD_REMOVE_ARM_MS);
            return;
        }
        clearCardMenuArm();
        feedback('launch');
        removeLauncherWithUndo(cardMenuLauncherId, (cardMenuLauncher() || {}).name || '');
        closeCardMenu(gp);
    }
}

// ○ inside a sub-page: back to the settings page, from the settings page back to the actions (if it came from there).
export function cardMenuBackToRoot(fromRow) {
    cardMenuPage = 'root';
    cardMenuFocus = Math.max(0, cardMenuRootRows().findIndex((r) => r.id === fromRow));
    renderCardMenu();
}

export function handleCardMenuInput(gp) {
    if (cardMenuPage === 'covers') { handleRetroCoversInput(gp); return; }
    if (cardMenuPage === 'category') {
        const rows = cardMenuCategoryRows();
        navList(gp, cardMenu.states, {
            count: rows.length,
            move: (d, repeated) => { cardMenuFocus = stepIndex(cardMenuFocus, d, rows.length, repeated); renderCardMenu(); },
            onSelect: () => {
                const r = rows[cardMenuFocus];
                if (!r) return;
                suppressLaunchersToast = true;
                window.launcher.setLauncherCategory({ id: cardMenuLauncherId, category: r.id });
                showStatus(tr('toast.cardCategorySet', { category: r.label }));
                closeCardMenu(gp);
            },
            onBack: () => cardMenuBackToRoot('category'),
        });
        return;
    }
    if (cardMenuPage === 'accent') {
        const count = CARD_ACCENT_PALETTE.length;
        navList(gp, cardMenu.states, {
            count,
            move: (d, repeated) => { cardMenuFocus = stepIndex(cardMenuFocus, d, count, repeated); renderCardMenu(); },
            onSelect: () => {
                const c = CARD_ACCENT_PALETTE[cardMenuFocus];
                suppressLaunchersToast = true;
                window.launcher.setLauncherAccent({ id: cardMenuLauncherId, accent: c.hex });
                showStatus(tr('toast.cardAccentSet'));
                closeCardMenu(gp);
            },
            // The rows of the settings page vary per launcher — back onto the "Accent color" row by id.
            onBack: () => cardMenuBackToRoot('accent'),
        });
        return;
    }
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
