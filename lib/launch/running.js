// @ts-check
'use strict';

// "Is this launcher already running?" — for the "● RUNNING" badge (`running-poll.js`) and the `launch-app` branch. Signal per launcher:
// native Steam `~/.steam/steam.pid`; flatpak launcher (the flatpak Steam too — its `steam.pid` is a namespace-internal PID) `flatpak ps` for
// the appid line; native binary exact name match on the process names read from /proc (`procProcessList`, the `ps -eo pid=,comm=` lines
// without a spawn). A "probe" memoizes the lookups: `flatpak ps` and the process list run ONCE per poll. The same name match tells
// which of the TV-mode close list's native names run as this user (`runningProcessNames`). No `electron` reference. Background:
// docs/dev/launching.md

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileAsync, EXEC_TIMEOUT_MS } = require('../exec.js');
const flatpak = require('../flatpak/flatpak-cli.js');
const { parseFlatpakPs, catalogAppId } = require('../flatpak/flatpak-parse.js');
const { steamClientPid, isSteamLauncher } = require('../launchers/steam-library.js');
const { listProcesses } = require('../proc/proc-table.js');

// The kernel truncates the process name (comm) to 15 characters — `pgrep -x` compares the same way.
const COMM_MAX = 15;

// The PID of the first process in `ps -eo pid=,comm=` output whose name is exactly `name` (truncated to 15 characters like the kernel's
// comm), or null. Pure.
function parseProcessList(psOutput, name) {
    const want = String(name || '').slice(0, COMM_MAX);
    if (!want) return null;
    for (const line of String(psOutput || '').split('\n')) {
        const m = line.match(/^\s*(\d+)\s+(.*?)\s*$/);
        if (m && m[2] === want) return parseInt(m[1], 10);
    }
    return null;
}

// The same `<pid> <comm>` lines `ps -o pid=,comm=` prints, read from /proc directly — the kernel's own comm (a stable ABI, the field
// `ps` prints) without a process spawn: `ps` cost ~22 ms CPU a call, this read ~3-5 ms (measured 2026-12-08), and the "● RUNNING" poller
// calls it every round. A zombie / dead process is left out (`ps` printed it as `<comm> <defunct>`, which never matched a name either).
// `uid`: only that user's processes (the owner of `/proc/<pid>`). /proc unreadable → null. `procRoot` for tests.
/** @param {number} [uid] @param {string} [procRoot] @returns {string|null} */
function procProcessList(uid, procRoot = '/proc') {
    const list = listProcesses({ procRoot, uid });
    if (!list) return null;
    return list.filter((p) => p.state !== 'Z' && p.state !== 'X').map((p) => `${p.pid} ${p.comm.replace(/\n/g, '?')}`).join('\n');
}

// `pid comm` lines — every process, or (`uid`) only that user's: from /proc, `ps` only as a fallback.
/** @param {number} [uid] */
async function processListOutput(uid) {
    const fromProc = procProcessList(uid);
    if (fromProc !== null) return fromProc;
    const who = uid === undefined ? ['-e'] : ['-u', String(uid)];
    try {
        const { stdout } = await execFileAsync('ps', [...who, '-o', 'pid=,comm='], { timeout: EXEC_TIMEOUT_MS });
        return stdout;
    } catch (err) {
        return null;
    }
}

// Which of `names` run as this user right now (exact, 15-char comm match — what bin/tv-mode-enter.sh's `pkill -u <uid> -x` would hit).
// `ps` failing → none.
/** @param {string[]} names @param {number} [uid] @returns {Promise<string[]>} */
async function runningProcessNames(names, uid = process.getuid ? process.getuid() : undefined) {
    const list = Array.isArray(names) ? names : [];
    if (!list.length) return [];
    const out = await processListOutput(uid);
    return out === null ? [] : list.filter((n) => parseProcessList(out, n) !== null);
}

const readProcEnviron = (pid) => fs.readFileSync(`/proc/${pid}/environ`, 'utf8');

// The env of a running process (its `/proc/<pid>/environ`, same user) as a map. Unreadable / gone / no pid → null. `readEnviron` for tests.
/** @param {number|null} pid @param {(pid: number) => string} [readEnviron] @returns {Record<string, string>|null} */
function processEnvOf(pid, readEnviron = readProcEnviron) {
    if (!pid) return null;
    let text;
    try { text = readEnviron(pid); } catch { return null; }
    /** @type {Record<string, string>} */
    const env = {};
    for (const entry of String(text).split('\0')) {
        const eq = entry.indexOf('=');
        if (eq > 0) env[entry.slice(0, eq)] = entry.slice(eq + 1);
    }
    return env;
}

// Does a running process already carry every `env` entry — a launcher started earlier with the same generated env needs no restart.
// Unreadable / gone → false. `readEnviron` for tests.
/** @param {number|null} pid @param {Record<string, string>} env @param {(pid: number) => string} [readEnviron] */
function processEnvHas(pid, env, readEnviron = readProcEnviron) {
    const want = Object.entries(env || {});
    if (!want.length) return false;
    const have = processEnvOf(pid, readEnviron);
    return !!have && want.every(([k, v]) => have[k] === v);
}

// Memoized external commands of one query round (lazy: only what is needed runs).
function createProbe() {
    /** @type {Promise<string|null> | null} */
    let ps = null;
    /** @type {Promise<string|null> | null} */
    let procs = null;
    return {
        flatpakPs: () => ps || (ps = flatpak.flatpakPsOutput()),
        processList: () => procs || (procs = processListOutput()),
    };
}

// Is a launcher running right now — `{ running, pid }`. Best effort: any error → "not running".
// `probe` is optional (shared when checking several launchers in one round).
async function isLauncherRunning(launcher, homeDir = os.homedir(), probe = createProbe()) {
    if (!launcher) return { running: false, pid: null };

    if (isSteamLauncher(launcher) && launcher.cmd !== 'flatpak') {
        const pid = steamClientPid(homeDir);
        return { running: pid !== null, pid };
    }

    let pid = null;
    if (launcher.cmd === 'flatpak') {
        const out = await probe.flatpakPs();
        pid = out === null ? null : parseFlatpakPs(out, catalogAppId(launcher));
    } else {
        const out = await probe.processList();
        pid = out === null ? null : parseProcessList(out, path.basename(launcher.cmd));
    }
    return { running: pid !== null, pid };
}

// The running ones among the given launchers — `Map<launcherId, { pid }>`.
async function detectRunningLaunchers(launchers, homeDir = os.homedir()) {
    const probe = createProbe();
    const found = new Map();
    await Promise.all((launchers || []).map(async (l) => {
        const r = await isLauncherRunning(l, homeDir, probe);
        if (r.running) found.set(l.id, { pid: r.pid });
    }));
    return found;
}

module.exports = {
    parseProcessList, procProcessList, createProbe, isLauncherRunning, detectRunningLaunchers, processEnvHas, processEnvOf,
    runningProcessNames,
};
