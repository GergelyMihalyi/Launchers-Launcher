#!/bin/bash
# Launchers Launcher — bring to front from the menu icon (the `Exec=` of share/launchers-launcher.desktop).
#
#   - RUNNING     → a second start (bin/start.sh): the main.js `second-instance` handler brings the
#                   first instance's window to front, the second exits at once (single-instance lock).
#   - NOT RUNNING → message the watcher socket (`launch`), so the watcher supervises it (crash restart);
#                   without `ncat` / a running watcher → a direct bin/start.sh.

set -uo pipefail

# The repo is wherever this script is (bin/ → its parent) — the install folder is the user's choice.
LAUNCHER_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/.." && pwd)"
# The lock the watcher writes while the launcher runs: in the runtime folder — a tmpfs, empty after a reboot, so a lock left behind
# by a power cut cannot name a PID the next boot gave to another process.
RUN_LOCK="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/launchers-launcher.lock"
SOCKET="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/launchers-launcher.sock"
# The watcher's log (it rotates the same way: above LOG_MAX to one `.1` backup before appending).
LOG="$HOME/.local/share/launchers-launcher-watcher.log"
LOG_MAX=$((1024 * 1024))
# The Node downloaded by install.sh without sudo (when the distro's is too old) takes
# precedence — both the start (bin/start.sh) and the self-update `npm install` use it.
NODE_HOME="$HOME/.local/share/launchers-launcher/node"
if [ -x "$NODE_HOME/bin/node" ]; then PATH="$NODE_HOME/bin:$PATH"; export PATH; fi

rotate_log() {
    if [ -f "$LOG" ] && [ "$(stat -c%s "$LOG" 2>/dev/null || echo 0)" -gt "$LOG_MAX" ]; then
        mv -f "$LOG" "$LOG.1" 2>/dev/null || true
    fi
}

log() { rotate_log; printf '[%s] show: %s\n' "$(date -Is)" "$1" >> "$LOG" 2>/dev/null || true; }

# Is the PID a launcher: alive AND one step of the watcher's start chain (its subshell → bin/start.sh → Electron, all `exec`s on the
# one PID; or the `npm start` fallback) — a PID the kernel gave to another process after a lost lock does not count. The same in the
# watcher, the BT trigger and the show script (test/contracts/launcher-lock.test.js).
launcher_pid_alive() {
    if [ -z "${1:-}" ] || ! kill -0 "$1" 2>/dev/null; then return 1; fi
    tr '\0' ' ' < "/proc/$1/cmdline" 2>/dev/null | grep -qE 'node_modules/electron|bin/start\.sh|npm start|launchers-launcher-watcher'
}

is_running() {
    if [ -f "$RUN_LOCK" ] && launcher_pid_alive "$(cat "$RUN_LOCK" 2>/dev/null)"; then return 0; fi
    pgrep -u "$(id -u)" -f "$LAUNCHER_DIR/node_modules/electron" >/dev/null 2>&1
}

start_direct() {
    rotate_log
    ( cd "$LAUNCHER_DIR" && nohup bash bin/start.sh >> "$LOG" 2>&1 & )
    log "bin/start.sh (direct)"
}

if is_running; then
    log "already running — bringing it to the front (second-instance)"
    start_direct
    exit 0
fi

if command -v ncat >/dev/null 2>&1 && [ -S "$SOCKET" ]; then
    if printf 'launch' | ncat --send-only -U "$SOCKET" 2>>"$LOG"; then
        log "launch message sent ($SOCKET)"
        exit 0
    fi
    log "the watcher socket did not answer — starting directly"
fi
start_direct
