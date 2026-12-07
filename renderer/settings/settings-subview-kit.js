// The shared building blocks of a Settings subview (renderer/settings/settings-*.js): the frame (title + hint), the hint chips, scrolling
// the focus into view, the query-error view, the sectioned read-only list and the yes/no switch row. Pure HTML / DOM helpers, no panel
// state — the panel itself is settings.js. Background: docs/dev/renderer/settings.md

import { btnGlyph, btnIcon, hintChipsHtml } from '../controller/controller-labels.js';
import { tr } from '../i18n/i18n.js';
import { $, emptyState, esc, rawHtml, safeHtml, skeletonList } from '../util.js';
import { settingsSwitch } from './settings-toggle.js';

// Every subview's `renderXxx()` calls this at the end: scrolls the focused row into view in the scrollable list, so the bottom items of a
// long list are reachable too. `containerId` is `settingsContent` (default) for the subview / item list, `settingsMenuList` for the category
// list.
export function scrollSettingsFocusIntoView(containerId) {
    requestAnimationFrame(() => {
        const el = document.querySelector('#' + (containerId || 'settingsContent') + ' .settings-item.focused');
        if (el) el.scrollIntoView({ block: 'nearest' });
    });
}

// A subview query failed (the main handler returned {ok:false}, e.g. pactl / kscreen-doctor / bluetoothctl timed out). An explicit message
// instead of a silent empty list - the "○ BACK" is in the panel hint anyway.
export function renderSubviewError(msg) {
    $('settingsContent').innerHTML = emptyState(msg, `${btnGlyph('back')} ${tr('hint.back').toUpperCase()}`);
}

// Shared render core of a "sectioned, flat-focus-indexed, read-only list" (settings-stats.js / settings-diagnostics.js). The caller supplies
// its own `renderItem(item)` callback (this function adds the `<div class="settings-item…">` frame). `sections`: [{ title, items, ok?,
// emptyText?, note? }] — `ok === false` → `sv.diagQueryFailed` instead of the items; `note` goes BEFORE the items; empty `items` → `emptyText`.
export function flatSectionItemCount(sections) {
    return sections.reduce((n, s) => n + (s.ok === false ? 0 : s.items.length), 0);
}

export function renderFlatSections(sections, focusIndex, renderItem) {
    let html = '';
    let flatIndex = 0;
    for (const section of sections) {
        html += `<div class="settings-subhead">${esc(section.title)}</div>`;
        if (section.ok === false) { html += emptyState(tr('sv.diagQueryFailed')); continue; }
        if (section.note) html += emptyState(section.note);
        if (!section.items.length) {
            if (section.emptyText) html += emptyState(section.emptyText);
            continue;
        }
        for (const item of section.items) {
            const focused = flatIndex === focusIndex ? ' focused' : '';
            html += `<div class="settings-item${focused}">${renderItem(item)}</div>`;
            flatIndex++;
        }
    }
    return html;
}

// The shared skeleton of opening a subview: header + (optionally) the `subviewHint(hint)` help line + (optionally) the loading indicator.
// `title` is READY text (`tr(...)`), `hint` is the tr key of the confirming verb. A hint differing from the list is written by the subview
// itself (`settingsPanelHint`).
/** @param {{ title: string, hint?: string|null, skeleton?: boolean }} frame */
export function setSubviewFrame({ title, hint, skeleton }) {
    $('settingsPanelTitle').textContent = title;
    if (hint !== undefined) $('settingsPanelHint').innerHTML = subviewHint(hint);
    if (skeleton) $('settingsContent').innerHTML = skeletonList();
}

// Shared subview panel hint: `▲▼ nav` + a confirming verb (tr key) + `back`. Most subviews show these three; hints differing from the list
// are built inline by their own `openXxxView()`.
/** @param {string|null} confirmKey null = no confirming verb (a read-only list: ▲▼ + back) */
export function subviewHint(confirmKey) {
    const confirm = confirmKey ? `<span>${btnIcon('confirm')} ${esc(tr(confirmKey))}</span>` : '';
    return `
        <span>▲▼ ${esc(tr('hint.nav'))}</span>
        ${confirm}
        <span>${btnIcon('back')} ${esc(tr('hint.back'))}</span>
    `;
}

// A yes/no item row: label + the on/off switch at the end; `desc` = the focused row's one-line explanation (null = not focused).
/** @param {string} label @param {boolean|null} on @param {string|null} desc */
export function settingsSwitchRow(label, on, desc) {
    const main = rawHtml(safeHtml`<span class="settings-row-main"><span class="settings-row-label">${label}</span>${rawHtml(settingsSwitch(on))}</span>`);
    if (desc === null) return safeHtml`<div class="settings-item settings-row">${main}</div>`;
    return safeHtml`<div class="settings-item settings-row focused" aria-description="${desc}">${main}<span class="settings-item-desc">${desc}</span></div>`;
}

// The hint row (controller-labels.js `hintChipsHtml`): ▲▼ first, L2/R2 last — the category / item list only (`categorySwitchInput`).
/** @param {Array<Array<any>>} rows */
export function settingsHintRow(rows) {
    return hintChipsHtml([[null, 'hint.nav', '▲▼'], ...rows, [null, 'settings.hintCategory', 'L2/R2']], 'settings-hint');
}

// The same chips for a SUBVIEW (the 'content' zone): no L2/R2 — there the input goes to the view's own `handle`, the category does not switch.
/** @param {Array<Array<any>>} rows */
export function subviewHintRow(rows) {
    return hintChipsHtml([[null, 'hint.nav', '▲▼'], ...rows], 'settings-hint');
}
