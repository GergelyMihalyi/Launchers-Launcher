// @ts-check
'use strict';

// The background update of the RPCS3 AppImage (a native updater of lib/update/app-updates.js). RPCS3's own update API gives the
// latest Linux build (download URL + size + sha256); when the local AppImage's sha256 differs from it, the new one is downloaded NEXT
// to the old one, verified (size + sha256 + AppImage header), and swapped in with one atomic rename (the previous one stays as a
// hard-linked `.launchers-launcher.bak`). RPCS3's own "check for updates at startup" question is turned off in its GUI settings
// (`[Meta] checkUpdateStart=false`), so a launch never stops at an update dialog. Only an AppImage the user can write is touched —
// a distro package / flatpak RPCS3 is left to its own update path. Background: docs/dev/install-update.md#background-launcher-updates

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { downloadFileDetailed } = require('../net.js');
const { writeFileAtomic } = require('../fs-atomic.js');
const { readConfigValue, writeConfigValue } = require('../emu-config/emulator-config-edit.js');
const { APP_UPDATE_DOWNLOAD_TIMEOUT_MS } = require('../timings.js');

const API_URL = 'https://update.rpcs3.net/';
// The API's download links point to RPCS3's release repo on GitHub — anything else is refused (the sha256 comes from the same answer).
const DOWNLOAD_PREFIX = 'https://github.com/RPCS3/';
const MAX_APPIMAGE_BYTES = 512 * 1024 * 1024;
const API_MAX_BYTES = 1024 * 1024;
/** @type {import('../emu-config/emulator-config-edit.js').ConfigWhere} */
const STARTUP_CHECK = { format: 'ini', section: 'Meta', key: 'checkUpdateStart' };
const BACKUP_SUFFIX = '.launchers-launcher.bak';

// --- Pure ---

/** The build in the first line of `RPCS3.log` (`RPCS3 v0.0.42-19990-41f0ecc1 Alpha | master`), or null. @param {unknown} text */
function parseRpcs3LogVersion(text) {
    const m = /RPCS3 v(\d+\.\d+\.\d+-\d+)-([0-9a-f]{7,40})\b/.exec(String(text || ''));
    return m ? { version: m[1], commit: m[2] } : null;
}

/** The update-API query of a build (an unknown commit still gets `latest_build`). @param {string} commit */
function updateApiUrl(commit) {
    return `${API_URL}?api=v3&c=${encodeURIComponent(commit || '0')}&os_type=linux&os_arch=x64`;
}

/** One `*_build` node → `{ version, url, size, sha256 }`, or null when it is malformed / not from the expected place. @param {any} node */
function parseBuild(node) {
    const linux = node && node.linux;
    if (!linux || typeof node.version !== 'string') return null;
    const { download: url, size, checksum } = linux;
    if (typeof url !== 'string' || !url.startsWith(DOWNLOAD_PREFIX) || !url.endsWith('.AppImage')) return null;
    if (!Number.isInteger(size) || size <= 0 || size > MAX_APPIMAGE_BYTES) return null;
    if (typeof checksum !== 'string' || !/^[0-9a-f]{64}$/i.test(checksum)) return null;
    return { version: node.version, url, size, sha256: checksum.toLowerCase() };
}

/**
 * The update-API answer → `{ ok: true, latest, current }` (`current` = the queried build, null if unknown) or `{ ok: false, error }`.
 * @param {unknown} text
 */
function parseUpdateResponse(text) {
    let data;
    try { data = JSON.parse(String(text)); } catch { return { ok: false, error: 'bad json' }; }
    const latest = parseBuild(data && data.latest_build);
    if (!latest) return { ok: false, error: `no usable latest_build (return_code ${data && data.return_code})` };
    return { ok: true, latest, current: parseBuild(data.current_build) };
}

/** Is it an AppImage: ELF magic + the `AI\x02` (type 2) marker at offset 8. @param {Buffer} buf */
function isAppImageHeader(buf) {
    return buf.length >= 11 && buf[0] === 0x7f && buf.toString('latin1', 1, 4) === 'ELF'
        && buf[8] === 0x41 && buf[9] === 0x49 && buf[10] === 0x02;
}

/**
 * RPCS3's GUI settings with the startup update question off → `{ text, changed }`. QSettings writes `key=value` — kept in that style.
 * @param {string} text
 */
function disableStartupCheck(text) {
    if (readConfigValue(text, STARTUP_CHECK) === 'false') return { text, changed: false };
    const next = writeConfigValue(text, STARTUP_CHECK, 'false').replace(/^checkUpdateStart = false$/m, 'checkUpdateStart=false');
    return { text: next, changed: true };
}

/** `cmd` → its absolute path: as is when absolute, else the first executable on `envPath`; null when none. */
function resolveOnPath(cmd, envPath = process.env.PATH || '') {
    if (!cmd) return null;
    if (path.isAbsolute(cmd)) return cmd;
    for (const dir of envPath.split(path.delimiter).filter(Boolean)) {
        const p = path.join(dir, cmd);
        try { fs.accessSync(p, fs.constants.X_OK); if (fs.statSync(p).isFile()) return p; } catch { /* next */ }
    }
    return null;
}

// --- I/O ---

/** sha256 hex of a file (streamed). @param {string} file @returns {Promise<string>} */
function sha256File(file) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        fs.createReadStream(file).on('error', reject).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('hex')));
    });
}

async function readHead(file, n) {
    const fh = await fsp.open(file, 'r');
    try {
        const buf = Buffer.alloc(n);
        const { bytesRead } = await fh.read(buf, 0, n, 0);
        return buf.subarray(0, bytesRead);
    } finally { await fh.close(); }
}

/**
 * @param {Object} deps
 * @param {((msg: string) => void) & { warn: (msg: string) => void }} deps.log
 * @param {typeof downloadFileDetailed} [deps.download] for tests
 * @param {string} [deps.home] for tests (`~/.config/rpcs3`, `~/.cache/rpcs3`)
 * @param {string} [deps.envPath] for tests
 */
function createRpcs3Updater(deps) {
    const { log } = deps;
    const download = deps.download || downloadFileDetailed;
    const home = () => deps.home || os.homedir();
    const guiIni = () => path.join(home(), '.config', 'rpcs3', 'GuiConfigs', 'CurrentSettings.ini');
    const logFile = () => path.join(home(), '.cache', 'rpcs3', 'RPCS3.log');

    async function turnOffStartupQuestion() {
        try {
            const text = await fsp.readFile(guiIni(), 'utf8');
            const res = disableStartupCheck(text);
            if (!res.changed) return;
            await writeFileAtomic(guiIni(), res.text);
            log('[app-update] rpcs3: the startup update question is turned off (checkUpdateStart=false)');
        } catch (err) {
            if (err.code !== 'ENOENT') log.warn(`[app-update] rpcs3: GUI settings not edited: ${err.message}`);
        }
    }

    async function fetchJson(url, signal) {
        const tmp = path.join(os.tmpdir(), `launchers-launcher-rpcs3-api-${process.pid}.json`);
        try {
            const res = await download(url, tmp, { timeoutMs: APP_UPDATE_DOWNLOAD_TIMEOUT_MS, maxBytes: API_MAX_BYTES, signal });
            return res.ok ? await fsp.readFile(tmp, 'utf8') : null;
        } finally { fsp.unlink(tmp).catch(() => {}); }
    }

    /**
     * @param {{ launcher: any, signal: AbortSignal, isRunning: () => Promise<boolean> }} ctx
     * @returns {Promise<{ status: string, from?: string, to?: string, reason?: string }>}
     */
    async function run({ launcher, signal, isRunning }) {
        const found = resolveOnPath(launcher.cmd, deps.envPath);
        if (!found) return { status: 'skipped', reason: 'not-found' };
        const exe = await fsp.realpath(found).catch(() => found);
        try {
            if (!isAppImageHeader(await readHead(exe, 16))) return { status: 'skipped', reason: 'not-appimage' };
            await fsp.access(exe, fs.constants.W_OK);
            await fsp.access(path.dirname(exe), fs.constants.W_OK);
        } catch {
            return { status: 'skipped', reason: 'not-writable' };
        }
        // RPCS3 rewrites its GUI settings on exit — edit them only while it is closed.
        if (await isRunning()) return { status: 'skipped', reason: 'running' };
        await turnOffStartupQuestion();

        const logged = parseRpcs3LogVersion(await fsp.readFile(logFile(), 'utf8').catch(() => ''));
        const body = await fetchJson(updateApiUrl(logged ? logged.commit : ''), signal);
        if (signal.aborted) return { status: 'cancelled' };
        if (body === null) return { status: 'failed', reason: 'offline' };
        const api = parseUpdateResponse(body);
        if (!api.ok) return { status: 'failed', reason: api.error };
        const localSha = await sha256File(exe);
        const { latest, current } = api;
        if (localSha === latest.sha256) return { status: 'up-to-date', to: latest.version };
        const from = current && current.sha256 === localSha ? current.version : (logged ? logged.version : '');

        const tmp = `${exe}.launchers-launcher-download`;
        try {
            const res = await download(latest.url, tmp, {
                timeoutMs: APP_UPDATE_DOWNLOAD_TIMEOUT_MS, maxBytes: latest.size + 1, signal,
            });
            if (signal.aborted) return { status: 'cancelled' };
            if (!res.ok) return { status: 'failed', reason: `download (HTTP ${res.status || 'none'})` };
            const st = await fsp.stat(tmp);
            if (st.size !== latest.size) return { status: 'failed', reason: `size ${st.size} ≠ ${latest.size}` };
            if (await sha256File(tmp) !== latest.sha256) return { status: 'failed', reason: 'sha256 mismatch' };
            if (!isAppImageHeader(await readHead(tmp, 16))) return { status: 'failed', reason: 'not an AppImage' };
            if (await isRunning()) return { status: 'skipped', reason: 'running' }; // started meanwhile
            await fsp.chmod(tmp, (await fsp.stat(exe)).mode & 0o777);
            await fsp.rm(`${exe}${BACKUP_SUFFIX}`, { force: true });
            await fsp.link(exe, `${exe}${BACKUP_SUFFIX}`).catch(() => {}); // a backup is nice to have, not required
            await fsp.rename(tmp, exe);
            log(`[app-update] rpcs3: ${from || '?'} → ${latest.version} (${exe})`);
            return { status: 'updated', from, to: latest.version };
        } catch (err) {
            return { status: 'failed', reason: err.message };
        } finally {
            fsp.rm(tmp, { force: true }).catch(() => {});
        }
    }

    return { run };
}

module.exports = {
    createRpcs3Updater, parseRpcs3LogVersion, updateApiUrl, parseUpdateResponse, isAppImageHeader, disableStartupCheck, resolveOnPath,
    STARTUP_CHECK, BACKUP_SUFFIX,
};
