// The status message ("toast") of the whole UI: one visible at a time in `#status`, the rest wait in a short FIFO queue — `showStatus()`,
// `dismissStatus()`. The pure queue insert (`enqueueToast`) is tested on its own (test/toast.test.js). Background:
// docs/dev/renderer/overview.md

import { $ } from './util.js';

// `showStatus()` used to overwrite the running message, and every call started its own 3 s timeout -> poller-based pushes
// (running-changed / launchers-changed / theme-changed) arriving together swallowed each other, or an old timeout cleared the new one
// early. Now they queue up: one is visible for `TOAST_MS`, then after a short pause the next comes. At `TOAST_MAX` the queue drops the
// oldest (the fresh one matters).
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

// `opts.ms` — a toast visible longer than usual (e.g. "△ UNDO").
export function showStatus(msg, isError = false, opts = {}) {
    const el = $('status');
    const activeMsg = _toastActive && el ? el.textContent : null;
    const ms = (opts && opts.ms) || (isError ? TOAST_ERROR_MS : TOAST_MS);
    _toastQueue = enqueueToast(_toastQueue, { msg: String(msg == null ? '' : msg), isError: !!isError, ms }, activeMsg, TOAST_MAX);
    if (!_toastActive) drainToast();
}

let _toastTimer = null;
function drainToast() {
    const el = $('status');
    const next = _toastQueue.shift();
    if (!next) { _toastActive = false; if (el) el.className = 'status'; return; }
    _toastActive = true;
    el.textContent = next.msg;
    el.className = 'status visible' + (next.isError ? ' error' : '');
    _toastTimer = setTimeout(endToast, next.ms || TOAST_MS);
}

function endToast() {
    _toastTimer = null;
    const el = $('status');
    if (el) el.className = 'status';
    setTimeout(drainToast, TOAST_GAP_MS);
}

// Closes the CURRENTLY visible toast early if it is `msg` (e.g. "△ UNDO" would be misleading after the undo); the rest of the queue
// comes in the usual order.
export function dismissStatus(msg) {
    const el = $('status');
    if (!_toastTimer || !el || el.textContent !== String(msg)) return;
    clearTimeout(_toastTimer);
    endToast();
}
