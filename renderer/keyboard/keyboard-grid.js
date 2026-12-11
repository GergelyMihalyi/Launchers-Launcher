// The on-screen keyboard's key grid, pure: the selectable layouts (`KB_LAYOUTS`), the full / compact rows built around them
// (`buildKbRows`), the focus step on the grid (`nextKeyFocus`) and the grid's HTML — also drawn small and inert for the layout pickers
// (`keyboardPreviewHtml`). The overlay, its state and input: renderer/keyboard/keyboard.js. Background:
// docs/dev/renderer/input.md#on-screen-keyboard

import { tr } from '../i18n/i18n.js';
import { safeHtml, rawHtml } from '../util.js';

// Grid model: an array of cells per row. `t` = type, `v` = character, `w` = flex ratio (styling only, every cell is 1 step for navigation).

/** @typedef {{ t: string, v?: string, w?: number }} KbKey — one key (t = type, v = character, w = flex width) */
/** @typedef {KbKey[] & { indent?: number, letters?: boolean }} KbRow — a row; `letters` = a letter row (on a typewriter layout its
 * char keys are one fixed key width), `indent` = its shift in key widths */

// The letter rows of the selectable layouts (lib/prefs.js `KEYBOARD_LAYOUTS`): alphabetical (the default) or a typewriter order — those
// are drawn like a real keyboard (`indents`: the rows shifted by key widths, every letter key the same width — `keyboard-grid-stagger`).
export const KB_LAYOUTS = {
    abc: { letters: ['abcdefghij', 'klmnopqrst', 'uvwxyz'] },
    qwerty: { letters: ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'], indents: [0, 0.5, 1.5] },
    qwertz: { letters: ['qwertzuiop', 'asdfghjkl', 'yxcvbnm'], indents: [0, 0.5, 1.5] },
};

/** @param {string} chars @returns {KbRow} */
const kbCharRow = (chars) => chars.split('').map((v) => ({ t: 'char', v }));

/**
 * The key grid of a layout. Full: digits, the letters, two punctuation rows (the quotes are for the values of the launch options), Shift /
 * space / ⌫, DONE / CANCEL. Compact (the Games panel's search): no Shift and punctuation — space and ⌫ go into the last letter row, so 5
 * rows instead of 8 (the docked keyboard covers ~40% less of the list). Pure.
 * @param {string} layoutId @param {boolean} [compact] @returns {KbRow[]}
 */
export function buildKbRows(layoutId, compact = false) {
    const layout = KB_LAYOUTS[layoutId] || KB_LAYOUTS.abc;
    const letters = layout.letters.map((chars, i) => Object.assign(kbCharRow(chars), { letters: true, indent: (layout.indents || [])[i] || 0 }));
    const done = [{ t: 'ok', w: 5 }, { t: 'cancel', w: 5 }];
    if (compact) {
        // the last letter row drops its indent here: space + ⌫ need the room
        const last = Object.assign([...letters[letters.length - 1], { t: 'space', w: 2 }, { t: 'del', w: 2 }], { letters: true });
        return [kbCharRow('1234567890'), ...letters.slice(0, -1), last, done];
    }
    return [
        kbCharRow('1234567890'), ...letters, kbCharRow('.,-_@!?#/:'), kbCharRow(';+=~%&*()$"\''),
        [{ t: 'shift', w: 3 }, { t: 'space', w: 5 }, { t: 'del', w: 3 }], done,
    ];
}

export const KB_ROWS = buildKbRows('abc');

// Pure grid navigation: `rowLens` = cell count per row, `pos` = { r, c }, `dir` = 'up'|'down'|'left'|'right'. Does NOT wrap at the edge;
// stepping onto a shorter row clamps the column to the row's last cell. test/keyboard/keyboard-grid.test.js.
export function nextKeyFocus(rowLens, pos, dir) {
    const nRows = rowLens.length;
    if (!nRows) return { r: 0, c: 0 };
    let r = Math.max(0, Math.min(nRows - 1, pos.r | 0));
    let c = Math.max(0, Math.min(rowLens[r] - 1, pos.c | 0));
    if (dir === 'left') c = Math.max(0, c - 1);
    else if (dir === 'right') c = Math.min(rowLens[r] - 1, c + 1);
    else if (dir === 'up' || dir === 'down') {
        r = dir === 'up' ? Math.max(0, r - 1) : Math.min(nRows - 1, r + 1);
        c = Math.min(c, rowLens[r] - 1);
    }
    return { r, c };
}

/** @param {KbKey} k @param {boolean} shift */
function kbKeyLabel(k, shift) {
    if (k.t === 'char') return shift ? k.v.toUpperCase() : k.v;
    if (k.t === 'sug') return k.v || '';
    if (k.t === 'shift') return '⇧';
    if (k.t === 'space') return tr('kb.space');
    if (k.t === 'del') return '⌫';
    if (k.t === 'ok') return tr('kb.ok');
    if (k.t === 'cancel') return tr('kb.cancel');
    return '';
}

// The grid's rows (`focus` = the focused cell or null). A row's `indent` becomes a leading spacer — only the stagger grid gives it width.
/** @param {KbRow[]} rows @param {{ r: number, c: number } | null} focus @param {boolean} shift */
export function kbGridRowsHtml(rows, focus, shift) {
    return rows.map((row, r) => {
        const keys = row.map((k, c) => {
            const cls = ['keyboard-key'];
            if (k.t !== 'char') cls.push('keyboard-key-special');
            if (k.t === 'sug') cls.push('keyboard-key-sug');
            if (k.t === 'shift' && shift) cls.push('active');
            if (focus && r === focus.r && c === focus.c) cls.push('focused');
            const style = k.w ? ` style="flex:${k.w}"` : '';
            return safeHtml`<div class="${cls.join(' ')}"${rawHtml(style)}>${kbKeyLabel(k, shift)}</div>`;
        }).join('');
        const spacer = row.indent ? safeHtml`<div class="keyboard-spacer" style="--kb-indent:${row.indent}"></div>` : '';
        return safeHtml`<div class="keyboard-row${row.letters ? ' keyboard-row-letters' : ''}">${rawHtml(spacer)}${rawHtml(keys)}</div>`;
    }).join('');
}

// A layout drawn small and inert (the pickers of Settings → Keyboard layout and the setup wizard): the full grid, nothing focused.
export function keyboardPreviewHtml(layoutId) {
    const id = Object.prototype.hasOwnProperty.call(KB_LAYOUTS, layoutId) ? layoutId : 'abc';
    const stagger = KB_LAYOUTS[id].indents ? ' keyboard-grid-stagger' : '';
    return safeHtml`<div class="keyboard-preview" aria-hidden="true"><div class="keyboard-grid${stagger}">${rawHtml(kbGridRowsHtml(buildKbRows(id), null, false))}</div></div>`;
}
