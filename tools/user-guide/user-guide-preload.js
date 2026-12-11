'use strict';

// Preload of the user-guide makers (user-guide-harness.js) — modeled on test/e2e/preload-stub.js,
// just with the user-guide sample data: `initial*` → value, `on*(cb)` → stored callback, known
// invoke → the fixture, anything else → `Promise.resolve()`. Renderer errors go to `__shots.errors`.
// The page's `?prefs=<json>` query overrides preference values for that load (a clip's own layout).

const { INVOKE } = require('./user-guide-fixtures.js');

// A fixed clock: the header shows 20:30 in every run, so a re-run changes an image only when the UI changed (with the real time, every
// shot differed in the clock). The time still runs on from there (timers and elapsed-time code keep working); every scene loads the page
// anew, so each one starts at the same instant. Local time, so it reads 20:30 in any time zone. `contextIsolation: false` → this is the
// page's own `Date`.
const FIXED_START = new Date(2026, 11, 5, 20, 30).getTime();
const RealDate = Date;
const loadedAt = RealDate.now();
const fixedNow = () => FIXED_START + (RealDate.now() - loadedAt);
window.Date = class FixedDate extends RealDate {
    constructor(...args) {
        if (args.length) super(...args);
        else super(fixedNow());
    }
    static now() { return fixedNow(); }
};

const PREF_OVERRIDES = JSON.parse(new URLSearchParams(location.search).get('prefs') || '{}');
const getPref = (key) => (key in PREF_OVERRIDES ? PREF_OVERRIDES[key] : INVOKE.getPref(key));

const listeners = {};
const shots = { errors: [], listeners };
shots.emit = (name, data) => (listeners[name] || []).forEach((cb) => cb(data));

const INITIAL = {
    initialSafeMode: null,
};

window.launcher = new Proxy({}, {
    get(_, prop) {
        if (typeof prop !== 'string') return undefined;
        if (prop in INITIAL) return INITIAL[prop];
        if (prop === 'logClientError') {
            return (payload) => { shots.errors.push(`[logClientError] ${payload && payload.context}: ${payload && payload.message}`); };
        }
        if (/^on[A-Z]/.test(prop)) {
            return (cb) => { (listeners[prop] ||= []).push(cb); };
        }
        return (...args) => {
            if (prop === 'getPref') return Promise.resolve(structuredClone(getPref(args[0])));
            if (prop in INVOKE) {
                const v = INVOKE[prop];
                return Promise.resolve(structuredClone(typeof v === 'function' ? v(...args) : v));
            }
            return Promise.resolve(undefined);
        };
    },
});

window.addEventListener('error', (ev) => { shots.errors.push(`[error] ${ev.message} @ ${ev.filename}:${ev.lineno}`); });
window.addEventListener('unhandledrejection', (ev) => { shots.errors.push(`[unhandledrejection] ${ev.reason}`); });

window.__shots = shots;
