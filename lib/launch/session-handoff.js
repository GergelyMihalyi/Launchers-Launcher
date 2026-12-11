// @ts-check
'use strict';

// The running session handed over to the NEXT run of the launcher: written when a session with a known PID starts, removed when it ends.
// A run that starts while the record is there (after a crash, a watcher restart, the safe-mode relaunch) finds the game it launched still
// running and takes the session over (`findLive` → the launch controller's `adoptRunning`) instead of covering the game. In the runtime
// folder (a tmpfs: a reboot empties it, where no PID would match anyway), `0600`. The start is stamped on the system-wide monotonic clock
// (`process.hrtime`, CLOCK_MONOTONIC: comparable across the processes of one boot, a suspend not counted), so the taken-over session
// books its whole length. Background: docs/dev/launching.md#a-crash-during-a-game

const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../fs-atomic.js');
const { readJsonSync } = require('../fs-read.js');
const { procStartTime, isSameProcess } = require('../proc/proc-stat.js');

const VERSION = 1;
const FILE = 'active-session.json';
const DIGITS = /^\d+$/;

/** @typedef {{ name?: string, cover?: string, wmMatch?: string }} HandoffMeta */
/**
 * @typedef {{ appId: string, pid: number, starttime: string, cmd: string, args: string[], meta: HandoffMeta | null, name: string | null,
 *   startedNs: string }} HandoffRecord
 */

/** The fields of a session's `meta` a taken-over session needs (its shown name, cover, window query). Pure. @param {any} meta */
function pickMeta(meta) {
    if (!meta || typeof meta !== 'object') return null;
    /** @type {Record<string, string>} */
    const out = {};
    for (const key of ['name', 'cover', 'wmMatch']) {
        if (typeof meta[key] === 'string' && meta[key]) out[key] = meta[key];
    }
    return Object.keys(out).length ? /** @type {HandoffMeta} */ (out) : null;
}

/** A stored record, validated — anything else → null. Pure. @param {any} raw @returns {HandoffRecord | null} */
function parseHandoff(raw) {
    if (!raw || typeof raw !== 'object' || raw.version !== VERSION) return null;
    const { appId, pid, starttime, cmd, args, name, startedNs } = raw;
    if (typeof appId !== 'string' || !appId || !Number.isInteger(pid) || pid <= 0) return null;
    if (typeof starttime !== 'string' || !DIGITS.test(starttime) || typeof startedNs !== 'string' || !DIGITS.test(startedNs)) return null;
    if (typeof cmd !== 'string' || !cmd || !Array.isArray(args) || !args.every((a) => typeof a === 'string')) return null;
    return { appId, pid, starttime, cmd, args, meta: pickMeta(raw.meta), name: typeof name === 'string' && name ? name : null, startedNs };
}

/**
 * @param {Object} deps
 * @param {string | null} deps.dir             the record's folder (null: no handoff)
 * @param {(msg: string) => void} deps.log
 * @param {() => bigint} [deps.hrtimeNs]        the system-wide monotonic clock (tests)
 * @param {string} [deps.procRoot]              tests
 */
function createSessionHandoff({ dir, log, hrtimeNs = () => process.hrtime.bigint(), procRoot = '/proc' }) {
    const file = dir ? path.join(dir, FILE) : null;

    /**
     * A session started — or was taken over (then with its original `startedNs`). Never throws.
     * @param {{ appId: string, pid: number, cmd: string, args: string[], meta?: any, name?: string | null, startedNs?: string | null }} s
     */
    function save({ appId, pid, cmd, args, meta, name, startedNs }) {
        if (!file || !dir || !pid) return;
        const starttime = procStartTime(pid, procRoot);
        if (!starttime) return; // already gone
        const record = {
            version: VERSION, appId, pid, starttime, cmd, args, meta: pickMeta(meta), name: name ? String(name) : null,
            startedNs: startedNs || String(hrtimeNs()),
        };
        try {
            fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
            writeFileAtomic(file, JSON.stringify(record), { mode: 0o600 });
        } catch (err) {
            log(`Session handoff: cannot write (${err.message})`);
        }
    }

    function clear() {
        if (!file) return;
        try {
            fs.rmSync(file, { force: true });
        } catch (err) {
            log(`Session handoff: cannot remove (${err.message})`);
        }
    }

    /**
     * The handed-over session if its game is still the same running process, with `elapsedMs` (its length so far); a stale record (the
     * game ended meanwhile, an invalid one) is removed. Never throws.
     * @returns {(HandoffRecord & { elapsedMs: number }) | null}
     */
    function findLive() {
        if (!file) return null;
        const raw = readJsonSync(file);
        if (raw === null) return null; // none (the usual start)
        const rec = parseHandoff(raw);
        if (!rec || !isSameProcess(rec.pid, rec.starttime, procRoot)) {
            log(`Session handoff: ${rec ? `${rec.appId} (pid ${rec.pid}) no longer runs` : 'invalid record'} — removed`);
            clear();
            return null;
        }
        const elapsedNs = hrtimeNs() - BigInt(rec.startedNs);
        return { ...rec, elapsedMs: elapsedNs > 0n ? Number(elapsedNs / 1000000n) : 0 };
    }

    return { save, clear, findLive };
}

module.exports = { pickMeta, parseHandoff, createSessionHandoff };
