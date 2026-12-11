// @ts-check
'use strict';

// The three patterns of a simple preference on one config key — a bool switch, a whitelisted value, an object of bool flags — each a
// `{ get, set }` pair whose `set` validates and returns the stored value. The preference rows themselves: lib/prefs.js.

const config = require('./config.js');

// Bool switch. `def: true` → only an explicit `false` turns it off (missing key = on);
// `def: false` → only an explicit `true` turns it on.
function boolPref(key, def) {
    const norm = (v) => (def ? v !== false : v === true);
    return {
        get: () => norm(config.get(key, def)),
        set: (v) => { const next = norm(v); config.set(key, next); return next; },
    };
}

// Whitelisted value (string or number — strict equality); unknown → the default.
function enumPref(key, values, def) {
    const norm = (v) => (values.includes(v) ? v : def);
    return {
        get: () => norm(config.get(key, null)),
        set: (v) => { const next = norm(v); config.set(key, next); return next; },
    };
}

// Object of bool fields with per-field defaults: only `boolean` values are accepted (wrong type
// → the default / current value stays), set is a field-level merge.
function boolFlagsPref(key, defaults) {
    function get() {
        const parsed = config.get(key, null) || {};
        const out = {};
        for (const [k, def] of Object.entries(defaults)) {
            out[k] = typeof parsed[k] === 'boolean' ? parsed[k] : def;
        }
        return out;
    }
    function set(partial) {
        const cur = get();
        const p = partial || {};
        const next = {};
        for (const k of Object.keys(defaults)) {
            next[k] = typeof p[k] === 'boolean' ? p[k] : cur[k];
        }
        config.set(key, next);
        return next;
    }
    return { get, set };
}

module.exports = { boolPref, enumPref, boolFlagsPref };
