'use strict';

// Preload of the e2e smoke (NOT the real preload.js — its contextBridge would not work without
// IPC). It runs with `contextIsolation: false` + `sandbox: false`, so it can require the fixtures
// and write to `window` directly. Every `window.launcher.x(...)`:
//   - `initial*` → a plain value,
//   - `on*(cb)` → the callback is stored (called by `__e2e.emit(name, data)`),
//   - `__e2e.overrides[name]` set by a scenario (which deletes it after) → a Promise with its result — a device list that changes,
//   - known invoke (`fixtures.INVOKE`) → a Promise with the fixture (function fixture: called with the arguments),
//   - anything else (send-like action) → recorded in `__e2e.calls`, `Promise.resolve()`.
// Renderer errors (window error / unhandledrejection / logClientError) go to `__e2e.errors`; the input loop's `rendererHeartbeat` payloads
// to `__e2e.heartbeats` (not `calls` — one every 5 s would only be noise there).
// `navigator.getGamepads` returns no pad: the machine's real controllers stay out of the tests (see below).

const { INVOKE } = require('./fixtures.js');

const listeners = {};
const e2e = { errors: [], calls: [], heartbeats: [], listeners, overrides: {} };
e2e.emit = (name, data) => (listeners[name] || []).forEach((cb) => cb(data));

const INITIAL = {
    initialSafeMode: null,
    initialConfigRecovery: null,
};

window.launcher = new Proxy({}, {
    get(_, prop) {
        if (typeof prop !== 'string') return undefined;
        if (prop in INITIAL) return INITIAL[prop];
        if (prop === 'logClientError') {
            return (payload) => { e2e.errors.push(`[logClientError] ${payload && payload.context}: ${payload && payload.message}`); };
        }
        if (prop === 'rendererHeartbeat') {
            return (state) => { e2e.heartbeats.push(state); };
        }
        if (/^on[A-Z]/.test(prop)) {
            return (cb) => { (listeners[prop] ||= []).push(cb); };
        }
        return (...args) => {
            e2e.calls.push({ name: prop, args });
            if (prop in e2e.overrides) return Promise.resolve(structuredClone(e2e.overrides[prop](...args)));
            if (prop in INVOKE) {
                const v = INVOKE[prop];
                return Promise.resolve(structuredClone(typeof v === 'function' ? v(...args) : v));
            }
            return Promise.resolve(undefined);
        };
    },
});

window.addEventListener('error', (ev) => {
    e2e.errors.push(`[error] ${ev.message} @ ${ev.filename}:${ev.lineno}`);
});
window.addEventListener('unhandledrejection', (ev) => {
    const r = ev.reason;
    e2e.errors.push(`[unhandledrejection] ${r && r.stack ? r.stack.split('\n').slice(0, 3).join(' | ') : r}`);
});

// No real pad reaches the tests: Chromium's Gamepad API sees the machine's own controllers even in an offscreen window, so a
// DualSense in use while the suite runs stepped lists through the running pollGamepad loop (a held stick → random focus jumps,
// "flaky" scenarios; found 2026-12-05). A scenario that wants the real input path swaps in its own fake pad and restores this
// (the left-stick scenario). Rumble (renderer/feedback.js) reads the same list, so the user's pad does not buzz either. The real pads'
// connect / disconnect events are swallowed too (a "controller connected" toast would break the toast checks); a synthetic one
// (`isTrusted: false`) still gets through.
navigator.getGamepads = () => [];
for (const type of ['gamepadconnected', 'gamepaddisconnected']) {
    window.addEventListener(type, (ev) => { if (ev.isTrusted) ev.stopImmediatePropagation(); }, true);
}

window.__e2e = e2e;
