// @ts-check
'use strict';

// A launched native program runs in its OWN systemd user scope (`systemd-run --user --scope`), not in the launcher's cgroup — the
// watcher's unit (`KillMode=control-group`): stopping or restarting that unit, or systemd-oomd picking it, would take every game (and a
// Steam / Heroic client the launcher started) down with it. A scope execs the program in place: the same PID, process group, args and
// env — the child's events, the cancel and the PS + Select force close are unchanged. Flatpak apps get their own scope from flatpak.
// The capability is probed once (`probe()`); until it answers, and where it is missing (no systemd-run / user manager), the plain spawn.
// Background: docs/dev/launching.md#the-launch-scope

const { checkParsed } = require('../host-deps/format-drift.js');
const { resolveOnPath } = require('../command-path.js');

// `--expand-environment=no`: since systemd 254 systemd-run expands `$VAR` in the command line — a `$` in a ROM path must reach the
// program as is. An older systemd-run never expanded, and does not know the flag.
const EXPAND_FLAG_SINCE = 254;
// The desktop app-scope naming convention, `app-<launcher>-<app id>-<random>.scope` (a `-` inside a field is `\x2d`).
const UNIT_PREFIX = 'app-launchers\\x2dlauncher';
const UNIT_ID_MAX = 80;

/** `systemd 262 (262.4-1.fc45)` → 262; any other text → null. @param {string} stdout */
function parseSystemdVersion(stdout) {
    const m = /^systemd (\d+)\b/m.exec(String(stdout || ''));
    return m ? Number(m[1]) : null;
}

/** The scope flags for a systemd version. @param {number} version */
function scopeFlags(version) {
    return ['--user', '--scope', '--quiet', '--collect', ...(version >= EXPAND_FLAG_SINCE ? ['--expand-environment=no'] : [])];
}

/**
 * A readable, valid unit name: the app id's characters outside [A-Za-z0-9_.:] become `_` (a `-` too — it separates the fields).
 * @param {string} appId @param {string} suffix unique per launch
 */
function scopeUnitName(appId, suffix) {
    const id = String(appId || '').replace(/[^A-Za-z0-9_.:]/g, '_').slice(0, UNIT_ID_MAX) || 'app';
    return `${UNIT_PREFIX}-${id}-${suffix}.scope`;
}

/**
 * The spawn of a launch: in a scope — or as is for a flatpak (its own scope), without a probed capability, and for a program that is
 * not found (the plain spawn keeps its own ENOENT / EACCES error for the user; systemd-run would only exit with 1).
 * @param {{ appId: string, cmd: string, args: string[], envPath?: string }} launch
 * @param {string[] | null} flags `scopeFlags()` of the probed systemd; null = no scope
 * @param {string} suffix unique per launch
 * @returns {{ cmd: string, args: string[], unit: string | null }}
 */
function scopedSpawn({ appId, cmd, args, envPath }, flags, suffix) {
    const exe = flags && cmd !== 'flatpak' ? resolveOnPath(cmd, envPath) : null;
    if (!flags || !exe) return { cmd, args, unit: null };
    const unit = scopeUnitName(appId, suffix);
    return { cmd: 'systemd-run', args: [...flags, `--unit=${unit}`, '--', exe, ...args], unit };
}

/**
 * @param {Object} deps
 * @param {(cmd: string, args: string[], opts: { timeout: number, env: NodeJS.ProcessEnv }) => Promise<{ stdout: string }>} deps.execFileAsync
 * @param {() => NodeJS.ProcessEnv} deps.env the launched child's env (the probe runs systemd-run the way a launch does)
 * @param {(msg: string) => void} deps.log
 * @param {number} deps.timeoutMs
 */
function createLaunchScope({ execFileAsync, env, log, timeoutMs }) {
    /** @type {string[] | null} */
    let flags = null;
    let launches = 0;

    // `systemd-run --version` (→ the flags), then one real, empty scope with those flags (the user manager answers). Never rejects.
    async function probe() {
        try {
            const { stdout } = await execFileAsync('systemd-run', ['--version'], { timeout: timeoutMs, env: env() });
            const version = parseSystemdVersion(stdout);
            checkParsed('systemd-run-version', stdout, version ? 1 : 0);
            if (!version) {
                log('Launch scope: off — unknown systemd-run version');
                return;
            }
            const candidate = scopeFlags(version);
            await execFileAsync('systemd-run', [...candidate, '--', 'true'], { timeout: timeoutMs, env: env() });
            flags = candidate;
            log(`Launch scope: on (systemd ${version})`);
        } catch (err) {
            log(`Launch scope: off — ${String((err && err.message) || err).split('\n')[0]}`);
        }
    }

    /** @param {{ appId: string, cmd: string, args: string[], envPath?: string }} launch */
    function wrap(launch) {
        return scopedSpawn(launch, flags, `${process.pid}_${++launches}`);
    }

    return { probe, wrap };
}

module.exports = { parseSystemdVersion, scopeFlags, scopeUnitName, scopedSpawn, createLaunchScope };
