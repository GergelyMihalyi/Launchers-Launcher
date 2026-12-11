// @ts-check
'use strict';

// The flatpak CLI calls: the queries (`ps` / `list` / `info`), `kill` and the streaming run of `install` / `update` — best effort, never
// throw (error → empty list / `false` / `null`). The pure parsers of their output: ./flatpak-parse.js; a Vulkan-layer extension:
// ./flatpak-vulkan-layer.js. No `electron` reference (test/contracts/require-smoke.test.js).

const { spawn } = require('child_process');
const { execFileAsync, EXEC_TIMEOUT_MS } = require('../exec.js');
const { checkParsed } = require('../host-deps/format-drift.js');
const {
    parseFlatpakSandboxes, parseFlatpakAppList, parseFlatpakInstalledApps, parseFlatpakAppVersions, parseFlatpakPermissions,
} = require('./flatpak-parse.js');

// Timeouts of the flatpak calls (values in lib/timings.js): the quick queries (`list`/`info`/`ps`) are shorter
// than the general `EXEC_TIMEOUT_MS` (catalog detection runs in parallel for every entry); every `remote-add` /
// `install` gets a limit too (the launcher install of lib/launcher-list/flatpak-installer.js its own, silence-based
// one), so a stuck `flatpak` process cannot keep the caller's "install in progress?" flag set forever.
const {
    FLATPAK_QUERY_TIMEOUT_MS, FLATPAK_REMOTE_TIMEOUT_MS, FLATPAK_INSTALL_TIMEOUT_MS,
} = require('../timings.js');

// --- Queries / actions (best effort) ---

// The raw `flatpak ps --columns=application,pid` output — `null` if the call failed. The run poller of
// `lib/launch/running.js` calls it ONCE per tick and reuses it for every launcher.
async function flatpakPsOutput() {
    try {
        const { stdout } = await execFileAsync('flatpak', ['ps', '--columns=application,pid'], { timeout: FLATPAK_QUERY_TIMEOUT_MS });
        return stdout;
    } catch (err) {
        return null;
    }
}

// The running sandbox instances (the force close of a launched flatpak app, lib/launch/force-close.js) — `[]` on error.
async function listFlatpakSandboxes() {
    try {
        const { stdout } = await execFileAsync('flatpak', ['ps', '--columns=application,pid,child-pid'], { timeout: FLATPAK_QUERY_TIMEOUT_MS });
        const rows = parseFlatpakSandboxes(stdout);
        checkParsed('flatpak-ps', stdout, rows.length);
        return rows;
    } catch (err) {
        return [];
    }
}

async function listRunningFlatpakApps() {
    const out = await flatpakPsOutput();
    return out === null ? [] : [...new Set(parseFlatpakAppList(out))].sort();
}

async function listInstalledFlatpakApps() {
    try {
        const { stdout } = await execFileAsync(
            'flatpak', ['list', '--app', '--columns=application,name'], { timeout: FLATPAK_QUERY_TIMEOUT_MS });
        const seen = new Set();
        const apps = parseFlatpakInstalledApps(stdout);
        checkParsed('flatpak-list', stdout, apps.length);
        return apps
            .filter((a) => (seen.has(a.appId) ? false : seen.add(a.appId)))
            .sort((a, b) => a.name.localeCompare(b.name));
    } catch (err) {
        return [];
    }
}

// The ids of every installed flatpak app (all installations), or `null` when that is not known: no `flatpak`, an error, a timeout, or an
// output the parser cannot read (format drift). ONE call answers "is it installed" for any number of apps — `flatpak info <id>` per app
// cost ~15 ms CPU apiece (lib/launcher-list/launcher-install-state.js). The same command as the `flatpak-list` probe.
/** @returns {Promise<Set<string>|null>} */
async function installedFlatpakAppIds() {
    try {
        const { stdout } = await execFileAsync(
            'flatpak', ['list', '--app', '--columns=application,name'], { timeout: FLATPAK_QUERY_TIMEOUT_MS });
        const apps = parseFlatpakInstalledApps(stdout);
        if (checkParsed('flatpak-list', stdout, apps.length)) return null;
        return new Set(apps.map((a) => a.appId));
    } catch (err) {
        return null;
    }
}

// The installed flatpak apps with installation + version (see `parseFlatpakAppVersions`), or `null` if the query failed.
/** @returns {Promise<{ appId: string, installation: string, version: string }[]|null>} */
async function listFlatpakAppVersions() {
    try {
        const { stdout } = await execFileAsync(
            'flatpak', ['list', '--app', '--columns=application,installation,version'], { timeout: FLATPAK_QUERY_TIMEOUT_MS });
        const apps = parseFlatpakAppVersions(stdout);
        checkParsed('flatpak-list-versions', stdout, apps.length);
        return apps;
    } catch (err) {
        return null;
    }
}

// The effective `filesystems` permissions of a flatpak app (see `parseFlatpakPermissions`), or `null` if
// the query failed (no flatpak / no such app / timeout) — the caller makes no judgement then.
/** @param {string} appId @returns {Promise<string[]|null>} */
async function readFlatpakFilesystems(appId) {
    try {
        const { stdout } = await execFileAsync(
            'flatpak', ['info', '--show-permissions', appId], { timeout: FLATPAK_QUERY_TIMEOUT_MS });
        const parsed = parseFlatpakPermissions(stdout);
        checkParsed('flatpak-permissions', stdout, parsed.sections.length);
        return parsed.filesystems;
    } catch (err) {
        return null;
    }
}

// Is a flatpak app installed (`flatpak info <appId>` exit 0).
async function flatpakAppInstalled(appId) {
    try {
        await execFileAsync('flatpak', ['info', appId], { timeout: FLATPAK_QUERY_TIMEOUT_MS });
        return true;
    } catch (err) {
        return false;
    }
}

// IMMEDIATE stop of the given flatpak app (`flatpak kill <appId>`) — the Node counterpart of
// `close_flatpak()` in `bin/tv-mode-enter.sh`. Only `flatpak kill` reliably stops a whole flatpak sandbox
// (`child.kill()` of the spawned `flatpak run` wrapper does NOT necessarily reach the app inside the
// sandbox). `false` for an app that is not running / on error.
async function killFlatpakApp(appId) {
    try {
        await execFileAsync('flatpak', ['kill', appId], { timeout: EXEC_TIMEOUT_MS });
        return true;
    } catch (err) {
        return false;
    }
}

// Streaming run of `flatpak <verb>`. NOT `execFileAsync` (that buffers the whole output and only returns
// when the process ends) — `install --user -y` writes % progress lines WHILE running (`--noninteractive` prints none at all); the
// caller's `onLine` gets its lines (source of the `flatpak-install-progress` push), hence a manual `spawn` + timer. `LC_ALL=C`:
// error message in English (parsed by `flatpakErrorLine`). Never throws — always returns `{ code, out, timedOut?, stalled?, aborted? }`
// (`code !== 0` = error; `out` = the last `OUT_TAIL_MAX` characters — the error line is at the end). `signal` (optional `AbortSignal`):
// abort → SIGTERM to flatpak (it ends the transaction; a half-pulled ostree object is cleaned up by the next run). `opts.idleMs`: also
// stop when flatpak prints nothing for this long (`stalled: true`) — for a long install, whose `timeoutMs` is only the last resort.
// `opts.spawn` is for the tests.
const OUT_TAIL_MAX = 64 * 1024;

// Whole lines out of a stream's chunks (a `\r` progress redraw ends one too): a line split across two chunks would lose its `n/m`
// operation counter, and its raw % would read as the whole app's. Each stream gets its own (its unfinished tail is its own).
/** @param {(line: string) => void} onLine */
function createLineSplitter(onLine) {
    let tail = '';
    return {
        /** @param {string} chunk */
        push(chunk) {
            const parts = (tail + chunk).split(/[\r\n]/);
            tail = parts.pop() || '';
            for (const line of parts) if (line) onLine(line);
        },
        flush() {
            if (tail) onLine(tail);
            tail = '';
        },
    };
}

/**
 * @param {string[]} args @param {((chunk: string) => void) | null} [onLine] @param {number} [timeoutMs] @param {AbortSignal} [signal]
 * @param {{ idleMs?: number, spawn?: typeof spawn }} [opts]
 * @returns {Promise<{ code: number, out: string, timedOut?: boolean, stalled?: boolean, aborted?: boolean }>}
 */
function runFlatpak(args, onLine, timeoutMs = EXEC_TIMEOUT_MS, signal = undefined, { idleMs = 0, spawn: spawnImpl = spawn } = {}) {
    return new Promise((resolve) => {
        let child;
        let out = '';
        let settled = false;
        let timer = null;
        let idleTimer = null;
        const onAbort = () => {
            out += '\n[aborted]';
            if (child) child.kill('SIGTERM');
            finish({ code: -1, out: out.trim(), aborted: true });
        };
        const finish = (result) => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            if (idleTimer) clearTimeout(idleTimer);
            if (signal) signal.removeEventListener('abort', onAbort);
            resolve(result);
        };
        if (signal && signal.aborted) {
            finish({ code: -1, out: '[aborted]', aborted: true });
            return;
        }
        try {
            child = spawnImpl('flatpak', args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, LC_ALL: 'C' } });
        } catch (err) {
            finish({ code: -1, out: err.message });
            return;
        }
        timer = setTimeout(() => {
            out += '\n[timeout] flatpak did not answer in time, aborted';
            child.kill('SIGKILL');
            finish({ code: -1, out: out.trim(), timedOut: true });
        }, timeoutMs);
        const armIdle = () => {
            if (!idleMs) return;
            if (idleTimer) clearTimeout(idleTimer);
            idleTimer = setTimeout(() => {
                out += '\n[stalled] flatpak printed nothing for too long, aborted';
                child.kill('SIGKILL');
                finish({ code: -1, out: out.trim(), stalled: true });
            }, idleMs);
        };
        armIdle();
        if (signal) signal.addEventListener('abort', onAbort);
        const splitters = [child.stdout, child.stderr].filter(Boolean).map((stream) => {
            const lines = createLineSplitter((line) => { if (onLine) onLine(line); });
            stream.on('data', (d) => {
                const s = String(d);
                out += s;
                if (out.length > OUT_TAIL_MAX) out = out.slice(-OUT_TAIL_MAX);
                armIdle();
                lines.push(s);
            });
            return lines;
        });
        child.on('error', (err) => finish({ code: -1, out: (out + '\n' + err.message).trim() }));
        child.on('close', (code) => {
            for (const lines of splitters) lines.flush();
            finish({ code: code === null ? -1 : code, out: out.trim() });
        });
    });
}

module.exports = {
    FLATPAK_QUERY_TIMEOUT_MS, FLATPAK_REMOTE_TIMEOUT_MS, FLATPAK_INSTALL_TIMEOUT_MS,
    flatpakPsOutput, listFlatpakSandboxes, listRunningFlatpakApps, listInstalledFlatpakApps, installedFlatpakAppIds,
    listFlatpakAppVersions, readFlatpakFilesystems, flatpakAppInstalled, killFlatpakApp, runFlatpak,
};
