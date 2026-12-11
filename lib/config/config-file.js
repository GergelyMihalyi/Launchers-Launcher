// @ts-check
'use strict';

// The disk layer of the config store: where `config.json` lives, its read (cached by a stat signature, so a hand edit shows up
// immediately) and its atomic write. Module-internal to `lib/config/` — the rest of the app goes through ./config.js.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { writeFileAtomic } = require('../fs-atomic.js');
const { isPlainObject } = require('./config-key-types.js');

const CONFIG_DIR = path.join(
    process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'),
    'launchers-launcher',
);
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

function readJsonFile(file) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
        return undefined; // no file / invalid JSON -> the caller uses its fallback
    }
}

/** Where a config.json that does not parse is set aside (kept for manual recovery, never deleted). */
const corruptAsideName = () => `${CONFIG_FILE}.corrupt-${Date.now()}`;

// Disk signature of config.json — `null` if the file does not exist / cannot be stat'ed. The inode
// tells a temp+rename write apart, the (ns-precision) ctime an in-place overwrite.
function fileSig() {
    try {
        const st = fs.statSync(CONFIG_FILE);
        return `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
    } catch (err) {
        return null;
    }
}

/** @type {{ sig: string, data: Record<string, any>, corrupt: boolean } | null} */
let cache = null;
// The last state that parsed in this run. While config.json does not parse (a hand edit with a typo, saved while the launcher runs) the
// readers keep seeing it, and a write puts it back with the change — the broken file set aside first. Reading `{}` instead let ONE write
// drop every other key, and the result, valid JSON again, never reached the startup rescue (config-backups.js `recoverCorruptConfig`).
/** @type {Record<string, any> | null} */
let lastGood = null;
/** @type {(msg: string) => void} */
let warn = () => {};

/** The warning of a config.json that stopped parsing while the launcher runs (lib/config/config-boot.js wires the log). */
function setCorruptionWarning(/** @type {(msg: string) => void} */ fn) {
    warn = typeof fn === 'function' ? fn : () => {};
}

// The parsed root object (NOT a copy — module-internal only).
function readCached() {
    const sig = fileSig();
    if (sig === null) {
        cache = null;
        lastGood = null; // a deleted config.json is a reset, not corruption
        return {};
    }
    if (cache && cache.sig === sig) return cache.data;
    const parsed = readJsonFile(CONFIG_FILE);
    if (isPlainObject(parsed)) {
        cache = { sig, data: parsed, corrupt: false };
        lastGood = parsed;
        return parsed;
    }
    cache = { sig, data: lastGood || {}, corrupt: true };
    warn(`config.json does not parse (a hand edit?) — ${lastGood ? 'the last intact state stays in use' : 'the defaults are used'}`
        + ' until it is fixed; the next write sets it aside');
    return cache.data;
}

function readAll() {
    return structuredClone(readCached());
}

// The read just before this write found config.json unparsable: it is moved aside, not overwritten — it may hold a hand edit.
function setAsideIfCorrupt() {
    const sig = fileSig();
    if (sig === null || !cache || cache.sig !== sig || !cache.corrupt) return;
    const aside = corruptAsideName();
    try {
        fs.renameSync(CONFIG_FILE, aside);
        warn(`The unparsable config.json was set aside: ${aside} — the last intact state was written back with the change`);
    } catch (err) {
        warn(`The unparsable config.json could not be set aside (${err.message}) — it is overwritten`);
    }
}

// temp + rename: rename is atomic on the same filesystem, so an interrupted write (crash / exit)
// cannot leave a half-written config.json. After writing, the cache is set to the state just
// written (the next `get` does not reread the disk). The same content as the intact file holds → no write (no fsync for a no-op `set`).
function writeAll(all) {
    const text = JSON.stringify(all, null, 2) + '\n';
    if (cache && !cache.corrupt && cache.sig === fileSig() && JSON.stringify(cache.data, null, 2) + '\n' === text) return;
    setAsideIfCorrupt();
    writeFileAtomic(CONFIG_FILE, text, { fsync: true });
    const data = structuredClone(all);
    const sig = fileSig();
    cache = sig ? { sig, data, corrupt: false } : null;
    lastGood = data;
}

module.exports = { CONFIG_DIR, CONFIG_FILE, readJsonFile, readCached, readAll, writeAll, corruptAsideName, setCorruptionWarning };
