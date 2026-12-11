// @ts-check
'use strict';

// The pure parsers of the flatpak CLI's output and of a launcher's `flatpak run` arguments — no I/O, never throw (junk / empty input →
// an empty result, so `checkParsed` at the call site raises the format-drift alert). The calls themselves: ./flatpak-cli.js.

const { flatpakAppId } = require('../validate.js');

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
// Tab-separated, locale-independent; a line whose first column is not a valid app id (header / junk / another command's output) is
// skipped — so a changed format parses to nothing and `checkParsed` raises the alert (test/tools/host-output-robustness.test.js).
function parseFlatpakInstalledApps(listOutput) {
    return String(listOutput || '').trim().split('\n')
        .map((line) => {
            const [appId, ...rest] = line.trim().split('\t');
            return { appId: (appId || '').trim(), name: rest.join(' ').trim() };
        })
        .filter((a) => flatpakAppId(a.appId))
        .map((a) => ({ appId: a.appId, name: a.name || a.appId }));
}

// `flatpak list --app --columns=application,installation,version` output → [{ appId, installation, version }] (the background
// launcher update, lib/update/app-updates.js: which installation to update an app in + the version before/after). Tab-separated,
// locale-independent; a line whose first column is not a valid app id (header / junk) is skipped; a missing version is `''`.
/** @param {unknown} listOutput @returns {{ appId: string, installation: string, version: string }[]} */
function parseFlatpakAppVersions(listOutput) {
    return String(listOutput || '').trim().split('\n')
        .map((line) => {
            const [appId, installation, version] = line.split('\t').map((c) => (c || '').trim());
            return { appId: appId || '', installation: installation || '', version: version || '' };
        })
        .filter((a) => flatpakAppId(a.appId) && a.installation);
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

module.exports = {
    flatpakRunAppId, catalogAppId, parseFlatpakPs, parseFlatpakSandboxes, parseFlatpakAppList, parseFlatpakInstalledApps,
    parseFlatpakAppVersions, flatpakErrorLine, parseFlatpakPermissions,
};
