// Skeleton of the Settings panel: category list <-> item list <-> subview switching, the main input dispatcher (the two columns' drawing:
// settings-columns.js, their input: settings-columns-input.js; the shared subview helpers: settings-subview-kit.js). The subviews live in separate renderer/settings/<topic>/settings-*.js
// files. Layout: the left column
// (#settingsMenuList) only shows the categories; the right one (#settingsContent) the focused category's item list ("items" zone), then,
// once an item is chosen, the subview ("content" zone) — the right side follows the left focus LIVE. A NEW SUBVIEW = 2 places: a
// `SETTINGS_MENU` row (settings-menu.js, with `group:` pointing to an existing SETTINGS_GROUPS category) + a `settings-<id>.js` that
// registers `SETTINGS_VIEWS['<id>'] = { open, handle }` at its bottom (`test/contracts/settings-views.test.js` guards the pairing at source
// level, and that every `group` is an existing category). 8 categories, none with more than 7-8 items; the order follows the expected
// frequency. Background: docs/dev/renderer/settings.md#panel-structure

import { syncEdge } from '../controller/controller-edge.js';
import { createOverlay } from '../controller/overlay-lifecycle.js';
import { forwardClientError, summarizeError } from '../errors.js';
import { showTipOnce } from '../home/tips.js';
import { tr } from '../i18n/i18n.js';
import { HOME_EDGE_KEYS, buttonStates } from '../state.js';
import { renderCategoryItems, renderCategoryList } from './settings-columns.js';
import { handleCategoriesInput, handleItemsInput } from './settings-columns-input.js';
import { SETTINGS_GROUPS, SETTINGS_MENU } from './settings-menu.js';
import { handleSettingsSearchInput, setSettingsSearchDock, storeSettingsSearchQuery } from './settings-search.js';
import { renderSubviewError } from './settings-subview-kit.js';

// The DOCKED look: the panel fills the content area next to the menu rail, the categories get icons + item counts, the item rows show the
// current value, and the simple settings change right in the list (a factory view's `isOn()` / `toggle()` / `summary()` / `step(d)`,
// settings-toggle.js) — ✕ flips a switch, ◀▶ steps a value; L2/R2 = previous / next category.
// Background: docs/dev/renderer/sidebar.md#settings-and-the-setup-wizard

// The items of the active category (in SETTINGS_MENU order). At the end of the category list there is a virtual "🔍 Search" row (index =
// SETTINGS_GROUPS.length) — not a category.
export const onSearchRow = () => settingsGroupIndex >= SETTINGS_GROUPS.length;
export const groupItems = (gi) => (gi >= SETTINGS_GROUPS.length ? [] : SETTINGS_MENU.filter((m) => m.group === SETTINGS_GROUPS[gi].id));

// Subview registry: id -> { open(), handle(gp) } (a quick switch: `isOn()` / `toggle()` only, no subview — settings-toggle.js). Every
// settings-<id>.js fills it at its bottom (load order: settings.js FIRST). A write-once table.
export const SETTINGS_VIEWS = {};

// The id of the CURRENTLY loaded subview (`#settingsContent`, in the 'content' zone); `null` if no subview is loaded yet (categories/items
// zone).
export let settingsView = null;
/** @param {typeof settingsView} v */
export function setSettingsView(v) { settingsView = v; }
// Which zone has the FOCUS: 'categories' (left / #settingsMenuList, always only the top-level items) | 'items' (right / #settingsContent, the
// focused category's item list) | 'content' (right / #settingsContent, the chosen subview — it replaces the item list).
export let settingsZone = 'categories';
/** @param {typeof settingsZone} v */
export function setSettingsZone(v) { settingsZone = v; }
export let settingsGroupIndex = 0; // which category is active (the left focus OR the source of the right-hand preview)
/** @param {typeof settingsGroupIndex} v */
export function setSettingsGroupIndex(v) { settingsGroupIndex = v; }
export let settingsMenuFocusIndex = 0; // focus within the ACTIVE category's item list (items zone)
/** @param {typeof settingsMenuFocusIndex} v */
export function setSettingsMenuFocusIndex(v) { settingsMenuFocusIndex = v; }
// The edge state of the category list (left column) = `settingsPanel.states` (the factory refreshes it on open); the item list's is separate
// (set on a zone switch).
/** @type {Record<string, boolean>} */
export let settingsItemsButtonStates = {};
/** @param {typeof settingsItemsButtonStates} v */
export function setSettingsItemsButtonStates(v) { settingsItemsButtonStates = v; }

// `kind` -> settingsView name for the shared BT subview (settings-bt.js, renderer/ipc/bt-pushes.js calls it too).
export const viewFor = (kind) => 'bt-' + kind;

// Lifecycle on the shared `createOverlay` (renderer/controller/overlay-lifecycle.js).
export const settingsPanel = createOverlay({
    elementId: 'settingsOverlay',
    // Select opens it (the category list does not watch it), or the sidebar menu's ✕ / ▶: those count as held (the next frame stepped into
    // the item list). The main navigation's buttonStates were not updated while the panel was open: the main branch would misread a still
    // held X/PS (immediate launch / quit), and Share/View (`select`, the panel opener) would stay "stuck".
    enterStates: { cross: true, right: true },
    syncOnClose: () => ({ states: buttonStates, keys: HOME_EDGE_KEYS }),
    onOpen: () => {
        settingsView = null;
        settingsZone = 'categories';
        showTipOnce('settings');
        storeSettingsSearchQuery('');
        setSettingsSearchDock(false);
        // Location memory (only for the current run): the category + the item-list focus stay as at the last close (the module variables are not
        // reset) — the panel opens on the category list, ✕ steps to the last item; it does NOT step back into a subview by itself.
        // `openSettingsView(id)` (e.g. the Log jump) overrides it after opening.
        if (settingsGroupIndex > SETTINGS_GROUPS.length) { settingsGroupIndex = 0; settingsMenuFocusIndex = 0; }
        renderCategoryList();
        renderCategoryItems();
    },
    onClose: () => {
        settingsView = null;
        settingsZone = 'categories';
    },
});

export function openSettings() { settingsPanel.open(); }

export function closeSettings(gp) { settingsPanel.close(gp); }

// ○/PS from a subview (content zone): back to the item list (right column, items zone) — NOT to the category list and it does NOT close the
// panel. Every settings-<id>.js calls this.
export function backToSettingsMenu(gp) {
    settingsZone = 'items';
    settingsView = null;
    // While we were in the subview, the item list's button watching was not updated — the same sync gotcha as above.
    if (gp) syncEdge(settingsItemsButtonStates, gp, ['cancel', 'cross']);
    // The subview overwrote its own title/hint — renderCategoryList() restores the "Settings — <group>" title (not the hint, which is untouched
    // because zone != categories).
    renderCategoryList();
    renderCategoryItems();
}

// A factory view's value changed outside its subview (a quick action, a main push, a lazily loaded switch): redraw the item list if it is on
// screen.
export function refreshSettingsItemsIfShown() {
    if (settingsPanel.isOpen() && settingsView === null && (settingsZone === 'categories' || settingsZone === 'items')) renderCategoryItems();
}

// Opens Settings directly in a subview (e.g. the Log jump after an error toast, renderer/gamepad.js): the left column is on its category,
// the right side on the view — ○/PS steps back the usual way from here (item list → categories → close).
export function openSettingsView(id) {
    const item = SETTINGS_MENU.find((m) => m.id === id);
    if (!item) { openSettings(); return; }
    openSettings();
    settingsGroupIndex = Math.max(0, SETTINGS_GROUPS.findIndex((g) => g.id === item.group));
    settingsMenuFocusIndex = Math.max(0, groupItems(settingsGroupIndex).findIndex((m) => m.id === id));
    renderCategoryList();
    renderCategoryItems();
    enterSettingsItem();
}

// Loads the focused item's subview into the right column (replacing the item list), switches to the 'content' zone. NOT called in
// `openSettings()` (on open the right side shows the item list, not a preloaded subview) — only the X of `handleItemsInput()`
// (`enterSettingsFromItems`) calls it.
export function enterSettingsItem() {
    const item = groupItems(settingsGroupIndex)[settingsMenuFocusIndex];
    const view = item && SETTINGS_VIEWS[item.id];
    if (!view || !view.open) return; // a quick switch (settings-toggle.js) has no subview
    settingsView = item.id;
    runSubviewOpen(item.id, view);
    if (!settingsPanel.isOpen()) return; // e.g. "setup-rerun" closed the panel + opened the wizard
    settingsZone = 'content';
}

// A subview's async `open()` whose query rejected (an invoke that timed out / failed) shows the error state in place and goes to the log —
// without the catch it reached the global `unhandledrejection` handler (the #fatalOverlay). A subview's own `{ ok: false }` answer is still
// its own business (`renderSubviewError(tr('sv.<x>Failed'))`).
export function runSubviewOpen(id, view) {
    const res = view.open();
    if (res && typeof res.then === 'function') {
        res.then(null, (err) => {
            try { forwardClientError(`settings:${id}`, summarizeError(err)); } catch { /* logging is best effort */ }
            if (settingsView === id && settingsPanel.isOpen()) renderSubviewError(tr('sv.diagQueryFailed'));
        });
    }
}

export function handleSettingsInput(gp) {
    if (settingsZone === 'search') {
        handleSettingsSearchInput(gp);
        return;
    }
    if (settingsZone === 'categories') {
        handleCategoriesInput(gp);
        return;
    }
    if (settingsZone === 'items') {
        handleItemsInput(gp);
        return;
    }
    const view = SETTINGS_VIEWS[settingsView];
    if (view) view.handle(gp);
}
