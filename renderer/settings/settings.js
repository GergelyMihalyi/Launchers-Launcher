// Skeleton of the Settings panel: category list <-> item list <-> subview switching, the main input dispatcher (the shared subview helpers:
// settings-subview-kit.js). The subviews live in separate renderer/settings/settings-*.js files. Layout: the left column
// (#settingsMenuList) only shows the categories; the right one (#settingsContent) the focused category's item list ("items" zone), then,
// once an item is chosen, the subview ("content" zone) — the right side follows the left focus LIVE. A NEW SUBVIEW = 2 places: a
// `SETTINGS_MENU` row (settings-menu.js, with `group:` pointing to an existing SETTINGS_GROUPS category) + a `settings-<id>.js` that
// registers `SETTINGS_VIEWS['<id>'] = { open, handle }` at its bottom (`test/contracts/settings-views.test.js` guards the pairing at source
// level, and that every `group` is an existing category). 8 categories, none with more than 7-8 items; the order follows the expected
// frequency. Background: docs/dev/renderer/settings.md#panel-structure

import { BTN, edge, edgeRepeat, navList, stepIndex, syncEdge } from '../controller/controller-edge.js';
import { forwardClientError, summarizeError } from '../errors.js';
import { feedback } from '../feedback.js';
import { showTipOnce } from '../home/tips.js';
import { tr } from '../i18n/i18n.js';
import { HOME_EDGE_KEYS, buttonStates } from '../state.js';
import { $, createOverlay, emptyState, rawHtml, safeHtml } from '../util.js';
import { SETTINGS_GROUPS, SETTINGS_GROUP_ICONS, SETTINGS_MENU } from './settings-menu.js';
import { handleSettingsSearchInput, openSettingsSearch, setSettingsSearchDock, storeSettingsSearchQuery } from './settings-search.js';
import { renderSubviewError, scrollSettingsFocusIntoView, settingsHintRow, settingsSwitchRow } from './settings-subview-kit.js';

// The DOCKED look: the panel fills the content area next to the menu rail, the categories get icons + item counts, the item rows show the
// current value, and the simple settings change right in the list (a factory view's `isOn()` / `toggle()` / `summary()` / `step(d)`,
// settings-toggle.js) — ✕ flips a switch, ◀▶ steps a value; L2/R2 = previous / next category.
// Background: docs/dev/renderer/sidebar.md#settings-and-the-setup-wizard

// The items of the active category (in SETTINGS_MENU order). At the end of the category list there is a virtual "🔍 Search" row (index =
// SETTINGS_GROUPS.length) — not a category.
const onSearchRow = () => settingsGroupIndex >= SETTINGS_GROUPS.length;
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
let settingsItemsButtonStates = {};
/** @param {typeof settingsItemsButtonStates} v */
export function setSettingsItemsButtonStates(v) { settingsItemsButtonStates = v; }

// `kind` -> settingsView name for the shared BT subview (settings-bt.js, ipc.js calls it too).
export const viewFor = (kind) => 'bt-' + kind;

// Lifecycle on the shared `createOverlay` (renderer/util.js).
export const settingsPanel = createOverlay({
    elementId: 'settingsOverlay',
    // Select opens it (the category list does not watch it) → empty entry state. The main navigation's buttonStates were not updated while the
    // panel was open: the main branch would misread a still held X/PS (immediate launch / quit), and Share/View (`select`, the panel opener)
    // would stay "stuck".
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

// Item list (items zone) ○/PS: the FOCUS goes back to the left column (category list). Does NOT close the panel.
function backToCategories(gp) {
    settingsZone = 'categories';
    // While we were in the item list, the category list's button watching was not updated — sync the still held back button/X, otherwise the
    // next frame would see a new press (Circle/PS -> would close the panel immediately).
    if (gp) syncEdge(settingsPanel.states, gp, ['cancel', 'cross']);
    renderCategoryList();
    renderCategoryItems();
}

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

// Menu/subview labels go through `tr()` — `group.<id>` / `menu.<id>` (the tables carry no text of their own).
export function groupLabel(g) { return tr('group.' + g.id); }
export function menuLabel(item) { return tr('menu.' + item.id); }

// Left column: ALWAYS only the top-level items (categories), stacked — never their items. `.active` = this category is being previewed on the
// right (stays marked in the items/content zone too, so you see which category you are in); `.focused` only goes with the 'categories' zone
// (the focus-frame CSS on `.focused` excludes `.active`).
export function renderCategoryList() {
    $('settingsPanelTitle').textContent = tr('settings.title') + (onSearchRow() ? '' : ' — ' + groupLabel(SETTINGS_GROUPS[settingsGroupIndex]));
    renderCategoryRows(onSearchRow());
}

// Right column: the focused category's item list — a live preview in the 'categories' zone (without focus marking), the actual navigable
// list in the 'items' zone. In the 'content' zone it is replaced by the loaded subview (enterSettingsItem() -> view.open()).
export function renderCategoryItems() {
    if (onSearchRow()) {
        $('settingsContent').innerHTML = emptyState(tr('settings.searchTitle'), tr('settings.searchHint'));
        return;
    }
    const items = groupItems(settingsGroupIndex);
    if (settingsMenuFocusIndex >= items.length) settingsMenuFocusIndex = Math.max(0, items.length - 1);
    renderItemRows(items);
}

// The quick actions of a row's subview (factory views only, settings-toggle.js): `on` = a yes/no setting's switch state (`undefined` = the row
// is not a switch, `null` = a switch whose value is still loading — the list redraws when it arrives), `toggle()` = ✕ flips it right in the
// item list (a yes/no setting needs no subview); `value` = `summary()`, the current value as text, `step(d)` = ◀▶ changes it. True = something changed.
export function settingsQuick(item) {
    const view = item && SETTINGS_VIEWS[item.id];
    const on = view && view.isOn ? view.isOn() : undefined;
    const isSwitch = on !== undefined && !!view.toggle;
    return {
        on: isSwitch ? on : undefined,
        // The row's label as a switch (a multi-toggle group down to one row names that row); null = the menu label.
        label: isSwitch && view.quickLabel ? view.quickLabel() : null,
        value: view && view.summary ? view.summary() : null,
        step: view && view.step ? (d) => view.step(d) : null,
        toggle: isSwitch ? () => view.toggle() : null,
    };
}

function renderCategoryRows(searchActive) {
    const row = (icon, label, count, active, focused) => safeHtml`<div class="settings-item settings-cat${active ? ' active' : ''}${focused ? ' focused' : ''}" aria-label="${label}">${rawHtml(icon)}<span class="settings-cat-label">${label}</span>${count === null ? '' : rawHtml(safeHtml`<span class="settings-cat-count">${count}</span>`)}</div>`;
    const rows = SETTINGS_GROUPS.map((g, i) => {
        const active = i === settingsGroupIndex;
        return row(SETTINGS_GROUP_ICONS[g.id] || '', groupLabel(g), groupItems(i).length, active, settingsZone === 'categories' && active);
    }).join('') + row(SETTINGS_GROUP_ICONS.search, tr('settings.search'), null, searchActive, settingsZone === 'categories' && searchActive);
    $('settingsMenuList').innerHTML = rows;
    if (settingsZone === 'categories') $('settingsPanelHint').innerHTML = settingsHintRow([['confirm', 'hint.enter'], ['back', 'hint.close']]);
    scrollSettingsFocusIntoView('settingsMenuList');
}

function renderItemRows(items) {
    const rows = items.map((item, i) => {
        const focused = settingsZone === 'items' && i === settingsMenuFocusIndex;
        const quick = settingsQuick(item);
        const label = menuLabel(item);
        // The affordance: a switch (✕ flips it) / ◀▶ = a steppable value / ▸ = a subview.
        if (quick.toggle) return settingsSwitchRow(quick.label || label, quick.on, focused ? tr('menu.' + item.id + '.desc') : null);
        const value = quick.value === null ? '' : rawHtml(safeHtml`<span class="settings-row-value">${quick.value}</span>`);
        const mark = quick.step ? '◀ ▶' : '▸';
        const main = rawHtml(safeHtml`<span class="settings-row-main"><span class="settings-row-label">${label}</span>${value}<span class="settings-row-mark">${mark}</span></span>`);
        if (!focused) return safeHtml`<div class="settings-item settings-row">${main}</div>`;
        const desc = tr('menu.' + item.id + '.desc');
        return safeHtml`<div class="settings-item settings-row focused" aria-description="${desc}">${main}<span class="settings-item-desc">${desc}</span></div>`;
    }).join('');
    $('settingsContent').innerHTML = rows;
    if (settingsZone === 'items') {
        const quick = settingsQuick(items[settingsMenuFocusIndex]);
        $('settingsPanelHint').innerHTML = settingsHintRow([
            ...(quick.step ? [[null, 'settings.hintChange', '◀▶']] : []),
            ['confirm', quick.toggle ? 'settings.hintToggle' : 'hint.enter'],
            ['back', 'hint.back'],
        ]);
    }
    scrollSettingsFocusIntoView('settingsContent');
}

// A factory view's value changed outside its subview (a quick action, a main push, a lazily loaded switch): redraw the item list if it is on
// screen.
export function refreshSettingsItemsIfShown() {
    if (settingsPanel.isOpen() && settingsView === null && (settingsZone === 'categories' || settingsZone === 'items')) renderCategoryItems();
}

// L2/R2 (category list + item list): the previous / next category, wrapping; the item focus starts at the top.
function categorySwitchInput(gp) {
    const step = (d) => {
        settingsGroupIndex = (((settingsGroupIndex + d) % SETTINGS_GROUPS.length) + SETTINGS_GROUPS.length) % SETTINGS_GROUPS.length;
        settingsMenuFocusIndex = 0;
        feedback('nav');
        renderCategoryList();
        renderCategoryItems();
    };
    edge(settingsPanel.states, 'l2', gp.buttons[BTN.l2]?.pressed, () => step(-1));
    edge(settingsPanel.states, 'r2', gp.buttons[BTN.r2]?.pressed, () => step(1));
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

// Category list (left column): ▲▼ = switch category — the right side shows the new category's item list LIVE, even without entering it. X =
// enter the item list (focus to the right). ○/PS = close the whole panel.
function handleCategoriesInput(gp) {
    categorySwitchInput(gp);
    // ▶ = into the item list, like ✕ (the two columns sit side by side).
    edge(settingsPanel.states, 'right', gp.buttons[BTN.right]?.pressed, () => {
        if (onSearchRow()) { openSettingsSearch(); return; }
        settingsZone = 'items';
        settingsItemsButtonStates = { right: true };
        feedback('nav');
        renderCategoryList();
        renderCategoryItems();
    });
    if (settingsZone !== 'categories') return;
    navList(gp, settingsPanel.states, {
        count: SETTINGS_GROUPS.length + 1,
        move: (d, repeated) => {
            const n = SETTINGS_GROUPS.length + 1;
            settingsGroupIndex = stepIndex(settingsGroupIndex, d, n, repeated);
            settingsMenuFocusIndex = 0;
            renderCategoryList();
            renderCategoryItems();
        },
        onSelect: () => {
            if (onSearchRow()) { openSettingsSearch(); return; }
            settingsZone = 'items';
            // The X we entered with is still held at the moment of the zone switch — the items list's edge watching is set to that physical state,
            // otherwise the next frame would see a fresh press and jump straight into the subview too.
            settingsItemsButtonStates = { cross: true };
            renderCategoryList();
            renderCategoryItems();
        },
        onBack: () => closeSettings(gp),
    });
}

// Item list (right column, items zone): ▲▼ = item focus, X = load the subview (content zone) — or flip a yes/no row's switch in place —,
// ○/PS = back to the category list (left focus).
function handleItemsInput(gp) {
    const items = groupItems(settingsGroupIndex);
    const groupBefore = settingsGroupIndex;
    categorySwitchInput(gp);
    if (settingsGroupIndex !== groupBefore) return; // L2/R2 switched — `items` is the old category's
    itemsQuickInput(gp, items);
    if (settingsZone !== 'items' || settingsView !== null) return;
    navList(gp, settingsItemsButtonStates, {
        count: items.length,
        move: (d, repeated) => {
            settingsMenuFocusIndex = stepIndex(settingsMenuFocusIndex, d, items.length, repeated);
            renderCategoryItems();
        },
        onSelect: () => {
            // A yes/no setting flips right in the list; anything else opens its subview.
            const quick = settingsQuick(items[settingsMenuFocusIndex]);
            if (quick.toggle) {
                if (quick.toggle()) renderCategoryItems();
                return;
            }
            enterSettingsItem();
        },
        onBack: () => backToCategories(gp),
    });
}

// Item list ◀▶: a steppable value changes (held = repeat, clamped at the ends); on any other row ◀ = back to the categories, ▶ = its
// subview (a switch: ▶ flips it, like ✕).
function itemsQuickInput(gp, items) {
    const item = items[settingsMenuFocusIndex];
    const quick = settingsQuick(item);
    const side = (key, d) => edgeRepeat(settingsItemsButtonStates, key, gp.buttons[d < 0 ? BTN.left : BTN.right]?.pressed, (repeated) => {
        if (quick.step) {
            if (quick.step(d)) { feedback('nav', { repeated }); renderCategoryItems(); }
            return;
        }
        if (repeated) return;
        if (d < 0) { backToCategories(gp); feedback('back'); return; }
        if (quick.toggle) { if (quick.toggle()) { feedback('nav'); renderCategoryItems(); } return; }
        feedback('nav');
        enterSettingsItem();
    });
    side('left', -1);
    side('right', 1);
}
