// @ts-check
'use strict';

// RetroArch's OWN per-game bookkeeping — its runtime logs (`<logs>/<core name>/<ROM name>.lrtl` per core, `<logs>/<ROM name>.lrtl`
// aggregated): the details view's `native` row (`nativePlay`) and the real times of the recently played list. Background:
// docs/dev/launchers/retroarch.md#own-playtime-bookkeeping

const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { cfgValue } = require('../emu-config/ini-text.js');
const { resolveConfigDir } = require('../emu-config/config-dir.js');
const { labelFromPath } = require('./retroarch-history.js');

const RUNTIME_RE = /^(\d+):(\d{1,2}):(\d{1,2})$/;
const LAST_PLAYED_RE = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/;

/**
 * One `.lrtl` file: `runtime` "H:MM:SS" (the hours unbounded), `last_played` "YYYY-MM-DD HH:MM:SS" in LOCAL time. Not a log / no
 * usable field → null. Pure.
 * @param {string} text
 * @returns {{ runtimeMs: number, lastPlayedAt: number | null } | null}
 */
function parseRuntimeLog(text) {
    let data;
    try { data = JSON.parse(String(text)); } catch { return null; }
    if (!data || typeof data !== 'object') return null;
    const rt = RUNTIME_RE.exec(String(data.runtime || '').trim());
    const runtimeMs = rt ? ((Number(rt[1]) * 60 + Number(rt[2])) * 60 + Number(rt[3])) * 1000 : 0;
    const lp = LAST_PLAYED_RE.exec(String(data.last_played || '').trim());
    const at = lp ? new Date(+lp[1], +lp[2] - 1, +lp[3], +lp[4], +lp[5], +lp[6]).getTime() : NaN;
    const lastPlayedAt = at > 0 ? at : null;
    if (!(runtimeMs > 0) && !lastPlayedAt) return null;
    return { runtimeMs, lastPlayedAt };
}

/**
 * The runtime log folder: `runtime_log_directory`, empty / `default` → `<playlist_directory>/logs` (RetroArch's own fallback).
 * @param {string} configRoot @param {string} cfgText @param {string} [homeDir]
 */
function runtimeLogDir(configRoot, cfgText, homeDir = os.homedir()) {
    const playlists = resolveConfigDir(cfgValue(cfgText, 'playlist_directory'), configRoot, path.join(configRoot, 'playlists'), homeDir);
    return resolveConfigDir(cfgValue(cfgText, 'runtime_log_directory'), configRoot, path.join(playlists, 'logs'), homeDir);
}

const readText = (f) => fsp.readFile(f, 'utf8').catch(() => '');

/**
 * The playtime of one ROM (`path` of its playlist entry; `<archive>.zip#<member>` → the member's name, as RetroArch names the log). The
 * per-core logs are summed over every core folder (the same file name under two cores = the same ROM played with both); the aggregated
 * log holds the same sessions once more if both switches are on → the larger of the two. Last played: the newest. Nothing → null.
 * Never throws.
 * @param {string} configRoot @param {unknown} romPath @param {string} [homeDir]
 * @returns {Promise<{ playtimeMs: number, lastPlayedAt: number | null, label: string } | null>}
 */
async function readRetroarchPlaytime(configRoot, romPath, homeDir = os.homedir()) {
    const name = typeof romPath === 'string' ? labelFromPath(romPath) : null;
    if (!configRoot || !name) return null;
    const dir = runtimeLogDir(configRoot, await readText(path.join(configRoot, 'retroarch.cfg')), homeDir);
    const file = `${name}.lrtl`;
    let cores = [];
    try {
        cores = (await fsp.readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
        return null;
    }
    const [aggregate, ...perCore] = await Promise.all([
        readText(path.join(dir, file)), ...cores.map((core) => readText(path.join(dir, core, file))),
    ].map((p) => p.then((t) => (t ? parseRuntimeLog(t) : null))));
    const logs = perCore.filter(Boolean);
    if (!aggregate && !logs.length) return null;
    const perCoreMs = logs.reduce((sum, l) => sum + l.runtimeMs, 0);
    const lasts = [aggregate, ...logs].map((l) => l && l.lastPlayedAt).filter((x) => x > 0);
    return {
        playtimeMs: Math.max(perCoreMs, aggregate ? aggregate.runtimeMs : 0),
        lastPlayedAt: lasts.length ? Math.max(...lasts) : null,
        label: 'RetroArch',
    };
}

/**
 * The newest `last_played` of each ROM name (`labelFromPath`) over the per-core and the aggregated logs — the times of the recently played
 * list (lib/launchers/retroarch-recent.js). Sync, like the history read it serves: one `readdir` per log folder (the logs folder + its core
 * folders), only the asked names' files read. A name without a log is missing from the map. Never throws.
 * @param {string} configRoot @param {(string | null)[]} names @param {string} [homeDir]
 * @returns {Map<string, number>}
 */
function readLastPlayedSync(configRoot, names, homeDir = os.homedir()) {
    /** @type {Map<string, number>} */
    const out = new Map();
    const wanted = new Set(names.filter(Boolean).map((n) => `${n}.lrtl`));
    if (!configRoot || !wanted.size) return out;
    let cfgText = '';
    try { cfgText = fs.readFileSync(path.join(configRoot, 'retroarch.cfg'), 'utf8'); } catch { /* RetroArch's defaults */ }
    const dir = runtimeLogDir(configRoot, cfgText, homeDir);
    const list = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
    const top = list(dir);
    const folders = [{ folder: dir, files: top }, ...top.filter((e) => e.isDirectory()).map((e) => ({
        folder: path.join(dir, e.name), files: list(path.join(dir, e.name)),
    }))];
    for (const { folder, files } of folders) {
        for (const f of files) {
            if (!f.isFile() || !wanted.has(f.name)) continue;
            let log = null;
            try { log = parseRuntimeLog(fs.readFileSync(path.join(folder, f.name), 'utf8')); } catch { /* unreadable */ }
            const name = f.name.slice(0, -'.lrtl'.length);
            const prev = out.get(name);
            if (log && log.lastPlayedAt && !(prev !== undefined && prev >= log.lastPlayedAt)) out.set(name, log.lastPlayedAt);
        }
    }
    return out;
}

module.exports = { parseRuntimeLog, runtimeLogDir, readRetroarchPlaytime, readLastPlayedSync };
