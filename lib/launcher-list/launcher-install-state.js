// @ts-check
'use strict';

// Whether the program of every ADDED launcher is still on the machine: one removed outside the launcher gets `missing: true` in the
// launcher payload ("Not installed" on its tile + the fix rows of its launcher menu). Background:
// docs/dev/launchers/README.md#install-state-of-the-added-launchers

const { resolveOnPath } = require('../command-path.js');
const { flatpakRunAppId } = require('../flatpak/flatpak-parse.js');
const { installedFlatpakAppIds } = require('../flatpak/flatpak-cli.js');
const { LAUNCHER_INSTALL_RECHECK_MS } = require('../timings.js');
const { createSingleFlight } = require('../single-flight.js');

/** @typedef {{ kind: 'flatpak', appId: string } | { kind: 'command', cmd: string }} InstallProbe */

// What to check, from the launcher's OWN `cmd`/`args` (what a launch spawns — so a catalog, a custom, a native, an AppImage and a manually
// set launcher are all checked the same way): a flatpak's app id, or the command (a name on PATH or an absolute path). Null = nothing to
// check (no command / a `flatpak` call without a recognisable app id). Pure.
/** @param {{ cmd?: any, args?: any } | null | undefined} l @returns {InstallProbe|null} */
function installProbeOf(l) {
    const cmd = l && typeof l.cmd === 'string' ? l.cmd.trim() : '';
    if (!cmd) return null;
    if (cmd === 'flatpak') {
        const appId = flatpakRunAppId(l.args);
        return appId && !appId.startsWith('-') ? { kind: 'flatpak', appId } : null;
    }
    return { kind: 'command', cmd };
}

/** @param {InstallProbe} p */
function probeKey(p) {
    return p.kind === 'flatpak' ? `flatpak:${p.appId}` : `cmd:${p.cmd}`;
}

/** @param {InstallProbe} p */
function probeLabel(p) {
    return p.kind === 'flatpak' ? `flatpak ${p.appId}` : p.cmd;
}

// The probe of ONE check round: every flatpak target is answered from a single `flatpak list --app` (memoized for the round — ~13 ms
// for all of them, where a `flatpak info <id>` each cost ~15 ms apiece: 12 flatpaks ≈ 170 ms CPU at every return from a game, measured
// 2026-12-08); a command target by a PATH lookup (`resolveOnPath`, no `which` spawn). A list that is not known (`null`: an error, a timeout, format drift) answers `null` for every
// flatpak, so a failing query never marks a launcher.
/**
 * @param {{ resolve?: typeof resolveOnPath, flatpakApps?: () => Promise<Set<string>|null> }} [deps] tests
 * @returns {(p: InstallProbe) => Promise<boolean|null>}
 */
function createProbeRound({ resolve = resolveOnPath, flatpakApps = installedFlatpakAppIds } = {}) {
    /** @type {Promise<Set<string>|null>|null} */
    let apps = null;
    return async (p) => {
        if (p.kind === 'command') return resolve(p.cmd) !== null;
        const set = await (apps || (apps = flatpakApps().catch(() => null)));
        return set === null ? null : set.has(p.appId);
    };
}

/**
 * @param {object} deps
 * @param {() => Array<{ id: string, cmd?: string, args?: string[] }>} deps.getLaunchers the added launchers
 * @param {(channel: string, payload?: any) => void} deps.sendToRenderer
 * @param {() => any} deps.launchersPayload the launcher payload (it goes through `decorate`)
 * @param {(msg: string) => void} deps.log
 * @param {() => (p: InstallProbe) => Promise<boolean|null>} [deps.newProbeRound] a fresh probe per check round (`createProbeRound`; tests)
 * @param {() => number} [deps.now] monotonic clock (tests)
 * @param {number} [deps.recheckMs]
 */
function createLauncherInstallState({
    getLaunchers, sendToRenderer, launchersPayload, log, newProbeRound = createProbeRound, now = () => performance.now(),
    recheckMs = LAUNCHER_INSTALL_RECHECK_MS,
}) {
    // The answer per probe target (`probeKey`) — a variant switch / a new path is a new target, so it is checked on its own.
    /** @type {Map<string, boolean|null>} */
    const known = new Map();
    const flights = createSingleFlight();
    let lastFullAt = -Infinity;
    // The missing launcher ids of the last payload (`decorate`) — what the renderer has; a check pushes only when it differs.
    let sentSig = '';

    /** @param {{ cmd?: any, args?: any }} l */
    function isMissing(l) {
        const p = installProbeOf(l);
        return !!p && known.get(probeKey(p)) === false;
    }

    /** @param {Array<{ id: string, cmd?: any, args?: any }>} list */
    function missingSig(list) {
        return list.filter(isMissing).map((l) => l.id).sort().join(',');
    }

    /** @param {InstallProbe} spec @param {(spec: InstallProbe) => Promise<boolean|null>} probe this round's probe */
    function check(spec, probe) {
        const key = probeKey(spec);
        return flights.run(key, () => probe(spec).catch(() => null).then((state) => {
            const prev = known.get(key);
            known.set(key, state);
            if (state === false && prev !== false) log(`[launcher] not installed: ${probeLabel(spec)}`);
            if (state === true && prev === false) log(`[launcher] installed again: ${probeLabel(spec)}`);
        }));
    }

    // Checks the added launchers' programs — `force`: every one, `onlyKey`: that target, otherwise the ones not checked yet — and pushes
    // the payload (`running-changed`: the tiles redraw without a toast) when the set of missing launchers changed. Never rejects.
    /** @param {{ force?: boolean, onlyKey?: string|null }} [opts] */
    async function refresh({ force = false, onlyKey = null } = {}) {
        try {
            /** @type {Map<string, InstallProbe>} */
            const targets = new Map();
            for (const l of getLaunchers()) {
                const p = installProbeOf(l);
                if (!p) continue;
                const key = probeKey(p);
                if (onlyKey ? key === onlyKey : (force || !known.has(key))) targets.set(key, p);
            }
            if (!targets.size) return;
            const probe = newProbeRound();
            await Promise.all([...targets.values()].map((p) => check(p, probe)));
            if (missingSig(getLaunchers()) !== sentSig) sendToRenderer('running-changed', launchersPayload());
        } catch (err) {
            log(`[launcher] install check error: ${err.message}`);
        }
    }

    return {
        // The payload's `missing: true` (only for a sure "not there"); a launcher not checked yet (new / switched) starts its check.
        /** @template {{ id: string, cmd?: any, args?: any }} T @param {T[]} list @returns {Array<T & { missing?: true }>} */
        decorate(list) {
            sentSig = missingSig(list);
            const unchecked = list.some((l) => {
                const p = installProbeOf(l);
                return !!p && !known.has(probeKey(p)) && !flights.has(probeKey(p));
            });
            if (unchecked) refresh();
            return list.map((l) => (isMissing(l) ? { ...l, missing: /** @type {true} */ (true) } : l));
        },
        refresh,
        // The launcher window is shown again (also at startup): a full recheck, at most once per `recheckMs`.
        refreshIfStale() {
            const t = now();
            if (t - lastFullAt < recheckMs) return;
            lastFullAt = t;
            refresh({ force: true });
        },
        // A launch failed at once (spawn error / quick exit, lib/launch/launch-controller.js): its program is checked again.
        /** @param {string} cmd @param {string[]} args */
        recheckTarget(cmd, args) {
            const p = installProbeOf({ cmd, args });
            if (p) refresh({ onlyKey: probeKey(p) });
        },
    };
}

module.exports = { installProbeOf, createProbeRound, createLauncherInstallState };
