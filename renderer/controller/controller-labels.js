// Button labels matching the active controller type + the shared helper of the hint builders. Which pad's type drives the labels: (1)
// `mainController.type` if set; (2) the type of the last pad showing activity (gamepad.js `noteActivePadType`); (3) 'playstation'. The
// SYMBOL is type-dependent (`controllerSymbols`, controller-id.js); the WORD belongs to the caller (hint context) or `tr()`. Exported
// (test/controller/controller-labels.test.js). Background: docs/dev/renderer/input.md#button-labels-per-controller-type

import { controllerSymbols } from '../../shared/controller-id.js';
import { tr } from '../i18n/i18n.js';
import { safeHtml, rawHtml } from '../util.js';

let lclMainControllerType = null;   // the type of the configured main controller (written by ipc/pref-pushes.js / main.js)
let lclLastActivePadType = null;    // the type of the last active pad (written by gamepad.js)
let lclResolvedControllerType = 'playstation'; // the type LAST RENDERED (for the notify's edge detection)
let lclTypeChangeHandler = null; // wired to the actual UI redraw by the renderer/main.js init

// Wiring of the UI redraw (renderer/main.js): runs on a controller type change.
export function setControllerTypeChangeHandler(fn) {
    lclTypeChangeHandler = typeof fn === 'function' ? fn : null;
}

export function activeControllerType() {
    return lclMainControllerType || lclLastActivePadType || 'playstation';
}

// The { confirm, back, menu, alt, home } symbol set of the current type.
function controllerHintSymbols() {
    return controllerSymbols(activeControllerType());
}

// The .btn-icon CSS class stays STABLE (btn-x / btn-ps / btn-triangle / btn-square / btn-view / btn-start) — only the glyph changes, so
// styles/*.css is untouched. `view` = Settings (buttons[8]), `start` = quick system menu (buttons[9],
// renderer/home/quick-power.js).
const BTN_ICON_ACTION_CLASS = {
    confirm: 'btn-x', back: 'btn-ps', menu: 'btn-triangle', alt: 'btn-square', home: 'btn-ps',
    view: 'btn-view', start: 'btn-start',
};

// The `<span class="btn-icon …">SYM</span>` markup — every .settings-panel-hint / #setupPanelHint / #gamesPanelHint row calls this instead
// of a hard-coded `<span …>✕</span>`.
export function btnIcon(action) {
    const sym = controllerHintSymbols()[action] || '?';
    return safeHtml`<span class="btn-icon ${BTN_ICON_ACTION_CLASS[action] || ''}">${sym}</span>`;
}

// The raw glyph only (for plain-text hint places: settings-empty "○ BACK").
export function btnGlyph(action) {
    return controllerHintSymbols()[action] || '?';
}

// Only triggers a redraw if the ACTUAL active type changed (pad switch / setting the main controller) — per-frame pad activity does not
// trigger rendering.
function maybeNotifyControllerType() {
    const now = activeControllerType();
    if (now === lclResolvedControllerType) return;
    lclResolvedControllerType = now;
    if (lclTypeChangeHandler) lclTypeChangeHandler();
}

export function setMainControllerType(type) {
    lclMainControllerType = type || null;
    maybeNotifyControllerType();
}

export function noteActivePadType(type) {
    if (!type || type === lclLastActivePadType) return;
    lclLastActivePadType = type;
    maybeNotifyControllerType();
}

// A hint row of button chips — `rows`: `[action | null, tr key, text?]`: a pad glyph (`btnIcon(action)`) or a text chip (`text`, e.g.
// '▲▼' / 'L2/R2'), then the translated label; each chip is `<span class="<cls>">`, the text chip `<span class="<cls>-text">` (the sidebar's
// `sb-hint`, the docked Settings' `settings-hint`). Every hint row of the sidebar layout goes through this.
/** @param {Array<Array<any>>} rows `[action | null, tr key, text?]` @param {string} cls */
export function hintChipsHtml(rows, cls) {
    return rows.map(([action, key, text]) => {
        const icon = action ? btnIcon(action) : safeHtml`<span class="${cls}-text">${text || ''}</span>`;
        return safeHtml`<span class="${cls}">${rawHtml(icon)}${tr(key)}</span>`;
    }).join('');
}
