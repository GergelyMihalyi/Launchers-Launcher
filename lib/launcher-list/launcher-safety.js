// @ts-check
'use strict';

// What a launcher may RUN — the security gate of the renderer-supplied launcher payloads: the launcher schema + accent check, the
// `add-launcher` payload classifier (`checkLauncherPayload`) and the manual native executable check (`checkLauncherExecutable`,
// `findLauncherExecutables`, + the `u+x` of a picked, downloaded AppImage). A new launcher-adding shape is allowed HERE, never around it.
// Pure except those fs helpers. Part of the `lib/launcher-list/` facade (launcher-list.js re-exports it as `launchersLib`).

const fs = require('fs');
const path = require('path');
const { isUserIconUrl } = require('../apps/app-icons.js');
const { nativeCmdsOf, nativeArgsOf } = require('./launcher-variants.js');

function isValidLauncher(obj) {
    return obj && typeof obj === 'object'
        && typeof obj.id === 'string' && obj.id
        && typeof obj.name === 'string' && obj.name
        && typeof obj.cmd === 'string' && obj.cmd
        && Array.isArray(obj.args) && obj.args.every((a) => typeof a === 'string');
}

// Optional per-launcher accent color: if present it must be `#rrggbb` — otherwise it is ignored
// (best effort, like hint/icon).
const ACCENT_RE = /^#[0-9a-f]{6}$/i;
function isAccentColor(v) {
    return typeof v === 'string' && ACCENT_RE.test(v);
}

// Strict check of the `add-launcher` object payload (security): the renderer's `{ cmd, args }` runs via `spawn`, so three shapes
// are accepted: `flatpak` (`flatpak run <appid> [args]`, no flatpak option between `run` and the appid), `native` (the `nativeCmd`
// of a catalog entry) and `custom` (a plain command name/absolute path, NOT a shell/interpreter/wrapper — `bash`, `python`, `env`,
// `sudo`, a tool that runs a command from its arguments, a terminal —; the caller checks it exists with `which`). Hand edits of `config.json` are deliberately NOT filtered.
// Background: docs/dev/config-keys.md#launchers
const FLATPAK_APP_ID_RE = /^[A-Za-z_][A-Za-z0-9_-]*(?:\.[A-Za-z_][A-Za-z0-9_-]*){2,}$/;
const CUSTOM_CMD_RE = /^(?:[A-Za-z0-9][A-Za-z0-9._+-]*|\/[A-Za-z0-9._+\/ -]+)$/;
// The renderer generates `custom-<≤60 char slug>[-N]` / `flatpak-<appid-slug>` ids — leave plenty of room.
const LAUNCHER_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/;
const ICON_PATH_RE = /^assets\/icons\/[A-Za-z0-9._-]+\.(?:png|svg)$/;
const FORBIDDEN_CUSTOM_CMDS = new Set([
    'sh', 'bash', 'dash', 'zsh', 'fish', 'ksh', 'mksh', 'csh', 'tcsh', 'busybox',
    'env', 'sudo', 'doas', 'pkexec', 'su', 'runuser', 'setsid', 'nohup', 'nice', 'ionice',
    'timeout', 'stdbuf', 'xargs', 'script', 'systemd-run', 'flatpak-spawn', 'exec', 'eval',
    'node', 'nodejs', 'deno', 'bun', 'npx', 'perl', 'ruby', 'php', 'luajit', 'tclsh', 'wish',
    'awk', 'gawk', 'mawk', 'nawk', 'expect', 'ssh', 'curl', 'wget', 'nc', 'ncat', 'socat',
    // tools that run a command given in their arguments (`find -exec`, `tar --checkpoint-action=exec=`, `git -c core.pager=`, `gdb -ex`)
    'find', 'tar', 'git', 'gdb', 'lldb', 'strace', 'ltrace', 'valgrind', 'watch', 'flock', 'chrt', 'taskset', 'unshare', 'nsenter',
    'firejail', 'bwrap', 'dbus-run-session', 'dbus-launch', 'xdg-open', 'gio', 'kstart', 'kstart5', 'kioclient', 'kioclient5',
    // wrappers that exec their arguments (`mangohud bash -c …`), a D-Bus client (a transient unit), `sed`'s `e` command, `flatpak` by
    // path (only the exact `flatpak run <appid>` form is allowed, above)
    'mangohud', 'gamemoderun', 'gamescope', 'systemd-cat', 'systemd-inhibit', 'prlimit', 'time', 'setpriv', 'sg', 'newgrp', 'ssh-agent',
    'sed', 'busctl', 'gdbus', 'dbus-send', 'flatpak',
    // terminals (`-e <command>`)
    'xterm', 'uxterm', 'urxvt', 'konsole', 'gnome-terminal', 'kgx', 'ptyxis', 'xfce4-terminal', 'mate-terminal', 'lxterminal', 'tilix',
    'terminator', 'kitty', 'alacritty', 'foot', 'wezterm', 'st', 'x-terminal-emulator', 'qterminal', 'terminology', 'yakuake',
]);
// Versioned interpreter names (`python3`, `python3.12`, `perl5`, `lua5.4`, `php8`) and the ELF loader (`ld-linux-x86-64.so.2 /usr/bin/bash`
// runs any binary by path — the whole list would be moot).
const FORBIDDEN_CUSTOM_CMD_RE = /^(?:(?:python|perl|php|lua|ruby)[0-9.]*|ld(?:-[\w.-]+)?\.so(?:\.\d+)*)$/;

function isForbiddenCustomCmd(cmd) {
    const base = cmd.slice(cmd.lastIndexOf('/') + 1);
    return FORBIDDEN_CUSTOM_CMDS.has(base) || FORBIDDEN_CUSTOM_CMD_RE.test(base);
}

// Pure (no I/O) classification → `{ ok: true, kind, entry }` (`entry` is the normalized, storable entry)
// or `{ ok: false, reason }`. The existence check of the `custom` branch is the caller's job.
/** @param {any} payload @param {Array<any>} catalog */
function checkLauncherPayload(payload, catalog) {
    if (!isValidLauncher(payload)) return { ok: false, reason: 'invalid schema' };
    if (!LAUNCHER_ID_RE.test(payload.id)) return { ok: false, reason: 'invalid id' };
    const { cmd, args } = payload;
    const entry = {
        id: payload.id,
        name: payload.name.slice(0, 80),
        hint: typeof payload.hint === 'string' ? payload.hint.slice(0, 120) : '',
        // Built-in icon (`assets/icons/…`) OR a `file://` URL imported into the launcher's own icon folder
        // (the "+ Add launcher" wizard, lib/apps/app-icons.js) — nothing else.
        icon: typeof payload.icon === 'string' && (ICON_PATH_RE.test(payload.icon) || isUserIconUrl(payload.icon))
            ? payload.icon : '',
        cmd, args: args.slice(),
        ...(isAccentColor(payload.accent) ? { accent: payload.accent } : {}),
    };
    if (cmd === 'flatpak') {
        if (args[0] !== 'run' || !FLATPAK_APP_ID_RE.test(args[1] || '')) {
            return { ok: false, reason: 'only the `flatpak run <appid>` form is allowed' };
        }
        return { ok: true, kind: 'flatpak', entry };
    }
    // Native catalog variant: no arguments, OR exactly the entry's `nativeArgs`
    // (Steam: `-gamepadui -tenfoot`) — no other argument may slip in.
    const catalogNative = Array.isArray(catalog) && catalog.some((c) => c && nativeCmdsOf(c).includes(cmd)
        && (args.length === 0 || sameArgs(args, nativeArgsOf(c))));
    if (catalogNative) return { ok: true, kind: 'native', entry };
    if (!CUSTOM_CMD_RE.test(cmd)) return { ok: false, reason: 'invalid command name' };
    if (isForbiddenCustomCmd(cmd)) return { ok: false, reason: `forbidden command (shell/interpreter/wrapper): ${cmd}` };
    return { ok: true, kind: 'custom', entry };
}

function sameArgs(a, b) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]);
}

// Is a manual native path acceptable: absolute, existing, executable REGULAR file that is not a
// shell/interpreter (the "Custom command" gate). `{ ok, reason? }`.
/** @param {any} filePath */
function checkLauncherExecutable(filePath) {
    if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) return { ok: false, reason: 'not an absolute path' };
    let st;
    try { st = fs.statSync(filePath); } catch (err) { return { ok: false, reason: 'does not exist' }; }
    if (!st.isFile()) return { ok: false, reason: 'not a file' };
    if (!(st.mode & 0o111)) return { ok: false, reason: 'not executable' };
    let real = filePath;
    try { real = fs.realpathSync(filePath); } catch (err) { /* stat just succeeded: keep the path */ }
    // the link's target too: a symlink named like a game pointing at a shell
    if (isForbiddenCustomCmd(filePath) || isForbiddenCustomCmd(real)) return { ok: false, reason: 'forbidden command (shell/interpreter/wrapper)' };
    return { ok: true };
}

// A type-1/2 AppImage by its header: ELF magic + `AI\x01|\x02` at offset 8 (not by the file name alone).
/** @param {string} filePath */
function hasAppImageHeader(filePath) {
    let fd = null;
    try {
        fd = fs.openSync(filePath, 'r');
        const b = Buffer.alloc(11);
        if (fs.readSync(fd, b, 0, 11, 0) < 11) return false;
        return b[0] === 0x7f && b.toString('latin1', 1, 4) === 'ELF' && b[8] === 0x41 && b[9] === 0x49 && (b[10] === 1 || b[10] === 2);
    } catch (err) {
        return false;
    } finally {
        if (fd !== null) try { fs.closeSync(fd); } catch (err) { /* already closed */ }
    }
}

// A browser-downloaded AppImage has NO executable bit (and a controller-only kiosk has no terminal for `chmod +x`). Such a file —
// a regular `*.AppImage` owned by the user, with the AppImage header, not executable yet — is offered by `findLauncherExecutables`,
// and `makeAppImageExecutable` gives it `u+x` once the user PICKED it. Anything else stays as it is (the executable check rejects it).
/** @param {string} filePath */
function isPendingAppImage(filePath) {
    if (typeof filePath !== 'string' || !path.isAbsolute(filePath) || !/\.appimage$/i.test(filePath)) return false;
    let st;
    try { st = fs.statSync(filePath); } catch (err) { return false; }
    if (!st.isFile() || (st.mode & 0o111)) return false;
    if (typeof process.getuid === 'function' && st.uid !== process.getuid()) return false;
    return hasAppImageHeader(filePath);
}

// → true if it changed the mode. Never throws.
/** @param {string} filePath @param {(msg: string) => void} [log] */
function makeAppImageExecutable(filePath, log) {
    if (!isPendingAppImage(filePath)) return false;
    try {
        fs.chmodSync(filePath, fs.statSync(filePath).mode | 0o100);
    } catch (err) {
        if (log) log(`AppImage chmod u+x failed: ${filePath} — ${err.message}`);
        return false;
    }
    if (log) log(`AppImage made executable (u+x): ${filePath}`);
    return true;
}

const normName = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

// Candidates for the catalog entry's program in the chosen folder (and one level below): an executable
// matching the `nativeCmd` name (case-insensitive), or a `*.AppImage` whose name contains the id / name (also a not yet executable one,
// `isPendingAppImage` — the caller makes it executable when picked).
// If nothing matches by name, ALL executables of the folder (`guess: true`) — the user picks. Order:
// exact name → AppImage (newer version first) → rest. At most `limit` items; never throws.
/** @param {string} dir @param {any} entry @param {number} [limit] */
function findLauncherExecutables(dir, entry, limit = 20) {
    const names = new Set(nativeCmdsOf({ nativeCmd: entry && entry.nativeCmd }).map((c) => c.toLowerCase()));
    const keys = [normName(entry && entry.id), normName(entry && entry.name)].filter(Boolean);
    /** @type {Array<{ path: string, name: string, rank: number }>} */
    const found = [];
    const scan = (folder, depth) => {
        let ents = [];
        try { ents = fs.readdirSync(folder, { withFileTypes: true }); } catch (err) { return; }
        for (const ent of ents) {
            if (ent.name.startsWith('.')) continue;
            const full = path.join(folder, ent.name);
            if (ent.isDirectory()) {
                if (depth > 0) scan(full, depth - 1);
                continue;
            }
            if (!checkLauncherExecutable(full).ok && !isPendingAppImage(full)) continue;
            const lower = ent.name.toLowerCase();
            let rank = 3;
            if (names.has(lower)) rank = 0;
            else if (lower.endsWith('.appimage') && keys.some((k) => normName(ent.name).includes(k))) rank = 1;
            found.push({ path: full, name: path.relative(dir, full), rank });
        }
    };
    scan(dir, 1);
    const named = found.filter((f) => f.rank < 3);
    const list = (named.length ? named : found.filter((f) => path.dirname(f.path) === path.resolve(dir)))
        .sort((a, b) => a.rank - b.rank
            || (a.rank === 1 ? b.name.localeCompare(a.name, undefined, { numeric: true }) : a.name.localeCompare(b.name)));
    return {
        guess: !named.length,
        items: list.slice(0, limit).map(({ path: p, name }) => ({ path: p, name })),
    };
}

module.exports = {
    isValidLauncher, isAccentColor, checkLauncherPayload, isForbiddenCustomCmd, checkLauncherExecutable, findLauncherExecutables,
    isPendingAppImage, makeAppImageExecutable,
};
