// On-screen keyboard — controller-driven 2D grid (alphabetical, or QWERTY / QWERTZ: the `keyboardLayout` pref), a standalone overlay ABOVE
// Settings (higher z-index): its state, drawing and input. The grid itself (layouts, rows, focus step, HTML) is
// renderer/keyboard/keyboard-grid.js. Callback-based: openKeyboard({ title, initial, masked, maxLength, onConfirm(text), onCancel(),
// ownerStates, layout, dock, live, onChange(text), suggestions }). Optional (the Games panel's live search): layout 'compact'
// (`buildKbRows(layout, true)`, no Shift/punctuation), dock 'bottom' (transparent background, sits on the bottom edge), live (`onChange` after every
// edit), suggestions (a top row of ready texts, ✕ = insert). `ownerStates` = the caller's *ButtonStates — `syncEdge`-d on close (a still
// held ✕ must not be a new press). Background: docs/dev/renderer/input.md#on-screen-keyboard

import { BTN, edge, edgeRepeat, edgePressed } from '../controller/controller-edge.js';
import { btnIcon } from '../controller/controller-labels.js';
import { createOverlay } from '../controller/overlay-lifecycle.js';
import { feedback } from '../feedback.js';
import { tr } from '../i18n/i18n.js';
import { showStatus } from '../toast.js';
import { $, ignoreError, safeHtml, rawHtml } from '../util.js';
import { KB_LAYOUTS, KB_ROWS, buildKbRows, kbGridRowsHtml, nextKeyFocus } from './keyboard-grid.js';

export let kbLayoutId = 'abc'; // the `keyboardLayout` pref (settings-keyboard-layout.js loads it; the next opening uses it)

export function setKeyboardLayout(id) {
    kbLayoutId = Object.prototype.hasOwnProperty.call(KB_LAYOUTS, id) ? id : 'abc';
}

let kbRows = KB_ROWS; // the active layout (set by openKeyboard from cfg.layout)
export let kbConfig = null;
let kbText = '';
let kbShift = false;
let kbPos = { r: 1, c: 0 };

// Lifecycle on the shared `createOverlay` (renderer/controller/overlay-lifecycle.js).
export const keyboardPanel = createOverlay({
    elementId: 'keyboardOverlay',
    // — the call sites open the keyboard on a ✕ (or, renaming a BT device, a □ = backspace here) press that may still be held.
    enterStates: { cross: true, square: true },
    // The calling subview's button watching was not updated while the keyboard was open — every button that CLOSES the keyboard (✕ on
    // DONE, ○, Start = DONE) is synced: the Games panel search's owner reads Start as "refresh the library".
    syncOnClose: () => ({ states: kbConfig ? kbConfig.ownerStates : null, keys: ['cross', 'cancel', 'start'] }),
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

export function renderKeyboard() {
    $('keyboardTitle').textContent = kbConfig.title || tr('kb.title');
    const shown = kbConfig.masked ? '•'.repeat(kbText.length) : kbText;
    $('keyboardInput').textContent = shown + '▏';
    $('keyboardGrid').innerHTML = kbGridRowsHtml(kbRows, kbPos, kbShift);
    $('keyboardHint').innerHTML = safeHtml`
        <span>▲▼◀▶ ${tr('kb.hintMove')}</span>
        <span>${rawHtml(btnIcon('confirm'))} ${tr('kb.hintType')}</span>
        <span>${rawHtml(btnIcon('alt'))} ${tr('kb.hintDelete')}</span>
        <span>${rawHtml(btnIcon('menu'))} ${tr('kb.hintSpace')}</span>
        ${rawHtml(kbConfig.live
        ? safeHtml`<span>${rawHtml(btnIcon('start'))} / ${rawHtml(btnIcon('back'))} ${tr('kb.hintDone')}</span>`
        : safeHtml`<span>${rawHtml(btnIcon('start'))} ${tr('kb.hintDone')}</span><span>${rawHtml(btnIcon('back'))} ${tr('kb.hintCancel')}</span>`)}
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
    edge(bs, 'cancel', edgePressed(gp, 'cancel'), () => {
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
