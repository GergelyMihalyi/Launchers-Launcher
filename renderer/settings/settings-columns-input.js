// The gamepad input of the Settings panel's two columns: the category list (left) and the item list (right) — ▲▼ / L2-R2 / ✕ / ◀▶ / ○.
// The frame, its state and the subview switching: settings.js; the columns' drawing: settings-columns.js. Background:
// docs/dev/renderer/settings.md#panel-structure

import { BTN, edge, edgeRepeat, navList, stepIndex, syncEdge } from '../controller/controller-edge.js';
import { feedback } from '../feedback.js';
import {
    closeSettings, enterSettingsItem, groupItems, onSearchRow, setSettingsGroupIndex, setSettingsItemsButtonStates, setSettingsMenuFocusIndex,
    setSettingsZone, settingsGroupIndex, settingsItemsButtonStates, settingsMenuFocusIndex, settingsPanel, settingsView, settingsZone,
} from './settings.js';
import { renderCategoryItems, renderCategoryList, settingsQuick } from './settings-columns.js';
import { SETTINGS_GROUPS } from './settings-menu.js';
import { openSettingsSearch } from './settings-search.js';

// Item list (items zone) ○/PS: the FOCUS goes back to the left column (category list). Does NOT close the panel.
function backToCategories(gp) {
    setSettingsZone('categories');
    // While we were in the item list, the category list's button watching was not updated — sync the still held back button/X, otherwise the
    // next frame would see a new press (Circle/PS -> would close the panel immediately).
    if (gp) syncEdge(settingsPanel.states, gp, ['cancel', 'cross']);
    renderCategoryList();
    renderCategoryItems();
}

// L2/R2 (category list + item list): the previous / next category, wrapping; the item focus starts at the top.
function categorySwitchInput(gp) {
    const step = (d) => {
        setSettingsGroupIndex((((settingsGroupIndex + d) % SETTINGS_GROUPS.length) + SETTINGS_GROUPS.length) % SETTINGS_GROUPS.length);
        setSettingsMenuFocusIndex(0);
        feedback('nav');
        renderCategoryList();
        renderCategoryItems();
    };
    edge(settingsPanel.states, 'l2', gp.buttons[BTN.l2]?.pressed, () => step(-1));
    edge(settingsPanel.states, 'r2', gp.buttons[BTN.r2]?.pressed, () => step(1));
}

// Category list (left column): ▲▼ = switch category — the right side shows the new category's item list LIVE, even without entering it. X =
// enter the item list (focus to the right). ○/PS = close the whole panel.
export function handleCategoriesInput(gp) {
    categorySwitchInput(gp);
    // ▶ = into the item list, like ✕ (the two columns sit side by side).
    edge(settingsPanel.states, 'right', gp.buttons[BTN.right]?.pressed, () => {
        if (onSearchRow()) { openSettingsSearch(); return; }
        setSettingsZone('items');
        // `heldRight`: the entering ▶ stays inert until released (held on, it went on to step the remembered row's value)
        setSettingsItemsButtonStates({ right: true, heldRight: true });
        feedback('nav');
        renderCategoryList();
        renderCategoryItems();
    });
    if (settingsZone !== 'categories') return;
    navList(gp, settingsPanel.states, {
        count: SETTINGS_GROUPS.length + 1,
        move: (d, repeated) => {
            const n = SETTINGS_GROUPS.length + 1;
            setSettingsGroupIndex(stepIndex(settingsGroupIndex, d, n, repeated));
            setSettingsMenuFocusIndex(0);
            renderCategoryList();
            renderCategoryItems();
        },
        onSelect: () => {
            if (onSearchRow()) { openSettingsSearch(); return; }
            setSettingsZone('items');
            // The X we entered with is still held at the moment of the zone switch — the items list's edge watching is set to that physical state,
            // otherwise the next frame would see a fresh press and jump straight into the subview too.
            setSettingsItemsButtonStates({ cross: true });
            renderCategoryList();
            renderCategoryItems();
        },
        onBack: () => closeSettings(gp),
    });
}

// Item list (right column, items zone): ▲▼ = item focus, X = load the subview (content zone) — or flip a yes/no row's switch in place —,
// ○/PS = back to the category list (left focus).
export function handleItemsInput(gp) {
    const items = groupItems(settingsGroupIndex);
    const groupBefore = settingsGroupIndex;
    categorySwitchInput(gp);
    if (settingsGroupIndex !== groupBefore) return; // L2/R2 switched — `items` is the old category's
    itemsQuickInput(gp, items);
    if (settingsZone !== 'items' || settingsView !== null) return;
    navList(gp, settingsItemsButtonStates, {
        count: items.length,
        move: (d, repeated) => {
            setSettingsMenuFocusIndex(stepIndex(settingsMenuFocusIndex, d, items.length, repeated));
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
    if (settingsItemsButtonStates.heldRight && !gp.buttons[BTN.right]?.pressed) settingsItemsButtonStates.heldRight = false;
    side('left', -1);
    if (!settingsItemsButtonStates.heldRight) side('right', 1);
}
