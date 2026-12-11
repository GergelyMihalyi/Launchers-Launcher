// The status message ("toast") of the whole UI: one visible at a time in `#status`, the rest wait in a short FIFO queue — `showStatus()`,
// `dismissStatus()`, `showStatusAfterSplash()` (a startup notice). The pure queue insert (`enqueueToast`) is tested on its own
// (test/toast.test.js). Background: docs/dev/renderer/overview.md

import { $ } from './util.js';

// The toasts queue up: one is visible for `TOAST_MS`, then after a short pause the next comes — poller-based pushes (running-changed /
// launchers-changed / pref-changed) arrive together, and an overwrite with a timeout per call would let them swallow each other (or an
// old timeout clear the new one early). At `TOAST_MAX` the queue drops the oldest (the fresh one matters).
const TOAST_MS = 1800;
const TOAST_ERROR_MS = 3000; // an error toast stays visible longer
const TOAST_GAP_MS = 180;
const TOAST_MAX = 4;
export let _toastQueue = [];
/** @param {typeof _toastQueue} v */
export function setToastQueue(v) { _toastQueue = v; }
export let _toastActive = false;

// The pure core of the toast queue: inserting a new item. (1) Text identical to one already waiting OR currently shown is not added
// again (quick consecutive volume/switch toasts); (2) on overflow a NON-error toast drops first (the oldest — if that is the new one,
// then the new one, so an info never pushes out an error), only if all are errors, the oldest error. Returns a new array (the input is
// untouched).
export function enqueueToast(queue, item, activeMsg, max) {
    if (item.msg === activeMsg || queue.some((q) => q.msg === item.msg)) return queue;
    const next = [...queue, item];
    while (next.length > max) {
        const i = next.findIndex((q) => !q.isError);
        next.splice(i >= 0 ? i : 0, 1);
    }
    return next;
}

// `opts.ms` — a toast visible longer than usual (e.g. "△ UNDO"); `opts.overIdle` — painted ABOVE the screensaver (the warnings before an
// automatic suspend / the sleep timer: under the opaque saver they were never seen).
export function showStatus(msg, isError = false, opts = {}) {
    const el = $('status');
    const activeMsg = _toastActive && el ? el.textContent : null;
    const ms = (opts && opts.ms) || (isError ? TOAST_ERROR_MS : TOAST_MS);
    const item = { msg: String(msg == null ? '' : msg), isError: !!isError, ms, overIdle: !!(opts && opts.overIdle) };
    _toastQueue = enqueueToast(_toastQueue, item, activeMsg, TOAST_MAX);
    if (!_toastActive) drainToast();
}

let _toastTimer = null;
function drainToast() {
    const el = $('status');
    const next = _toastQueue.shift();
    if (!next) { _toastActive = false; if (el) el.className = 'status'; return; }
    _toastActive = true;
    el.textContent = next.msg;
    el.className = 'status visible' + (next.isError ? ' error' : '') + (next.overIdle ? ' over-idle' : '');
    _toastTimer = setTimeout(endToast, next.ms || TOAST_MS);
}

function endToast() {
    _toastTimer = null;
    const el = $('status');
    if (el) el.className = 'status';
    setTimeout(drainToast, TOAST_GAP_MS);
}

// Withdraws `msg` — a toast no longer true (e.g. "△ UNDO" after the undo, or replaced by a newer removal): the visible one closes
// early, a queued copy is dropped; the rest of the queue comes in the usual order.
export function dismissStatus(msg) {
    _toastQueue = _toastQueue.filter((q) => q.msg !== String(msg));
    const el = $('status');
    if (!_toastTimer || !el || el.textContent !== String(msg)) return;
    clearTimeout(_toastTimer);
    endToast();
}

// A startup notice (renderer/home/*-toast.js): `showStatus` once the startup splash (#bootSplash, renderer/boot/boot-splash.js) is gone —
// it covers the toast layer. A stuck splash must not swallow the notice: after `TOAST_SPLASH_MAX_POLLS` it is shown anyway.
const TOAST_SPLASH_POLL_MS = 500;
const TOAST_SPLASH_MAX_POLLS = 40; // 20 s — the splash plays 3.4 s
/** @param {string} msg @param {boolean} [isError] @param {{ ms?: number }} [opts] */
export function showStatusAfterSplash(msg, isError = false, opts = {}) {
    let polls = 0;
    const tick = () => {
        if (!$('bootSplash') || polls++ >= TOAST_SPLASH_MAX_POLLS) showStatus(msg, isError, opts);
        else setTimeout(tick, TOAST_SPLASH_POLL_MS);
    };
    tick();
}
