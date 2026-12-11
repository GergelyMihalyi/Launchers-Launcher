// @ts-check
'use strict';

// Unified machine-specific config store: ONE `~/.config/launchers-launcher/config.json`, per key. Every `get`/`set`/`patch` reflects the
// CURRENT disk state (cached by a stat signature, a hand edit shows up immediately); `get` returns a DEEP COPY (`structuredClone`);
// writes are atomic (temp + rename) and a known key is type-checked against `KEY_TYPES`. Its parts: the disk layer ./config-file.js, the
// key table ./config-key-types.js, the backups + corrupt-file rescue ./config-backups.js (`listBackups` / `restoreBackup` re-exported
// here: the store is the one dependency of the update IPC). Background: docs/dev/infrastructure.md#config-store

const { CONFIG_FILE, readJsonFile, readCached, readAll, writeAll } = require('./config-file.js');
const { KEY_TYPES, isPlainObject, matchesKeyType, normalizeConfigObject } = require('./config-key-types.js');
const { listBackups, restoreBackup } = require('./config-backups.js');

// `fallback` is returned when the key is not set (missing file/key) — for invalid JSON
// readCached() already returns an empty object, which ends up here too.
function get(key, fallback) {
    const all = readCached();
    return Object.prototype.hasOwnProperty.call(all, key) ? structuredClone(all[key]) : fallback;
}

// A deep copy of the whole config (the bug-report package filters it — lib/bug-report/bug-report-config.js).
const getAll = () => readAll();

// Writing a known key is checked against `KEY_TYPES`: a value of the wrong type must not reach the file
// — the next startup `normalizeConfig()` would silently drop it (data loss, with the cause no longer
// visible). Throws (`TypeError`); the callers' best-effort branches log it. Unknown keys: free.
function assertKeyType(key, value) {
    const kind = Object.prototype.hasOwnProperty.call(KEY_TYPES, key) ? KEY_TYPES[key] : null;
    if (kind && !matchesKeyType(value, kind)) {
        const got = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
        throw new TypeError(`config.set: the type of key "${key}" is ${kind}, got: ${got}`);
    }
}

// Full replace.
function set(key, value) {
    assertKeyType(key, value);
    const all = readAll();
    all[key] = value;
    writeAll(all);
    return value;
}

// Field-level merge into an object key.
function patch(key, partial) {
    const all = readAll();
    const current = all[key] && typeof all[key] === 'object' && !Array.isArray(all[key])
        ? all[key] : {};
    const next = { ...current, ...partial };
    assertKeyType(key, next);
    all[key] = next;
    writeAll(all);
    return next;
}

// Once at startup, AFTER `recoverCorruptConfig()`: filters the known keys against `KEY_TYPES` and
// writes the file back if anything was dropped. `lenient: true` (the config carries a NEWER code's schema): drops NOTHING, only reports (`kept`).
function normalizeConfig({ lenient = false } = {}) {
    const raw = readJsonFile(CONFIG_FILE);
    if (!isPlainObject(raw)) return { normalized: false, dropped: [], kept: [] };
    const { config: cleaned, dropped } = normalizeConfigObject(raw);
    if (!dropped.length) return { normalized: false, dropped: [], kept: [] };
    if (lenient) return { normalized: false, dropped: [], kept: dropped };
    writeAll(cleaned);
    return { normalized: true, dropped, kept: [] };
}

module.exports = {
    get, getAll, set, patch, normalizeConfig, CONFIG_FILE,
    listBackups, restoreBackup,
};
