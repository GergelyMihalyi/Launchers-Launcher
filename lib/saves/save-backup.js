// @ts-check
'use strict';

// Game save backup: the folders of `save-sources.js` into ONE tar archive (`launchers-launcher-saves-<date>.tar.zst`, `.tar.gz` without zstd)
// in a chosen folder (default: `~/launchers-launcher-saves`). Stores ABSOLUTE paths (relative to `/`) — restore: `tar -xf <file> -C /`. The
// latest `SAVE_BACKUP_KEEP` are kept, plus the last one of each of the last `SAVE_BACKUP_KEEP_DAYS` days. Atomic: writes into a
// `.partial` file and renames on success; GNU tar exit code 1 ("file changed as we read it") is NOT an error if the archive was
// created. Background: docs/dev/launchers/README.md

const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { execFileAsync, EXEC_TIMEOUT_MS } = require('../exec.js');
const { SAVE_BACKUP_TIMEOUT_MS } = require('../timings.js');

const SAVE_BACKUP_KEEP = 5;
// The automatic backup after every game made the last five one evening's worth: a save broken two days ago had no good copy left.
const SAVE_BACKUP_KEEP_DAYS = 7;
const MANIFEST_NAME = 'launchers-launcher-saves.json';
const BACKUP_NAME_RE = /^launchers-launcher-saves-(\d{4}-\d{2}-\d{2}_\d{6})\.tar\.(zst|gz)$/;
const PARTIAL_NAME_RE = /^\.launchers-launcher-saves-.+\.partial$/;

function defaultSaveBackupDir(homeDir = os.homedir()) {
    return path.join(homeDir, 'launchers-launcher-saves');
}

const pad2 = (n) => String(n).padStart(2, '0');
/** The local calendar day, as in the file name: `2026-09-25`. @param {Date} date */
const localDay = (date) => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;

// Local time, sortable: `launchers-launcher-saves-2026-09-25_140312.tar.zst`.
function backupFileName(date, compressor) {
    const stamp = `${localDay(date)}_${pad2(date.getHours())}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`;
    return `launchers-launcher-saves-${stamp}.tar.${compressor === 'zstd' ? 'zst' : 'gz'}`;
}

/**
 * Which archives go (`names` newest first): all but the newest `keep`, and of the rest the newest one of each calendar day of the
 * last `keepDays` days (today included) also stays.
 * @param {string[]} names @param {{ keep: number, keepDays: number, now: Date }} o @returns {string[]}
 */
function backupsToPrune(names, { keep, keepDays, now }) {
    const from = localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - Math.max(0, keepDays - 1)));
    const seenDays = new Set();
    return names.filter((name, i) => {
        const m = BACKUP_NAME_RE.exec(name);
        const day = m ? m[1].slice(0, 10) : '';
        const firstOfDay = !seenDays.has(day);
        seenDays.add(day);
        return i >= keep && !(keepDays > 0 && firstOfDay && day >= from);
    });
}

// The `tar` arguments: `-C /` + the paths relative to `/`, then the manifest from its own temp folder.
function tarArgs({ archivePath, compressor, paths, manifestDir }) {
    return [
        '-c', compressor === 'zstd' ? '--zstd' : '-z', '-f', archivePath,
        '-C', '/', ...paths.map((p) => path.resolve(p).replace(/^\/+/, '')),
        '-C', manifestDir, MANIFEST_NAME,
    ];
}

// The folder's `launchers-launcher-saves-*` archives, newest first. Missing folder → empty.
async function listSaveBackups(dir) {
    let names = [];
    try {
        names = await fsp.readdir(dir);
    } catch {
        return [];
    }
    const out = [];
    for (const name of names.filter((n) => BACKUP_NAME_RE.test(n))) {
        try {
            const st = await fsp.stat(path.join(dir, name));
            if (st.isFile()) out.push({ name, path: path.join(dir, name), bytes: st.size, mtimeMs: st.mtimeMs });
        } catch { /* deleted meanwhile */ }
    }
    return out.sort((a, b) => b.name.localeCompare(a.name));
}

// Deletes the archives `backupsToPrune` lets go (the name is the date → sorting is chronological).
async function pruneSaveBackups(dir, { keep = SAVE_BACKUP_KEEP, keepDays = SAVE_BACKUP_KEEP_DAYS, now = new Date() } = {}) {
    const list = await listSaveBackups(dir);
    const going = new Set(backupsToPrune(list.map((b) => b.name), { keep, keepDays, now }));
    const removed = [];
    for (const b of list.filter((x) => going.has(x.name))) {
        try {
            await fsp.rm(b.path, { force: true });
            removed.push(b.name);
        } catch { /* best effort */ }
    }
    // A `.partial` a cut run left behind (power loss, a killed launcher — the `catch` below never ran): older than a run may take.
    for (const name of await fsp.readdir(dir).catch(() => [])) {
        if (!PARTIAL_NAME_RE.test(name)) continue;
        const p = path.join(dir, name);
        try {
            if (now.getTime() - (await fsp.stat(p)).mtimeMs > SAVE_BACKUP_TIMEOUT_MS) await fsp.rm(p, { force: true });
        } catch { /* best effort */ }
    }
    return removed;
}

// zstd if the `zstd` command is available (`tar --zstd` calls it), otherwise gzip. Cached.
let compressorCache = null;
async function detectCompressor(exec = execFileAsync) {
    if (compressorCache) return compressorCache;
    try {
        await exec('which', ['zstd'], { timeout: EXEC_TIMEOUT_MS });
        compressorCache = 'zstd';
    } catch {
        compressorCache = 'gzip';
    }
    return compressorCache;
}

/**
 * Creates a backup. Never throws: `{ ok: true, name, file, bytes, sources, pruned }` or `{ ok: false, error }`.
 * @param {Object} o
 * @param {string} o.destDir
 * @param {Array<{ id: string, name: string, paths: Array<{ path: string }> }>} o.sources
 * @param {'zstd'|'gzip'} o.compressor
 * @param {(cmd: string, args: string[], opts: Object) => Promise<any>} [o.exec]
 * @param {Date} [o.now]
 * @param {string} [o.version] the launcher version (into the manifest)
 * @param {number} [o.keep] @param {number} [o.keepDays] the retention (`backupsToPrune`)
 */
async function createSaveBackup({
    destDir, sources, compressor, exec = execFileAsync, now = new Date(), version = '', keep = SAVE_BACKUP_KEEP, keepDays = SAVE_BACKUP_KEEP_DAYS,
}) {
    const paths = sources.flatMap((s) => s.paths.map((p) => p.path));
    if (!paths.length) return { ok: false, error: 'no-sources' };
    const name = backupFileName(now, compressor);
    const file = path.join(destDir, name);
    const partial = path.join(destDir, `.${name}.partial`);
    let manifestDir = null;
    try {
        await fsp.mkdir(destDir, { recursive: true });
        manifestDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'gl-saves-'));
        await fsp.writeFile(path.join(manifestDir, MANIFEST_NAME), `${JSON.stringify({
            createdAt: now.toISOString(),
            launcherVersion: version,
            restore: `tar -xf ${name} -C /`,
            sources: sources.map((s) => ({ id: s.id, name: s.name, paths: s.paths.map((p) => path.resolve(p.path)) })), // = the tar names
        }, null, 2)}\n`);
        try {
            await exec('tar', tarArgs({ archivePath: partial, compressor, paths, manifestDir }), { timeout: SAVE_BACKUP_TIMEOUT_MS });
        } catch (err) {
            // GNU tar 1 = "file changed as we read it" — the archive was created, it is only a warning.
            if (!(err && err.code === 1 && fs.existsSync(partial))) throw err;
        }
        await fsp.rename(partial, file);
        const { size } = await fsp.stat(file);
        const pruned = await pruneSaveBackups(destDir, { keep, keepDays, now });
        return { ok: true, name, file, bytes: size, sources: sources.length, pruned };
    } catch (err) {
        await fsp.rm(partial, { force: true }).catch(() => { });
        const msg = err && (err.stderr || err.message) ? String(err.stderr || err.message).trim().split('\n').pop() : String(err);
        return { ok: false, error: msg };
    } finally {
        if (manifestDir) await fsp.rm(manifestDir, { recursive: true, force: true }).catch(() => { });
    }
}

// --- Restore ---

/** Filters the archive name to a valid name inside the folder (no path traversal). */
function isBackupName(name) {
    return typeof name === 'string' && BACKUP_NAME_RE.test(name);
}

/**
 * The archive's manifest (`launchers-launcher-saves.json`) — what it contains. Never throws: `null` on error.
 * @param {string} file @param {(cmd: string, args: string[], opts: Object) => Promise<any>} [exec]
 * @returns {Promise<{ createdAt: string, sources: Array<{ id: string, name: string, paths: string[] }> } | null>}
 */
async function readBackupManifest(file, exec = execFileAsync) {
    try {
        const { stdout } = await exec('tar', ['-xOf', file, MANIFEST_NAME], { timeout: EXEC_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 });
        const m = JSON.parse(String(stdout));
        if (!m || !Array.isArray(m.sources)) return null;
        return {
            createdAt: typeof m.createdAt === 'string' ? m.createdAt : '',
            sources: m.sources
                .filter((s) => s && typeof s.id === 'string' && Array.isArray(s.paths))
                .map((s) => ({ id: s.id, name: String(s.name || s.id), paths: s.paths.filter((p) => typeof p === 'string') })),
        };
    } catch {
        return null;
    }
}

/**
 * The paths to restore as archive member names relative to `/` — the names `tarArgs` stored (`path.resolve`: a trailing slash, `//`,
 * `..` collapsed; an older manifest kept `…/saves/` as written). Only under `home` (the emulator data), or a `.sav` file under one of
 * `romSaveRoots` (melonDS keeps its saves next to the ROMs, in folders the user configured); even a hand-crafted archive must not
 * write elsewhere.
 * @param {string[]} paths @param {string} home @param {string[]} [romSaveRoots]
 * @returns {string[]}
 */
function safeRestoreMembers(paths, home = os.homedir(), romSaveRoots = []) {
    const roots = romSaveRoots.filter((r) => typeof r === 'string' && path.isAbsolute(r)).map((r) => path.resolve(r));
    const out = [];
    for (const p of paths) {
        if (typeof p !== 'string' || !path.isAbsolute(p) || p.includes('\0')) continue;
        const r = path.resolve(p);
        const romSave = /\.sav$/i.test(r) && roots.some((root) => r.startsWith(`${root}/`));
        if (!r.startsWith(`${home}/`) && !romSave) continue;
        out.push(r.slice(1));
    }
    return out;
}

// The `tar` arguments for a restore: everything from `/`, the given members (empty = all, except the manifest). Does not restore the
// owner (`--no-same-owner`) — the user's files stay theirs.
function restoreArgs({ file, members }) {
    return ['-xf', file, '--no-same-owner', '-C', '/', ...(members.length ? members : ['--exclude', MANIFEST_NAME])];
}

/**
 * Restore from the archive. `sourceId` = one source id, or `'all'`. Never throws. `restored` = the sources written back, `skipped` = the
 * listed paths `safeRestoreMembers` refused (a partial restore is no plain success).
 * @param {Object} o
 * @param {string} o.file @param {string} o.sourceId
 * @param {{ sources: Array<{ id: string, paths: string[] }> }} o.manifest
 * @param {string} [o.home] @param {string[]} [o.romSaveRoots] see `safeRestoreMembers`
 * @param {(cmd: string, args: string[], opts: Object) => Promise<any>} [o.exec]
 * @returns {Promise<{ ok: boolean, restored?: number, skipped?: number, error?: string }>}
 */
async function restoreSaveBackup({ file, sourceId, manifest, home = os.homedir(), romSaveRoots = [], exec = execFileAsync }) {
    const chosen = sourceId === 'all' ? manifest.sources : manifest.sources.filter((s) => s.id === sourceId);
    if (!chosen.length) return { ok: false, error: 'unknown-source' };
    const perSource = chosen.map((s) => safeRestoreMembers(s.paths, home, romSaveRoots));
    const members = perSource.flat();
    if (!members.length) return { ok: false, error: 'no-safe-paths' };
    try {
        await exec('tar', restoreArgs({ file, members }), { timeout: SAVE_BACKUP_TIMEOUT_MS });
        const skipped = chosen.reduce((n, s) => n + s.paths.length, 0) - members.length;
        return { ok: true, restored: perSource.filter((m) => m.length).length, skipped };
    } catch (err) {
        const msg = err && (err.stderr || err.message) ? String(err.stderr || err.message).trim().split('\n').pop() : String(err);
        return { ok: false, error: msg };
    }
}

module.exports = {
    isBackupName, readBackupManifest, safeRestoreMembers, restoreArgs, restoreSaveBackup,
    SAVE_BACKUP_KEEP, SAVE_BACKUP_KEEP_DAYS, MANIFEST_NAME, BACKUP_NAME_RE, defaultSaveBackupDir, backupFileName, tarArgs,
    listSaveBackups, pruneSaveBackups, detectCompressor, createSaveBackup,
};
