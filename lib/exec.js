// @ts-check
'use strict';

// Shared helper infrastructure for every external command (pactl / kscreen-doctor / cec-ctl /
// bluetoothctl): the counted `execFileAsync`, timeouts, the session env, error logging. No `BrowserWindow` reference.

const { execFile } = require('child_process');
const { promisify } = require('util');
const path = require('path');
const os = require('os');
const timings = require('./timings.js');
const { pickOzonePlatform } = require('./startup/ozone-platform.js');
const { runtimeDir } = require('./xdg.js');

const rawExecFileAsync = promisify(execFile);

// Spawn accounting (docs/dev/infrastructure.md#process-execution-and-logging): every `execFileAsync` call is counted per command —
// Diagnostics → Version and the hourly `[resources]` log line (lib/log/resource-log.js) show what the launcher keeps spawning. For these
// multi-tool commands the first argument (a bare subcommand word) is part of the key: `flatpak ps` and `flatpak info` cost differently.
const SUBCOMMAND_TOOLS = new Set(['flatpak', 'pactl', 'bluetoothctl', 'git', 'gsettings', 'nmcli', 'npm', 'systemctl', 'xdg-mime']);
// A runaway set of distinct keys (a command named after a file) stays bounded: the rest is counted under one key.
const EXEC_STATS_MAX_KEYS = 200;
const EXEC_STATS_OTHER = '(other)';
const execCounts = new Map();
let execTotal = 0;
const execCountSince = Date.now(); // shown as a time of day
const execCountStartedAt = performance.now(); // the elapsed time: monotonic

/** The counting key of a call: the command's basename (+ its subcommand for `SUBCOMMAND_TOOLS`). @param {unknown} file @param {unknown} args */
function execCommandKey(file, args) {
    const base = path.basename(String(file));
    const sub = Array.isArray(args) ? args[0] : undefined;
    return SUBCOMMAND_TOOLS.has(base) && typeof sub === 'string' && /^[a-z][a-z0-9-]{0,23}$/.test(sub) ? `${base} ${sub}` : base;
}

function countExec(file, args) {
    let key = execCommandKey(file, args);
    if (!execCounts.has(key) && execCounts.size >= EXEC_STATS_MAX_KEYS) key = EXEC_STATS_OTHER;
    execCounts.set(key, (execCounts.get(key) || 0) + 1);
    execTotal++;
}

// The same function as `promisify(execFile)`, counted: it returns the very promise Node's promisified `execFile` made, so the result
// (`{ stdout, stderr }`), the rejection (`err.code` / `.killed` / `.signal` / `.stdout` / `.stderr`) and the promise's `.child` are untouched.
const callRawExecFile = /** @type {(...args: any[]) => Promise<any>} */ (rawExecFileAsync);
function countedExecFileAsync(file, ...rest) {
    countExec(file, rest[0]);
    return callRawExecFile(file, ...rest);
}
const execFileAsync = /** @type {typeof rawExecFileAsync} */ (/** @type {unknown} */ (countedExecFileAsync));

/**
 * The spawn counts since the process started (`since`, epoch ms; `elapsedMs` until now): `commands` sorted by count, the most frequent first.
 * @returns {{ total: number, since: number, elapsedMs: number, commands: Array<{ cmd: string, count: number }> }}
 */
function getExecStats() {
    const commands = [...execCounts].map(([cmd, count]) => ({ cmd, count }))
        .sort((a, b) => b.count - a.count || a.cmd.localeCompare(b.cmd));
    return { total: execTotal, since: execCountSince, elapsedMs: Math.max(0, performance.now() - execCountStartedAt), commands };
}

// The launcher often starts as a systemd --user service with a minimal PATH (no `~/.local/bin`) — in production this broke native
// launchers installed into `~/.local/bin` (RPCS3 AppImage: `spawn rpcs3 ENOENT`) and the `which`-based detection. Hence a one-off,
// process-wide PATH extension at module load; it affects every `execFileAsync`/`spawn` call.
const localBin = path.join(os.homedir(), '.local', 'bin');
if (!(process.env.PATH || '').split(path.delimiter).includes(localBin)) {
    process.env.PATH = process.env.PATH ? `${localBin}${path.delimiter}${process.env.PATH}` : localBin;
}

// Uniform timeout for every external command (value in lib/timings.js). Without it a stuck helper
// process causes a forever-hanging ipcMain.handle -> the UI is stuck on "LOADING..." with no way out.
const { EXEC_TIMEOUT_MS } = timings;

// LC_ALL=C: pactl prints field names in the system language (e.g. Hungarian "Név:"/"Leírás:"); this forces
// English output for parsing, regardless of the locale.
const PACTL_OPTS = { env: { ...process.env, LC_ALL: 'C' }, timeout: EXEC_TIMEOUT_MS };

// The KDE Plasma / Wayland profile of the target PC — ONLY used when the real session variable is
// missing (under the systemd/udev-triggered watcher the Wayland/D-Bus env is sometimes empty).
const DESKTOP_ENV_FALLBACK = {
    display: ':0',
    waylandDisplay: 'wayland-0',
    desktop: 'KDE',
};

// The session env needed by external commands / the spawned game. `full: false` — the minimal Wayland/DBus trio; `full: true` — with
// the extras needed to spawn a game. Every field comes from the real `process.env`, the fallback ONLY fills in what is missing. The
// session-type fallback is `platform` (default: `lib/startup/ozone-platform.js`); on X11 `WAYLAND_DISPLAY` is not filled in (it would lure SDL3 to Wayland).
/** @param {{ full?: boolean, platform?: 'wayland' | 'x11' }} [opts] */
function sessionEnv({ full = false, platform } = {}) {
    // Explicit `platform` → no scan (callers/tests that name it get the plain `wayland-0` fallback); otherwise the picker also
    // reports a Wayland socket found under another name (`wayland-1`).
    const picked = platform ? null : pickOzonePlatform();
    const plat = platform || (picked ? picked.platform : 'wayland');
    /** @type {NodeJS.ProcessEnv} */
    const base = {
        ...process.env,
        DISPLAY: process.env.DISPLAY || DESKTOP_ENV_FALLBACK.display,
        XDG_RUNTIME_DIR: runtimeDir(),
    };
    const waylandDisplay = process.env.WAYLAND_DISPLAY
        || (plat === 'wayland' ? ((picked && picked.waylandDisplay) || DESKTOP_ENV_FALLBACK.waylandDisplay) : undefined);
    if (waylandDisplay) base.WAYLAND_DISPLAY = waylandDisplay;
    if (!full) return base;
    const sessionType = ['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE || '')
        ? process.env.XDG_SESSION_TYPE : plat;
    return {
        ...base,
        DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,
        XDG_SESSION_TYPE: sessionType,
        XDG_CURRENT_DESKTOP: process.env.XDG_CURRENT_DESKTOP || DESKTOP_ENV_FALLBACK.desktop,
        XDG_SESSION_DESKTOP: process.env.XDG_SESSION_DESKTOP || DESKTOP_ENV_FALLBACK.desktop,
        XAUTHORITY: process.env.XAUTHORITY,
    };
}

// A load-time snapshot for the display backends (lib/output/displays-kde.js / -gnome.js) — no socket scan per call.
const SESSION_ENV = sessionEnv();

// A successful BT connect usually returns within ~1 s; for an unreachable device BlueZ's internal
// "page timeout" makes it fail by itself after ~5 s. The longer timeout (lib/timings.js
// `BT_CONNECT_TIMEOUT_MS`) is only a safety net against a rarer (e.g. "connection busy") hang.
const BT_TIMEOUT_OPTS = { timeout: timings.BT_CONNECT_TIMEOUT_MS };

// Clear the losing (not expired) timer once the race is decided — otherwise every call would leave a
// useless timer alive for up to `ms`.
function withTimeout(promise, ms, label) {
    let timer = null;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timeout`)), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Uniform error logging for best-effort `catch` branches: `logError(log, 'audio.applyStartupSink', err)`
// -> `log('audio.applyStartupSink: <message>')`. No-op for a falsy `log` (some `lib/*` functions take an
// optional `log` — then the caller asked for no logging). Pure parse fallbacks (`return null`) stay silent.
function logError(log, context, err) {
    if (typeof log !== 'function') return;
    const msg = err && err.message ? err.message : String(err);
    const emit = typeof log.error === 'function' ? log.error : log;
    emit(`${context}: ${msg}`);
}

// A logger that is always callable from an optional `log` parameter: function → itself; anything else
// (missing / `undefined`) → silent no-op. The best-effort `lib/*` functions (displays / audio / bluetooth /
// tv-mode / startup-outputs) take an optional `log`.
/**
 * @param {unknown} log
 * @returns {(msg: string) => void}
 */
function toLogger(log) {
    return typeof log === 'function' ? /** @type {(msg: string) => void} */ (log) : () => {};
}

module.exports = {
    execFileAsync, EXEC_TIMEOUT_MS, PACTL_OPTS, SESSION_ENV, sessionEnv, BT_TIMEOUT_OPTS,
    withTimeout, logError, toLogger, getExecStats, execCommandKey,
};
