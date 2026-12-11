// Button layout help: the buttons of the home screen, the PS combos and the Games panel in ONE table — both the setup wizard's "Button
// layout" step AND the Settings → Controllers → "Button layout" subview draw from it. The glyphs follow the ACTIVE controller type through
// `btnIcon()`. The table describes the actual mapping of gamepad.js / games-panel.js — **if a button's role changes there, adjust it HERE
// too**. Background: docs/dev/renderer/input.md#controls-help

import { circleHoldMs } from '../gamepad.js';
import { tr } from '../i18n/i18n.js';
import { safeHtml, rawHtml } from '../util.js';
import { btnIcon } from './controller-labels.js';

// `keys`: the action names of `btnIcon()` (several = a combo, joined with "+"); `label`: a text button (L1/R1).
export const CONTROLS_HELP = [
    {
        titleKey: 'help.home',
        rows: [
            { keys: ['confirm'], textKey: 'help.launch' },
            { keys: ['alt'], textKey: 'help.cardMenu' },
            { keys: ['menu'], textKey: 'help.gamesPanel' },
            // The hold time is the "TV-mode exit time" setting (renderer/gamepad.js `circleHoldMs`).
            { keys: ['back'], textKey: 'help.backTvExit', params: () => ({ s: typeof circleHoldMs === 'number' ? circleHoldMs / 1000 : 5 }) },
            { keys: ['view'], textKey: 'help.settings' },
            { keys: ['start'], textKey: 'help.powerMenu' },
            { label: 'L2 / R2', textKey: 'help.sections' },
            { label: 'L1 / R1', textKey: 'help.volume' },
        ],
    },
    {
        titleKey: 'help.combos',
        rows: [
            { keys: ['home', 'back'], textKey: 'help.quit' },
            { keys: ['home', 'menu'], textKey: 'help.disconnect' },
            { keys: ['home', 'alt'], textKey: 'help.identify' },
            // Detected main-side (lib/evdev/evdev-pads.js) — works while the launcher is hidden; gated by the `forceCloseCombo` pref.
            { keys: ['home', 'view'], textKey: 'help.forceClose' },
        ],
    },
    {
        titleKey: 'help.games',
        rows: [
            { keys: ['confirm'], textKey: 'help.gamesLaunch' },
            { keys: ['alt'], textKey: 'help.gamesDetails' },
            { keys: ['menu'], textKey: 'help.gamesFilter' },
            { label: 'L2 / R2', textKey: 'help.gamesCycle' },
            { keys: ['view'], textKey: 'help.gamesSearch' },
            { label: 'R3', textKey: 'help.gamesSort' },
            { keys: ['start'], textKey: 'help.gamesRefresh' },
        ],
    },
];

// The button part of a row: icon(s) as a combo with "+", or the text label.
export function controlsHelpKeysHtml(row) {
    if (row.label) return safeHtml`<span class="controls-help-label">${row.label}</span>`;
    return row.keys.map((k) => btnIcon(k)).join('<span class="controls-help-plus">+</span>');
}

// The wizard's compact grid: one column per section, without focus (nothing to choose).
export function controlsHelpGridHtml() {
    return safeHtml`<div class="controls-help">${rawHtml(CONTROLS_HELP.map((sec) => safeHtml`
        <div class="controls-help-section">
            <div class="settings-subhead">${tr(sec.titleKey)}</div>
            ${rawHtml(sec.rows.map((r) => safeHtml`
                <div class="controls-help-row">
                    <span class="controls-help-keys">${rawHtml(controlsHelpKeysHtml(r))}</span>
                    <span class="controls-help-text">${tr(r.textKey, r.params ? r.params() : undefined)}</span>
                </div>`).join(''))}
        </div>`).join(''))}</div>`;
}
