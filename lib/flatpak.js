// @ts-check
'use strict';

// Flatpak helpers in ONE place. The pure parsers (`parse*`, `flatpakErrorLine`, `flatpakRunAppId`, `catalogAppId`)
// do no I/O and are testable; the rest is best effort — never throws, error → empty list / `false` / `null` (one exception:
// `createVulkanLayerExtension().branchFor`, whose caller tells "query failed" from "no branch").
// No `electron` reference (test/contracts/require-smoke.test.js).

const { spawn } = require('child_process');
const { execFileAsync, EXEC_TIMEOUT_MS } = require('./exec.js');
const { checkParsed } = require('./host-deps/format-drift.js');

// Timeouts of the flatpak calls (values in lib/timings.js): the quick queries (`list`/`info`/`ps`) are shorter
// than the general `EXEC_TIMEOUT_MS` (catalog detection runs in parallel for every entry); every `remote-add` /
// `install` gets a limit too (the launcher install of lib/launcher-list/flatpak-installer.js its own, silence-based
// one), so a stuck `flatpak` process cannot keep the caller's "install in progress?" flag set forever.
const {
    FLATPAK_QUERY_TIMEOUT_MS, FLATPAK_REMOTE_TIMEOUT_MS, FLATPAK_INSTALL_TIMEOUT_MS,
} = require('./timings.js');

// --- Pure parsers ---

// The appid from a `flatpak run <appId> …` argument list (the item after `run`), or `null` if there is
// no `run` / nothing after it.
/** @param {unknown} args @returns {string|null} */
function flatpakRunAppId(args) {
    if (!Array.isArray(args)) return null;
    const i = args.indexOf('run');
    return i >= 0 && typeof args[i + 1] === 'string' && args[i + 1] ? args[i + 1] : null;
}

// The app id of a catalog/launcher entry: the arg after `run`, or (no `run`) the last arg. Known limit:
// an option between `run` and the appid (`--branch=…`) would take the appid's place — the catalog has none.
/** @param {{ args?: string[] } | null | undefined} entry */
function catalogAppId(entry) {
    const args = (entry && entry.args) || [];
    return args[args.indexOf('run') + 1] || args[args.length - 1];
}

// The PID of an appid (the wrapper process) from `flatpak ps --columns=application,pid`, or null.
// Locale-independent, tab-separated.
function parseFlatpakPs(psOutput, appId) {
    for (const line of String(psOutput || '').trim().split('\n')) {
        const parts = line.trim().split(/\s+/);
        if (parts[0] === appId) {
            const pid = parseInt(parts[1], 10);
            if (pid) return pid;
        }
    }
    return null;
}

// `flatpak ps --columns=application,pid,child-pid` output → [{ appId, pid, childPid }] — one row per running
// sandbox instance. `pid` = the outer `bwrap` (= the process of a foreground `flatpak run`, which execs bwrap),
// `childPid` = the sandbox's init (the inner `bwrap`, pid 1 of the namespace); the app itself runs UNDER it, with
// host-visible PIDs. Tab-separated, locale-independent; rows without numeric PIDs (header / junk) are skipped.
/** @param {unknown} psOutput @returns {{ appId: string, pid: number, childPid: number }[]} */
function parseFlatpakSandboxes(psOutput) {
    const out = [];
    for (const line of String(psOutput || '').trim().split('\n')) {
        const [appId, pid, childPid] = line.trim().split(/\s+/);
        const p = Number(pid);
        const c = Number(childPid);
        if (appId && appId.includes('.') && Number.isInteger(p) && p > 0 && Number.isInteger(c) && c > 0) {
            out.push({ appId, pid: p, childPid: c });
        }
    }
    return out;
}

// The appids of the CURRENTLY running flatpak apps from `flatpak ps --columns=application` (one appid
// per line). Only lines containing `.` (an appid is always reverse DNS).
function parseFlatpakAppList(psOutput) {
    return String(psOutput || '').trim().split('\n')
        .map((l) => l.trim().split(/\s+/)[0])
        .filter((id) => id && id.includes('.'));
}

// `flatpak list --app --columns=application,name` output → [{ appId, name }] (flatpak app browsing).
// Tab-separated, locale-independent; lines without `.` (header / junk) are skipped.
function parseFlatpakInstalledApps(listOutput) {
    return String(listOutput || '').trim().split('\n')
        .map((line) => {
            const [appId, ...rest] = line.trim().split('\t');
            return { appId: (appId || '').trim(), name: rest.join(' ').trim() };
        })
        .filter((a) => a.appId.includes('.'))
        .map((a) => ({ appId: a.appId, name: a.name || a.appId }));
}

// `flatpak list --app --columns=application,installation,version` output → [{ appId, installation, version }] (the background
// launcher update, lib/update/app-updates.js: which installation to update an app in + the version before/after). Tab-separated,
// locale-independent; lines without `.` (header / junk) are skipped; a missing version is `''`.
/** @param {unknown} listOutput @returns {{ appId: string, installation: string, version: string }[]} */
function parseFlatpakAppVersions(listOutput) {
    return String(listOutput || '').trim().split('\n')
        .map((line) => {
            const [appId, installation, version] = line.split('\t').map((c) => (c || '').trim());
            return { appId: appId || '', installation: installation || '', version: version || '' };
        })
        .filter((a) => a.appId.includes('.') && a.installation);
}

// The line of a `flatpak install` output to show as the error: flatpak writes the real reason into the
// `error:` (LC_ALL=C) / `hiba:` line; if there is none, the last non-empty line. The `error:`/`hiba:`
// prefix is cut, max 300 chars.
function flatpakErrorLine(out) {
    const lines = String(out || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const errLine = [...lines].reverse().find((l) =>
        /^(error|hiba)[:\s]/i.test(l) || /not found|nothing matches|no such|failed|denied|nem található/i.test(l));
    return (errLine || lines[lines.length - 1] || '').replace(/^(error|hiba):\s*/i, '').slice(0, 300);
}

// `flatpak info --show-permissions <appId>` output (the effective permissions WITH the overrides, keyfile
// form: `[Context]` + `filesystems=host:ro;~/Games;!home;`) → `{ sections, filesystems }`. The section
// headers are needed for the format-drift signal (empty output = no permissions, which is legit; non-empty
// output without a section = changed format). Unknown lines are skipped.
/** @param {unknown} text @returns {{ sections: string[], filesystems: string[] }} */
function parseFlatpakPermissions(text) {
    const sections = [];
    const filesystems = [];
    let current = '';
    for (const raw of String(text || '').split(/\r?\n/)) {
        const line = raw.trim();
        const head = /^\[(.+)\]$/.exec(line);
        if (head) { current = head[1]; sections.push(current); continue; }
        if (current !== 'Context') continue;
        const m = /^filesystems\s*=\s*(.*)$/.exec(line);
        if (m) filesystems.push(...m[1].split(';').map((f) => f.trim()).filter(Boolean));
    }
    return { sections, filesystems };
}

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
// caller's `onLine` gets the chunks (source of the `flatpak-install-progress` push), hence a manual `spawn` + timer. `LC_ALL=C`:
// error message in English (parsed by `flatpakErrorLine`). Never throws — always returns `{ code, out, timedOut?, stalled?, aborted? }`
// (`code !== 0` = error; `out` = the last `OUT_TAIL_MAX` characters — the error line is at the end). `signal` (optional `AbortSignal`):
// abort → SIGTERM to flatpak (it ends the transaction; a half-pulled ostree object is cleaned up by the next run). `opts.idleMs`: also
// stop when flatpak prints nothing for this long (`stalled: true`) — for a long install, whose `timeoutMs` is only the last resort.
// `opts.spawn` is for the tests.
const OUT_TAIL_MAX = 64 * 1024;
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
        const onData = (d) => {
            const s = String(d);
            out += s;
            if (out.length > OUT_TAIL_MAX) out = out.slice(-OUT_TAIL_MAX);
            armIdle();
            if (onLine) onLine(s);
        };
        if (child.stdout) child.stdout.on('data', onData);
        if (child.stderr) child.stderr.on('data', onData);
        child.on('error', (err) => finish({ code: -1, out: (out + '\n' + err.message).trim() }));
        child.on('close', (code) => finish({ code: code === null ? -1 : code, out: out.trim() }));
    });
}

// --- Vulkan-layer extensions (lsfg-vk, MangoHud) ---

const VULKAN_LAYER_POINT = 'org.freedesktop.Platform.VulkanLayer';
const LAYER_QUERY_OPTS = { timeout: FLATPAK_QUERY_TIMEOUT_MS, env: { ...process.env, LC_ALL: 'C' } };

/**
 * The branch of the `org.freedesktop.Platform.VulkanLayer` extension point from a runtime's `flatpak info --show-metadata` output
 * (`version = 25.08`, or the first of `versions = a;b`), else `null`. Spacing around `=` varies between runtimes.
 * @param {string} metadata
 * @returns {string|null}
 */
function parseVulkanLayerBranch(metadata) {
    let inSection = false;
    for (const raw of String(metadata).split('\n')) {
        const line = raw.trim();
        if (line.startsWith('[')) { inSection = line === `[Extension ${VULKAN_LAYER_POINT}]`; continue; }
        if (!inSection) continue;
        const m = /^versions?\s*=\s*([^;\s]+)/.exec(line);
        if (m) return m[1];
    }
    return null;
}

/** `checkParsed`-friendly form (an array: 1 item if the branch was found). @param {string} metadata */
function parseVulkanLayerBranches(metadata) {
    const b = parseVulkanLayerBranch(metadata);
    return b ? [b] : [];
}

/** A sane flatpak branch (`25.08`, `6.10`, `stable`) — it goes into a `flatpak install` argument. @param {unknown} v */
function isFlatpakBranch(v) {
    return typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(v);
}

/**
 * One Vulkan-layer extension (`org.freedesktop.Platform.VulkanLayer.<name>`) for flatpak apps: the branch an app's RUNTIME expects
 * (read from the runtime's metadata — a KDE 6.10 runtime wants 25.08, not its own version), whether it is installed, and its
 * `flatpak install --user`. Background: docs/dev/frame-gen.md#flatpak
 * @param {Object} deps
 * @param {string} deps.extension the full extension id
 * @param {string} deps.tag the log prefix (`frame-gen`, `mangohud`)
 * @param {(file: string, args: string[], opts?: any) => Promise<{ stdout: string }>} [deps.exec]
 * @param {typeof runFlatpak} [deps.run]
 * @param {(msg: string) => void} [deps.log]
 */
function createVulkanLayerExtension({ extension, tag, exec = execFileAsync, run = runFlatpak, log = () => {} }) {
    /** @param {string} branch */
    const ref = (branch) => `${extension}//${branch}`;

    /** The VulkanLayer branch the app's runtime expects, or `null` (unknown runtime). THROWS when a query fails. @param {string} appId */
    async function branchFor(appId) {
        const { stdout: runtime } = await exec('flatpak', ['info', '--show-runtime', appId], LAYER_QUERY_OPTS);
        const runtimeRef = String(runtime).trim();
        if (!runtimeRef) return null;
        const { stdout } = await exec('flatpak', ['info', '--show-metadata', runtimeRef], LAYER_QUERY_OPTS);
        const branches = parseVulkanLayerBranches(stdout);
        checkParsed('flatpak-runtime-metadata', stdout, branches.length);
        return branches[0] || null;
    }

    /** Is the extension installed on the branch (user OR system installation). @param {string} branch */
    async function installed(branch) {
        try {
            await exec('flatpak', ['info', ref(branch)], LAYER_QUERY_OPTS);
            return true;
        } catch (err) {
            return false;
        }
    }

    /**
     * `flatpak install --user` of the extension on the branch (the flathub --user remote is added first, idempotent).
     * @param {string} branch
     * @returns {Promise<{ ok: boolean, error?: string }>}
     */
    async function install(branch) {
        if (!isFlatpakBranch(branch)) return { ok: false, error: 'invalid branch' };
        log(`[${tag}] installing ${ref(branch)}`);
        await run(['remote-add', '--user', '--if-not-exists', 'flathub', 'https://dl.flathub.org/repo/flathub.flatpakrepo'], null, FLATPAK_REMOTE_TIMEOUT_MS);
        const res = await run(['install', '--user', '--noninteractive', 'flathub', ref(branch)], null, FLATPAK_INSTALL_TIMEOUT_MS);
        if (res.code === 0) {
            log(`[${tag}] installed ${ref(branch)}`);
            return { ok: true };
        }
        const error = res.timedOut ? 'timeout' : (flatpakErrorLine(res.out) || `exit code ${res.code}`);
        log(`[${tag}] install FAILED: ${ref(branch)} — ${error}`);
        return { ok: false, error };
    }

    return { ref, branchFor, installed, install };
}

module.exports = {
    FLATPAK_QUERY_TIMEOUT_MS, FLATPAK_REMOTE_TIMEOUT_MS, FLATPAK_INSTALL_TIMEOUT_MS,
    flatpakRunAppId, catalogAppId, parseFlatpakPs, parseFlatpakSandboxes, parseFlatpakAppList, parseFlatpakInstalledApps,
    parseFlatpakPermissions, parseFlatpakAppVersions, listFlatpakAppVersions, readFlatpakFilesystems, flatpakErrorLine, flatpakPsOutput, listFlatpakSandboxes, listRunningFlatpakApps,
    listInstalledFlatpakApps,
    flatpakAppInstalled, killFlatpakApp, runFlatpak,
    parseVulkanLayerBranch, parseVulkanLayerBranches, isFlatpakBranch, createVulkanLayerExtension,
};
