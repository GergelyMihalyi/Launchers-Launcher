// @ts-check
'use strict';

// Installing lsfg-vk 2.x for the user, without sudo: the PINNED release tarball (version + sha256 in `LSFG_VK_RELEASE`) is downloaded,
// verified, its entry list checked (only `bin/`, `lib/`, `share/` — no absolute path, no `..`), then unpacked into `~/.local` exactly as
// the upstream docs describe. Plus the leftover 1.x layer: a user-local copy is deleted directly, a distro package is removed with the
// package manager behind the polkit password dialog (lib/host-deps/host-packages.js). A new upstream release = a new version + sha256
// here (verified by hand). Background: docs/dev/frame-gen.md#the-setup-wizard

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileAsync } = require('../exec.js');
const { downloadFileDetailed } = require('../net.js');
const { LSFG_DOWNLOAD_TIMEOUT_MS, LSFG_EXTRACT_TIMEOUT_MS, HOST_PACKAGE_INSTALL_TIMEOUT_MS } = require('../timings.js');
const { implicitLayerDirs } = require('./lsfg-vk.js');
const hostPackages = require('../host-deps/host-packages.js');

/** The lsfg-vk release the launcher installs (checked by hand: `sha256sum` of the file from builds.lsfg-vk.dev, 2026-12-03). */
const LSFG_VK_RELEASE = Object.freeze({
    version: '2.0.0',
    url: 'https://builds.lsfg-vk.dev/lsfg-vk-2.0.0.tar.xz',
    sha256: '08bdbdf373a111022df87dac7aa87e3b564bb841f961552e3ca85fea12b5aa74',
    maxBytes: 32 * 1024 * 1024,
});

/** The 1.x layer's manifest (2.x renamed it to `VkLayer_LSFGVK_…`). */
const LEGACY_MANIFEST = 'VkLayer_LS_frame_generation.json';
const ARCHIVE_TOP_DIRS = new Set(['bin', 'lib', 'share']);

/**
 * The files of a `tar -tf` listing, or the first bad entry. Only relative paths under `bin/`, `lib/`, `share/` (a leading `./` is
 * fine), never `..`. Directory entries (trailing `/`) are not files. Pure.
 * @param {string} listing
 * @returns {{ ok: true, files: string[] } | { ok: false, bad: string }}
 */
function checkArchiveEntries(listing) {
    const files = [];
    for (const raw of String(listing).split('\n')) {
        const entry = raw.trim();
        if (!entry || entry === './' || entry === '.') continue;
        const rel = entry.replace(/^\.\//, '');
        const parts = rel.split('/').filter(Boolean);
        if (entry.startsWith('/') || parts.includes('..') || !ARCHIVE_TOP_DIRS.has(parts[0])) return { ok: false, bad: entry };
        if (!rel.endsWith('/') && parts.length > 1) files.push(parts.join('/'));
    }
    return files.length ? { ok: true, files } : { ok: false, bad: '(empty)' };
}

/**
 * The folders the unpack would write into that the user cannot write (the nearest EXISTING folder of each file's target). On this
 * machine `~/.local/lib` once belonged to a foreign UID — tar would fail halfway.
 * @param {string[]} files @param {string} prefix
 * @param {{ exists?: (p: string) => boolean, writable?: (p: string) => boolean }} [io]
 */
function unwritableDirs(files, prefix, io = {}) {
    const exists = io.exists || ((p) => fs.existsSync(p));
    const writable = io.writable || ((p) => { try { fs.accessSync(p, fs.constants.W_OK); return true; } catch { return false; } });
    const bad = new Set();
    for (const f of files) {
        const target = path.join(prefix, f);
        if (exists(target) && !writable(target)) { bad.add(target); continue; }
        let dir = path.dirname(target);
        while (!exists(dir) && dir !== path.dirname(dir)) dir = path.dirname(dir);
        if (!writable(dir)) bad.add(dir);
    }
    return [...bad];
}

/** sha256 hex of a file. @param {string} file */
function sha256File(file) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        fs.createReadStream(file).on('error', reject).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('hex')));
    });
}

/**
 * The leftover 1.x layer manifests: `user` (under the home folder — the launcher deletes it) or `system` (a package to remove).
 * @param {{ home?: string, exists?: (p: string) => boolean }} [opts]
 * @returns {Array<{ manifest: string, scope: 'user'|'system' }>}
 */
function findLegacyLayers(opts = {}) {
    const home = opts.home || os.homedir();
    const exists = opts.exists || ((p) => fs.existsSync(p));
    return implicitLayerDirs(home)
        .map((dir) => path.join(dir, LEGACY_MANIFEST))
        .filter((m) => exists(m))
        .map((manifest) => ({ manifest, scope: manifest.startsWith(home + path.sep) ? 'user' : 'system' }));
}

/** The `library_path` of a layer manifest, resolved next to it (relative path) — `null` when unreadable. @param {string} manifest */
function manifestLibrary(manifest, readFile = (p) => fs.readFileSync(p, 'utf8')) {
    try {
        const lib = JSON.parse(readFile(manifest)).layer.library_path;
        if (typeof lib !== 'string' || !lib) return null;
        return path.isAbsolute(lib) || lib.includes('/') ? path.resolve(path.dirname(manifest), lib) : null;
    } catch {
        return null;
    }
}

/**
 * @param {Object} deps
 * @param {(msg: string) => void} deps.log
 * @param {string} [deps.prefix] the unpack target (default `~/.local`)
 * @param {string} [deps.cacheDir] where the tarball is downloaded to
 * @param {typeof downloadFileDetailed} [deps.download] for tests
 * @param {(cmd: string, args: string[], opts: Object) => Promise<{ stdout: string }>} [deps.exec] for tests
 * @param {typeof hostPackages} [deps.packages] for tests
 * @param {string} [deps.osReleasePath] for tests
 * @param {{ version: string, url: string, sha256: string, maxBytes: number }} [deps.release] for tests
 */
function createLsfgInstaller(deps) {
    const {
        log, prefix = path.join(os.homedir(), '.local'),
        cacheDir = path.join(os.homedir(), '.cache', 'launchers-launcher'),
        download = downloadFileDetailed, exec = execFileAsync, packages = hostPackages, osReleasePath, release = LSFG_VK_RELEASE,
    } = deps;

    /** `{ ok, version }` or `{ ok: false, error: 'download'|'checksum'|'archive'|'not-writable'|'extract', dirs? }`. Never throws. */
    async function install() {
        const rel = release;
        const file = path.join(cacheDir, `lsfg-vk-${rel.version}.tar.xz`);
        try {
            fs.mkdirSync(cacheDir, { recursive: true });
            const dl = await download(rel.url, file, { timeoutMs: LSFG_DOWNLOAD_TIMEOUT_MS, maxBytes: rel.maxBytes });
            if (!dl.ok) { log(`[frame-gen] lsfg-vk download failed (HTTP ${dl.status})`); return { ok: false, error: 'download' }; }
            const sum = await sha256File(file);
            if (sum !== rel.sha256) { log(`[frame-gen] lsfg-vk checksum mismatch: ${sum}`); return { ok: false, error: 'checksum' }; }
            const { stdout } = await exec('tar', ['-tJf', file], { timeout: LSFG_EXTRACT_TIMEOUT_MS });
            const entries = checkArchiveEntries(stdout);
            if ('bad' in entries) { log(`[frame-gen] lsfg-vk archive rejected: ${entries.bad}`); return { ok: false, error: 'archive' }; }
            const dirs = unwritableDirs(entries.files, prefix);
            if (dirs.length) { log(`[frame-gen] lsfg-vk: not writable: ${dirs.join(', ')}`); return { ok: false, error: 'not-writable', dirs }; }
            fs.mkdirSync(prefix, { recursive: true });
            await exec('tar', ['-xJf', file, '-C', prefix, '--no-same-owner', '--no-overwrite-dir'], { timeout: LSFG_EXTRACT_TIMEOUT_MS });
            log(`[frame-gen] lsfg-vk ${rel.version} installed into ${prefix}`);
            return { ok: true, version: rel.version };
        } catch (err) {
            log(`[frame-gen] lsfg-vk install error: ${err && err.message ? err.message.split('\n')[0] : err}`);
            return { ok: false, error: 'extract' };
        } finally {
            try { fs.rmSync(file, { force: true }); } catch { /* best effort */ }
        }
    }

    /** The packages owning the system-wide 1.x manifests (only names containing "lsfg" — never a driver package by accident). */
    async function legacyPackages(legacy) {
        const distro = packages.detectDistro(packages.readOsRelease(osReleasePath));
        const names = new Set();
        for (const l of legacy.filter((x) => x.scope === 'system')) {
            const q = packages.ownerQuery(distro, l.manifest);
            if (!q) continue;
            try {
                const { stdout } = await exec(q.cmd, q.args, { timeout: LSFG_EXTRACT_TIMEOUT_MS, env: { ...process.env, LC_ALL: 'C' } });
                const name = packages.parseOwner(distro, stdout);
                if (name && /lsfg/i.test(name)) names.add(name);
            } catch {
                // not owned by any package (copied by hand) → the wizard shows the path
            }
        }
        return { distro, names: [...names] };
    }

    /**
     * Removes the 1.x layer: user-local files directly (the manifest + the library it names, only under the home folder), the system
     * package with the package manager (polkit asks for the password — the caller pauses the foreground guard). `{ ok, removed, manual }`.
     */
    async function removeLegacy(legacy) {
        const removed = [];
        for (const l of legacy.filter((x) => x.scope === 'user')) {
            const lib = manifestLibrary(l.manifest);
            for (const f of [l.manifest, lib]) {
                if (!f || !f.startsWith(os.homedir() + path.sep)) continue;
                try { fs.rmSync(f, { force: true }); removed.push(f); } catch (err) { log(`[frame-gen] cannot delete ${f}: ${err.message}`); }
            }
        }
        const system = legacy.filter((x) => x.scope === 'system');
        if (!system.length) return { ok: true, removed, manual: [] };
        const { distro, names } = await legacyPackages(legacy);
        if (!names.length) return { ok: false, removed, manual: system.map((x) => x.manifest) };
        const [hasPkcon, hasPkexec] = await Promise.all([packages.hasCommand('pkcon'), packages.hasCommand('pkexec')]);
        const plan = packages.removeCommand(distro, names, { hasPkcon, hasPkexec });
        if (!plan) return { ok: false, removed, manual: system.map((x) => x.manifest) };
        log(`[frame-gen] removing lsfg-vk 1.x (${plan.installer}): ${names.join(' ')}`);
        try {
            await exec(plan.cmd, plan.args, { timeout: HOST_PACKAGE_INSTALL_TIMEOUT_MS, env: { ...process.env, LC_ALL: 'C' } });
        } catch (err) {
            log(`[frame-gen] ${plan.installer} error: ${err && err.message ? err.message.split('\n')[0] : err}`);
        }
        const left = system.filter((x) => fs.existsSync(x.manifest)).map((x) => x.manifest);
        return { ok: !left.length, removed: [...removed, ...names], manual: left };
    }

    return { install, removeLegacy, legacyPackages };
}

module.exports = {
    LSFG_VK_RELEASE, LEGACY_MANIFEST, checkArchiveEntries, unwritableDirs, findLegacyLayers, manifestLibrary, createLsfgInstaller,
};
