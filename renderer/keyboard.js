// On-screen keyboard — controller-driven 2D grid (alphabetical, or QWERTY / QWERTZ: the `keyboardLayout` pref), a standalone overlay ABOVE
// Settings (higher z-index); `keyboardPreviewHtml(layout)` draws a layout small for the pickers (Settings, setup wizard). Callback-based:
// openKeyboard({ title, initial, masked, maxLength, onConfirm(text), onCancel(), ownerStates, layout, dock, live, onChange(text),
// suggestions }). Optional (the Games panel's live search): layout 'compact' (KB_ROWS_COMPACT, no Shift/punctuation), dock 'bottom'
// (transparent background, sits on the bottom edge), live (`onChange` after every edit), suggestions (a top row of ready texts, ✕ =
// insert). `ownerStates` = the caller's *ButtonStates — `syncEdge`-d on close (a still held ✕ must not be a new press). Background:
// docs/dev/renderer/input.md#on-screen-keyboard

import { BTN, edge, edgeRepeat } from './controller/controller-edge.js';
import { btnIcon } from './controller/controller-labels.js';
import { feedback } from './feedback.js';
import { tr } from './i18n/i18n.js';
import { showStatus } from './toast.js';
import { $, createOverlay, esc, ignoreError } from './util.js';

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
export const KB_ROWS_COMPACT = buildKbRows('abc', true);

export let kbLayoutId = 'abc'; // the `keyboardLayout` pref (settings-keyboard-layout.js loads it; the next opening uses it)

export function setKeyboardLayout(id) {
    kbLayoutId = Object.prototype.hasOwnProperty.call(KB_LAYOUTS, id) ? id : 'abc';
}

let kbRows = KB_ROWS; // the active layout (set by openKeyboard from cfg.layout)
export let kbConfig = null;
let kbText = '';
let kbShift = false;
let kbPos = { r: 1, c: 0 };

// Pure grid navigation: `rowLens` = cell count per row, `pos` = { r, c }, `dir` = 'up'|'down'|'left'|'right'. Does NOT wrap at the edge;
// stepping onto a shorter row clamps the column to the row's last cell. test/keyboard.test.js.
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

// Lifecycle on the shared `createOverlay` (renderer/util.js).
export const keyboardPanel = createOverlay({
    elementId: 'keyboardOverlay',
    // — the call sites open the keyboard on a ✕ (or, renaming a BT device, a □ = backspace here) press that may still be held.
    enterStates: { cross: true, square: true },
    // The calling subview's button watching was not updated while the keyboard was open.
    syncOnClose: () => ({ states: kbConfig ? kbConfig.ownerStates : null, keys: ['cross', 'cancel'] }),
    onOpen: (cfg) => {
        kbConfig = Object.assign(
            {
                title: '', initial: '', masked: false, maxLength: 128, onConfirm: () => {}, onCancel: () => {}, ownerStates: null,
                layout: 'full', dock: null, live: false, onChange: null, suggestions: [],
            },
            cfg || {},
        );
        kbRows = buildKbRows(kbLayoutId, kbConfig.layout === 'compact');
        const sug = (Array.isArray(kbConfig.suggestions) ? kbConfig.suggestions : []).filter(Boolean);
        const hasSug = sug.length > 0;
        if (hasSug) kbRows = [sug.map((v) => ({ t: 'sug', v: String(v) })), ...kbRows];
        // The `docked` class is set ON OPEN (not removed on close): during the 0.15 s fade-out the panel must not jump back to the center.
        $('keyboardOverlay').classList.toggle('docked', kbConfig.dock === 'bottom');
        $('keyboardGrid').classList.toggle('keyboard-grid-stagger', !!KB_LAYOUTS[kbLayoutId].indents);
        kbText = String(kbConfig.initial || '');
        kbShift = false;
        kbPos = { r: hasSug ? 2 : 1, c: 0 };
        renderKeyboard();
    },
});

export function openKeyboard(cfg) { keyboardPanel.open(cfg); }

export function closeKeyboard(gp) { keyboardPanel.close(gp); }

function kbKeyLabel(k, shift = kbShift) {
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
function kbGridRowsHtml(rows, focus, shift) {
    return rows.map((row, r) => {
        const keys = row.map((k, c) => {
            const cls = ['keyboard-key'];
            if (k.t !== 'char') cls.push('keyboard-key-special');
            if (k.t === 'sug') cls.push('keyboard-key-sug');
            if (k.t === 'shift' && shift) cls.push('active');
            if (focus && r === focus.r && c === focus.c) cls.push('focused');
            const style = k.w ? ` style="flex:${k.w}"` : '';
            return `<div class="${cls.join(' ')}"${style}>${esc(kbKeyLabel(k, shift))}</div>`;
        }).join('');
        const spacer = row.indent ? `<div class="keyboard-spacer" style="--kb-indent:${row.indent}"></div>` : '';
        return `<div class="keyboard-row${row.letters ? ' keyboard-row-letters' : ''}">${spacer}${keys}</div>`;
    }).join('');
}

// A layout drawn small and inert (the pickers of Settings → Keyboard layout and the setup wizard): the full grid, nothing focused.
export function keyboardPreviewHtml(layoutId) {
    const id = Object.prototype.hasOwnProperty.call(KB_LAYOUTS, layoutId) ? layoutId : 'abc';
    const stagger = KB_LAYOUTS[id].indents ? ' keyboard-grid-stagger' : '';
    return `<div class="keyboard-preview" aria-hidden="true"><div class="keyboard-grid${stagger}">${kbGridRowsHtml(buildKbRows(id), null, false)}</div></div>`;
}

export function renderKeyboard() {
    $('keyboardTitle').textContent = kbConfig.title || tr('kb.title');
    const shown = kbConfig.masked ? '•'.repeat(kbText.length) : kbText;
    $('keyboardInput').textContent = shown + '▏';
    $('keyboardGrid').innerHTML = kbGridRowsHtml(kbRows, kbPos, kbShift);
    $('keyboardHint').innerHTML = `
        <span>▲▼◀▶ ${esc(tr('kb.hintMove'))}</span>
        <span>${btnIcon('confirm')} ${esc(tr('kb.hintType'))}</span>
        <span>${btnIcon('alt')} ${esc(tr('kb.hintDelete'))}</span>
        <span>${btnIcon('menu')} ${esc(tr('kb.hintSpace'))}</span>
        ${kbConfig.live
        ? `<span>${btnIcon('start')} / ${btnIcon('back')} ${esc(tr('kb.hintDone'))}</span>`
        : `<span>${btnIcon('start')} ${esc(tr('kb.hintDone'))}</span><span>${btnIcon('back')} ${esc(tr('kb.hintCancel'))}</span>`}
    `;
}

// In live mode (`live` + `onChange`) notifies the caller after every text change.
function kbChanged() {
    if (kbConfig && kbConfig.live && typeof kbConfig.onChange === 'function') kbConfig.onChange(kbText);
}

// □ = ⌫ and △ = space (PlayStation habit) — no need to walk to the ⌫/space key on the grid while typing.
function kbBackspace() {
    if (!kbText) return;
    kbText = kbText.slice(0, -1);
    feedback('back');
    renderKeyboard();
    kbChanged();
}

function kbAppend(ch) {
    if (kbText.length >= kbConfig.maxLength) return;
    kbText += ch;
    feedback('nav');
    renderKeyboard();
    kbChanged();
}

// DONE / CANCEL — the shared core of the grid keys, ○/PS and Start. In live mode the filtering is already visible on the list behind, so
// there ○/PS (and Esc) KEEP the text (like DONE), so the user can move onto the results; the restoring CANCEL is only the grid's CANCEL key.
function kbConfirm(gp) {
    const text = kbText;
    const cb = kbConfig.onConfirm;
    closeKeyboard(gp);
    feedback('nav');
    cb(text);
}

function kbCancel(gp) {
    const cb = kbConfig.onCancel;
    closeKeyboard(gp);
    feedback('back');
    cb();
}

function kbActivate(gp) {
    const k = kbRows[kbPos.r] && kbRows[kbPos.r][kbPos.c];
    if (!k) return;
    if (k.t === 'char' || k.t === 'space') {
        if (kbText.length < kbConfig.maxLength) {
            kbText += k.t === 'space' ? ' ' : (kbShift ? k.v.toUpperCase() : k.v);
            feedback('nav');
            kbChanged();
        }
    } else if (k.t === 'sug') {
        kbText = String(k.v || '').slice(0, kbConfig.maxLength);
        feedback('nav');
        kbChanged();
    } else if (k.t === 'del') {
        kbText = kbText.slice(0, -1);
        feedback('back');
        kbChanged();
    } else if (k.t === 'shift') {
        kbShift = !kbShift;
        feedback('nav');
    } else if (k.t === 'ok') {
        kbConfirm(gp);
        return;
    } else if (k.t === 'cancel') {
        kbCancel(gp);
        return;
    }
    renderKeyboard();
}

export function handleKeyboardInput(gp) {
    const bs = keyboardPanel.states;
    const rowLens = kbRows.map((row) => row.length);
    // A held direction repeats (edgeRepeat) — stops at the grid edge (nextKeyFocus does not wrap).
    const move = (dir, rep) => { kbPos = nextKeyFocus(rowLens, kbPos, dir); renderKeyboard(); feedback('nav', { repeated: rep }); };
    edgeRepeat(bs, 'up', gp.buttons[BTN.up]?.pressed, (rep) => move('up', rep));
    edgeRepeat(bs, 'down', gp.buttons[BTN.down]?.pressed, (rep) => move('down', rep));
    edgeRepeat(bs, 'left', gp.buttons[BTN.left]?.pressed, (rep) => move('left', rep));
    edgeRepeat(bs, 'right', gp.buttons[BTN.right]?.pressed, (rep) => move('right', rep));
    edge(bs, 'cross', gp.buttons[BTN.cross]?.pressed, () => kbActivate(gp));
    edge(bs, 'square', gp.buttons[BTN.square]?.pressed, () => kbBackspace());
    edge(bs, 'triangle', gp.buttons[BTN.triangle]?.pressed, () => kbAppend(' '));
    // Start/Options = DONE (always); ○/PS = DONE in live mode, CANCEL otherwise (see above kbConfirm).
    edge(bs, 'start', gp.buttons[BTN.start]?.pressed, () => kbConfirm(gp));
    edge(bs, 'cancel', gp.buttons[BTN.circle]?.pressed || gp.buttons[BTN.ps]?.pressed, () => {
        if (kbConfig.live) kbConfirm(gp);
        else kbCancel(gp);
    });
}

// Cleans pasted text: line break/tab → space, other control characters removed, trimmed at the edges; `room` = the number of characters
// that still fit. Returns { text, truncated }.
export function sanitizePaste(raw, room) {
    const clean = String(raw || '').replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '').trim();
    const max = Math.max(0, room | 0);
    return { text: clean.slice(0, max), truncated: clean.length > max };
}

// Ctrl+V: the system clipboard text (main-side `clipboard`, IPC) to the end of the text field.
function kbPasteFromClipboard() {
    window.launcher.readClipboardText().then((res) => {
        if (!keyboardPanel.isOpen() || !res || !res.ok) return;
        const { text, truncated } = sanitizePaste(res.text, kbConfig.maxLength - kbText.length);
        if (truncated) showStatus(tr('kb.pasteTruncated'), true);
        if (!text) return;
        kbText += text;
        feedback('nav');
        renderKeyboard();
        kbChanged();
    }).catch(ignoreError);
}

// Keyboard fallback (debug / test, without a controller) — called by the keydown branch of renderer/main.js if keyboardPanel.isOpen().
// `action`: 'confirm' | 'cancel' | 'backspace' | { dir } | a single character.
export function kbKey(action) {
    if (!keyboardPanel.isOpen()) return;
    if (action === 'confirm') {
        const text = kbText; const cb = kbConfig.onConfirm; closeKeyboard(); cb(text); return;
    }
    if (action === 'cancel') {
        if (kbConfig.live) { const text = kbText; const cb = kbConfig.onConfirm; closeKeyboard(); cb(text); return; }
        const cb = kbConfig.onCancel; closeKeyboard(); cb(); return;
    }
    if (action === 'paste') { kbPasteFromClipboard(); return; }
    if (action === 'backspace') { kbText = kbText.slice(0, -1); renderKeyboard(); kbChanged(); return; }
    if (action && typeof action === 'object' && action.dir) {
        kbPos = nextKeyFocus(kbRows.map((row) => row.length), kbPos, action.dir);
        renderKeyboard();
        return;
    }
    if (typeof action === 'string' && action.length === 1 && kbText.length < kbConfig.maxLength) {
        kbText += action;
        renderKeyboard();
        kbChanged();
    }
}
