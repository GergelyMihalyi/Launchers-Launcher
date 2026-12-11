// The Settings panel's two columns: the category list (left, #settingsMenuList) and the focused category's item list (right,
// #settingsContent) — each row with its quick value / switch (`settingsQuick`). The state they draw and the input: settings.js.
// Background: docs/dev/renderer/settings.md#panel-structure

import { tr } from '../i18n/i18n.js';
import { $, emptyState, rawHtml, safeHtml } from '../util.js';
import { SETTINGS_GROUPS, SETTINGS_GROUP_ICONS } from './settings-menu.js';
import { scrollSettingsFocusIntoView, settingsHintRow, settingsSwitchRow } from './settings-subview-kit.js';
import { SETTINGS_VIEWS, groupItems, onSearchRow, setSettingsMenuFocusIndex, settingsGroupIndex, settingsMenuFocusIndex, settingsZone } from './settings.js';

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
    if (settingsMenuFocusIndex >= items.length) setSettingsMenuFocusIndex(Math.max(0, items.length - 1));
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
    const row = (icon, label, count, active, focused) => {
        const countHtml = count === null ? '' : safeHtml`<span class="settings-cat-count">${count}</span>`;
        return safeHtml`<div class="settings-item settings-cat${active ? ' active' : ''}${focused ? ' focused' : ''}" aria-label="${label}">`
            + safeHtml`${rawHtml(icon)}<span class="settings-cat-label">${label}</span>${rawHtml(countHtml)}</div>`;
    };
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
