// @ts-check
'use strict';

// The `tvMode` config key (programs to close + pre-commands when entering TV mode) → a shell-friendly sidecar file read by
// `bin/tv-mode-enter.sh` (the same pattern as `main-controller.js`), with the rule of what may stand in its `native` lines
// (`nativeProcessName` — the Settings UI's gate too). ⚠️ NOT to be confused with `lib/output/tv-mode.js` — that is the cleanup of the
// TV-mode EXIT; this is the program-close list of the ENTRY. No `electron` reference.
// Background: docs/dev/output-tv.md#the-tv-mode-lifecycle

const path = require('path');
const { writeFileAtomic } = require('../fs-atomic.js');
const { flatpakAppId } = require('../validate.js');
const { dataHome } = require('../xdg.js');

function sidecarPath() {
    return path.join(dataHome(), 'launchers-launcher-tvmode');
}

// A single-line, whitespace-trimmed string from a field value; newline/CR → signals skipping (`null`), so no single entry can break the
// line-based sidecar format.
function oneLine(v) {
    if (typeof v !== 'string') return null;
    const s = v.trim();
    if (!s || /[\r\n]/.test(s)) return null;
    return s;
}

// The kernel keeps a process name (`/proc/<pid>/comm`) to 15 characters, and `pkill -x` compares only that — a longer name never matches
// (`pgrep` even warns), so it is cut the same way.
const COMM_MAX = 15;
// A plain process name: `pgrep`/`pkill` read the pattern as a regex and a leading `-` as an option, so only these characters (the script
// escapes `.` and `+`, bin/tv-mode-enter.sh `close_native`).
const PROCESS_NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9._+-]*$/;
// Names `pkill -TERM -x` must never get from this list: the desktop session (compositor, shell, session manager, D-Bus, audio), the shells
// and tools bin/tv-mode-enter.sh itself runs on, and the launcher's own chain (its scripts' 15-char names, the Electron binary, Node —
// whose comm is `MainThread` from Node 24 on: it names its main thread so).
const PROTECTED_PROCESS_NAMES = new Set([
    'systemd', 'dbus-daemon', 'dbus-broker', 'dbus-broker-lau', 'Xwayland', 'Xorg',
    'kwin_wayland', 'kwin_wayland_wr', 'kwin_x11', 'plasmashell', 'ksmserver', 'kded6', 'startplasma-way', 'startplasma-x11',
    'plasma_session', 'gnome-shell', 'gnome-session-b', 'gnome-session-c', 'mutter', 'sddm', 'gdm', 'login', 'sshd',
    'pipewire', 'pipewire-pulse', 'wireplumber', 'pulseaudio', 'xdg-desktop-por', 'xdg-document-po', 'xdg-permission-',
    'bash', 'sh', 'dash', 'zsh', 'fish', 'flatpak', 'flatpak-portal', 'flatpak-session', 'bwrap', 'ncat', 'gdbus', 'bluetoothctl',
    'launchers-launc', 'tv-mode-enter.s', 'electron', 'node', 'MainThread',
]);

/**
 * A `closeNative` entry → the process name `pkill -x` will compare (trimmed, cut to 15 characters), or why not: `invalid` (not a plain
 * name) / `protected` (would end the session or the TV-mode entry itself). Pure.
 * @param {unknown} v
 * @returns {{ name: string } | { error: 'invalid' | 'protected' }}
 */
function nativeProcessName(v) {
    const s = typeof v === 'string' ? v.trim() : '';
    if (!s || s.length > 255 || !PROCESS_NAME_RE.test(s)) return { error: 'invalid' };
    const name = s.slice(0, COMM_MAX);
    return PROTECTED_PROCESS_NAMES.has(name) ? { error: 'protected' } : { name };
}

// The `tvMode` config object → sidecar text. Format: one `<type> <arg>` per line:
//   flatpak <app-id>        → `flatpak kill <id>` (stops the whole flatpak sandbox)
//   native  <process name>  → `pkill -TERM -x <name>` (EXACT name match, never -f/a pattern —
//                             that would catch system-level apps too)
//   cmd     <shell command> → `bash -lc '<command>'`
//
// tvMode: {
//   closeFlatpak: [ "com.foo.Bar" | { id: "com.foo.Bar" }, ... ],
//   closeNative:  [ "firefox", ... ],
//   preCommands:  [ "cd ~/x && ./y down", ... ]
// }
//
// ⚠️ DELIBERATELY NO `pkill -f <pattern>` mechanism: a user pattern (e.g. "vscode") would match non-flatpak apps too. `flatpak kill`
// is enough.
function serialize(tvMode) {
    const tv = tvMode && typeof tvMode === 'object' ? tvMode : {};
    const lines = [];

    // A hand-edited entry passes the same rule as one from the UI (lib/ipc/tv-mode-ipc.js): only a flatpak app id reaches
    // `flatpak kill`, never an option (`--all`) or a broken line; a pattern or a protected name never reaches `pkill`.
    for (const e of Array.isArray(tv.closeFlatpak) ? tv.closeFlatpak : []) {
        const raw = e && typeof e === 'object' ? e.id : e;
        const id = flatpakAppId(typeof raw === 'string' ? raw.trim() : null);
        if (id) lines.push(`flatpak ${id}`);
    }
    for (const p of Array.isArray(tv.closeNative) ? tv.closeNative : []) {
        const r = nativeProcessName(p);
        if ('name' in r) lines.push(`native ${r.name}`);
    }
    for (const c of Array.isArray(tv.preCommands) ? tv.preCommands : []) {
        const cmd = oneLine(c);
        if (cmd) lines.push(`cmd ${cmd}`);
    }

    return lines.length ? lines.join('\n') + '\n' : '';
}

// Atomic write (lib/fs-atomic.js). Empty/missing `tvMode` → empty file (= the script closes nothing, only starts). Returns the written text.
function writeSidecar(tvMode) {
    const body = serialize(tvMode);
    // 0600: bin/tv-mode-enter.sh runs the `cmd` lines with `bash -lc` — nobody else may write it (the script checks too).
    writeFileAtomic(sidecarPath(), body, { fsync: true, mode: 0o600 });
    return body;
}

module.exports = { sidecarPath, serialize, writeSidecar, nativeProcessName, PROTECTED_PROCESS_NAMES, COMM_MAX };
