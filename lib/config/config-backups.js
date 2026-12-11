// @ts-check
'use strict';

// The safety net of config.json: the daily backups (write at startup, list, manual restore with a one-step `pre-restore` undo) and the
// corrupt-file rescue from the newest intact one. Background: docs/dev/infrastructure.md#config-store

const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../fs-atomic.js');
const { CONFIG_DIR, CONFIG_FILE, readJsonFile, writeAll, corruptAsideName } = require('./config-file.js');
const { isPlainObject } = require('./config-key-types.js');

// At most one `config.json.bak-YYYY-MM-DD` copy per day at startup (the latest `BACKUP_KEEP` are kept): the safety net against a
// logically wrong but valid change (wrong monitor, deleted launchers) — the Settings → System → "Settings backups" subview restores
// from them — and the source of `recoverCorruptConfig`'s automatic rescue of a CORRUPT file. BEFORE a manual restore the current
// state goes to `config.json.pre-restore` (a one-step "undo" — also listed; never an automatic rescue source: a state the user left).
const BACKUP_KEEP = 5;
const BACKUP_RE = /^config\.json\.bak-(\d{4}-\d{2}-\d{2})$/;
const PRE_RESTORE_NAME = 'config.json.pre-restore';

function localDate(d) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function backupNames() {
    try {
        return fs.readdirSync(CONFIG_DIR).filter((n) => BACKUP_RE.test(n)).sort().reverse();
    } catch (err) {
        return [];
    }
}

// Once at startup (AFTER `normalizeConfig` — only an intact, normalized state is backed up). Does not
// write if: there is no config.json / it is not an object, there is already a backup today, or the latest
// backup is byte-identical (so the `keep` backups really hold DIFFERENT states). Never throws — a backup
// error must not stop the startup.
function backupDaily({ keep = BACKUP_KEEP, now = new Date() } = {}) {
    try {
        let raw;
        try { raw = fs.readFileSync(CONFIG_FILE, 'utf8'); } catch (err) { return { created: false }; }
        if (!isPlainObject(readJsonFile(CONFIG_FILE))) return { created: false };
        const name = `config.json.bak-${localDate(now)}`;
        const existing = backupNames();
        let created = false;
        if (!existing.includes(name)) {
            const newest = existing[0];
            const same = newest && fs.readFileSync(path.join(CONFIG_DIR, newest), 'utf8') === raw;
            if (!same) {
                // fsync: a power cut right after the start must not leave an empty backup — the corrupt-config rescue relies on it
                writeFileAtomic(path.join(CONFIG_DIR, name), raw, { fsync: true });
                created = true;
            }
        }
        const pruned = [];
        for (const old of backupNames().slice(Math.max(1, keep))) {
            fs.rmSync(path.join(CONFIG_DIR, old), { force: true });
            pruned.push(old);
        }
        return created ? { created: true, name, pruned } : { created: false, pruned };
    } catch (err) {
        return { created: false, error: err.message };
    }
}

// The restorable backups, newest first; the `pre-restore` (if any) at the top.
// `{ name, kind: 'daily'|'pre-restore', date, mtimeMs, size }`.
function listBackups() {
    const out = [];
    const stat = (name) => {
        try { return fs.statSync(path.join(CONFIG_DIR, name)); } catch (err) { return null; }
    };
    const pre = stat(PRE_RESTORE_NAME);
    if (pre) {
        out.push({ name: PRE_RESTORE_NAME, kind: 'pre-restore', date: localDate(new Date(pre.mtimeMs)), mtimeMs: pre.mtimeMs, size: pre.size });
    }
    for (const name of backupNames()) {
        const st = stat(name);
        if (!st) continue;
        out.push({ name, kind: 'daily', date: name.match(BACKUP_RE)[1], mtimeMs: st.mtimeMs, size: st.size });
    }
    return out;
}

// Only a file name known to `listBackups()` is accepted (no path traversal). The backup content must be
// an intact JSON object; the current config goes to `pre-restore`. After a successful restore the caller
// relaunches the launcher — the in-memory state (launcher list, theme, sidecars) is rebuilt from the
// restored config.
function restoreBackup(name) {
    if (typeof name !== 'string' || !(BACKUP_RE.test(name) || name === PRE_RESTORE_NAME)) {
        return { ok: false, error: 'unknown backup' };
    }
    const backup = readBackup(name);
    if (!backup.ok) return backup;
    try {
        let current = null;
        try { current = fs.readFileSync(CONFIG_FILE, 'utf8'); } catch (err) { /* nothing to set aside */ }
        // When restoring the pre-restore onto itself, do not overwrite the source with the present
        // FIRST — the present state is still set aside, but only after the source has been read.
        if (current !== null) writeFileAtomic(path.join(CONFIG_DIR, PRE_RESTORE_NAME), current);
        writeAll(backup.config);
        return { ok: true };
    } catch (err) {
        return { ok: false, error: err.message };
    }
}

// Keys that describe the RUN a backup was taken in, never a setting — a restore leaves them out. `pendingUpdateRollback`: a backup taken
// at the first start after a self-update still holds its marker; restored, a crash of the next start would make bootstrap.js
// `git reset --hard` to that old commit.
const RUN_ONLY_KEYS = ['pendingUpdateRollback'];

// The content of a backup (a name already checked by the caller) — the ONE content check of a backup, for the manual restore and the
// corrupt-config rescue: only an intact JSON object is `ok`; its `RUN_ONLY_KEYS` are dropped.
/** @param {string} name @returns {{ ok: true, config: Record<string, any> } | { ok: false, error: string }} */
function readBackup(name) {
    let raw;
    try { raw = fs.readFileSync(path.join(CONFIG_DIR, name), 'utf8'); } catch (err) { return { ok: false, error: 'the backup is not readable' }; }
    let parsed;
    try { parsed = JSON.parse(raw); } catch (err) { parsed = undefined; }
    if (!isPlainObject(parsed)) return { ok: false, error: 'the backup is not a valid JSON object' };
    for (const key of RUN_ONLY_KEYS) delete parsed[key];
    return { ok: true, config: parsed };
}

// The corrupt-config rescue (`recoverCorruptConfig`, config.json already set aside): the newest DAILY backup that is intact becomes
// config.json (atomic + fsync, `writeAll`); a broken one (an empty file from a power cut) is passed over (`skipped`).
/** @returns {{ restoredFrom: string|null, restoredDate: string|null, skipped: string[], restoreError?: string }} */
function restoreNewestBackup() {
    const skipped = [];
    for (const name of backupNames()) {
        const backup = readBackup(name);
        if (!backup.ok) { skipped.push(name); continue; }
        try {
            writeAll(backup.config);
        } catch (err) {
            return { restoredFrom: null, restoredDate: null, skipped, restoreError: err.message };
        }
        return { restoredFrom: name, restoredDate: name.match(BACKUP_RE)[1], skipped };
    }
    return { restoredFrom: null, restoredDate: null, skipped };
}

// If config.json EXISTS but is not a valid JSON object (a 0-byte / truncated file after a power cut, a bad hand edit), it is moved
// aside to `config.json.corrupt-<ts>` (kept for manual recovery), then the NEWEST daily backup that is an intact JSON object takes its
// place (`restoredFrom` / `restoredDate`; broken backups passed over: `skipped`) — with launcher model v2 a clean start would lose
// every added launcher. No intact backup → a clean start (`restoredFrom: null`). A MISSING config.json is not corruption (a fresh
// install, or the user deleted it to reset): nothing is restored. Call once at startup, first (lib/config/config-boot.js).
/** @returns {{ recovered: boolean, error?: string, backup?: string, restoredFrom?: string|null, restoredDate?: string|null, skipped?: string[], restoreError?: string }} */
function recoverCorruptConfig() {
    let raw;
    try {
        raw = fs.readFileSync(CONFIG_FILE, 'utf8');
    } catch (err) {
        return { recovered: false }; // no file -> nothing to do
    }
    let parsed;
    try { parsed = JSON.parse(raw); } catch (err) { parsed = undefined; }
    if (isPlainObject(parsed)) {
        return { recovered: false }; // intact
    }
    const backup = corruptAsideName();
    try {
        fs.renameSync(CONFIG_FILE, backup);
    } catch (err) {
        return { recovered: false, error: err.message }; // not set aside → not overwritten by a restore either
    }
    return { recovered: true, backup, ...restoreNewestBackup() };
}

module.exports = { backupDaily, listBackups, restoreBackup, recoverCorruptConfig, BACKUP_KEEP };
