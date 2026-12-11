// The "N rows, OPTIONALLY with a 2-step confirmation" list (render + arming + reset timer) behind the quick power menu and the Settings
// lists whose action needs a confirmation (power, frame generation, save restore, `createListSubview`'s `armed` rows); the CALL SITES keep
// their own wiring. Its arming is `createArm` — also used alone by the hand-drawn lists (Launchers, Wi-Fi forget, Couch-mode programs,
// MangoHud fixes). Background: docs/dev/renderer/overview.md#settings-view-factories

import { feedback } from '../feedback.js';
import { tr } from '../i18n/i18n.js';
import { safeHtml, rawHtml } from '../util.js';
import { stepIndex } from './controller-edge.js';
import { btnGlyph } from './controller-labels.js';

export const ARM_MS = 3000;

/**
 * ONE armed key with its reset timer: the 1st press of a 2-step action `arm(key)`s, the 2nd — while `isArmed(key)` — executes. `onExpire`
 * runs when the timer disarms it (the caller redraws if its view is still open).
 * @param {{ ms?: number, onExpire?: () => void }} [o]
 */
export function createArm({ ms = ARM_MS, onExpire } = {}) {
    /** @type {unknown} */
    let key = null;
    let timer = null;
    function clear() {
        if (timer) { clearTimeout(timer); timer = null; }
        key = null;
    }
    return {
        clear,
        /** @param {unknown} k */
        isArmed: (k) => key !== null && key === k,
        /** @param {unknown} k */
        arm(k) {
            clear();
            key = k;
            timer = setTimeout(() => { timer = null; key = null; if (onExpire) onExpire(); }, ms);
        },
    };
}

// cfg: { rows, isRowArmed?, onImmediate?, onConfirm, rerender, isStillOpen, armMs? }
//   - rows: [{ id, labelKey, icon, armed? }] — `armed: false` = no confirmation (`onImmediate`); may also be `() => rows`; a `label`
//     field overrides `labelKey`, `icon` may be omitted.
//   - onImmediate(row): IMMEDIATE choice of a non-armed row. onConfirm(row): the 2nd ✕ (`feedback('launch')` already played).
//   - rerender(): the caller's own render*, after every state change. isStillOpen(): the reset timer only calls `rerender()` then.
/**
 * @param {Object} cfg
 * @param {Array<Object>|(() => Array<Object>)} cfg.rows
 * @param {(row: any) => boolean} [cfg.isRowArmed]
 * @param {(row: any) => void} [cfg.onImmediate]
 * @param {(row: any) => void} cfg.onConfirm
 * @param {() => void} cfg.rerender
 * @param {() => boolean} cfg.isStillOpen
 * @param {number} [cfg.armMs]
 */
export function createArmedActionList({
    rows, isRowArmed, onImmediate, onConfirm, rerender, isStillOpen, armMs = ARM_MS,
}) {
    const rowArmed = isRowArmed || ((row) => row.armed !== false);
    const getRows = typeof rows === 'function' ? rows : () => rows;
    let focusIndex = 0;
    const arm = createArm({ ms: armMs, onExpire: () => { if (isStillOpen()) rerender(); } });
    const clearArm = arm.clear;

    function rowsHtml() {
        return getRows().map((row, i) => {
            const armed = rowArmed(row) && arm.isArmed(i);
            const text = row.label != null ? row.label : tr(row.labelKey);
            const label = armed
                ? tr('sv.powerConfirm', { confirm: btnGlyph('confirm') })
                : (row.icon ? `${row.icon}  ${text}` : text);
            const cls = ['settings-item'];
            if (i === focusIndex) cls.push('focused');
            if (armed) cls.push('armed');
            const section = row.sectionKey ? safeHtml`<div class="settings-subhead">${tr(row.sectionKey)}</div>` : '';
            return safeHtml`${rawHtml(section)}<div class="${cls.join(' ')}"><span class="bt-name">${label}</span></div>`;
        }).join('');
    }

    function reset() { focusIndex = 0; clearArm(); }

    function moveFocus(d, repeated) {
        focusIndex = stepIndex(focusIndex, d, getRows().length, repeated);
        clearArm();
        feedback('nav', { repeated });
        rerender();
    }

    function select() {
        const row = getRows()[focusIndex];
        if (!row) return;
        if (!rowArmed(row)) { if (onImmediate) onImmediate(row); return; }
        if (arm.isArmed(focusIndex)) {
            clearArm();
            feedback('launch');
            onConfirm(row);
            return;
        }
        arm.arm(focusIndex);
        feedback('nav');
        rerender();
    }

    return {
        rowsHtml, reset, moveFocus, select, clearArm,
    };
}
