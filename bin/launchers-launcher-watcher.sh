#!/bin/bash
# NOTE: in production the /usr/local/bin/ copy runs (synced by hand) — a change in the
# repo only takes effect after reinstalling. See docs/dev/install-update.md#bin-scripts-and-where-they-run-from.
XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
LAUNCHER_LOG="$HOME/.local/share/launchers-launcher-watcher.log"
# The log's size cap — the same convention as bin/launchers-launcher-bt-trigger.sh: above it the file moves
# to `.1` (one backup) before the next line. The launcher's own output lands here too, appended right after
# a `log` line — so each launcher run starts in a file below the cap.
LOG_MAX=$((1024 * 1024))
# The install folder: the systemd unit passes it (install.sh writes the real path into the unit —
# the repo may live anywhere the user can write); the default is the historic ~/launchers-launcher.
LAUNCHER_DIR="${LAUNCHERS_LAUNCHER_DIR:-$HOME/launchers-launcher}"
# The lock the watcher writes while the launcher runs: in the runtime folder — a tmpfs, empty after a reboot, so a lock left behind
# by a power cut cannot name a PID the next boot gave to another process.
RUN_LOCK="$XDG_RUNTIME_DIR/launchers-launcher.lock"
SOCKET_PATH="$XDG_RUNTIME_DIR/launchers-launcher.sock"
# The Node downloaded by install.sh without sudo (when the distro's is too old) takes
# precedence — both the start (bin/start.sh) and the self-update `npm install` use it.
NODE_HOME="$HOME/.local/share/launchers-launcher/node"
if [ -x "$NODE_HOME/bin/node" ]; then PATH="$NODE_HOME/bin:$PATH"; export PATH; fi

# Crash restart: if the launcher exits with a non-zero code (crash), the watcher restarts
# it immediately without waiting for a socket message — but at most CRASH_MAX times
# within a CRASH_WINDOW-second window, so a build broken at startup does not spin in an
# endless restart loop. Past the limit it falls back to the normal socket wait.
CRASH_MAX="${CRASH_MAX:-5}"
CRASH_WINDOW="${CRASH_WINDOW:-60}"
# Relaunch: a launcher started by this watcher (LAUNCHERS_LAUNCHER_SUPERVISED=1) asks for a new run with this exit code
# (self-update, rollback, config restore, safe mode — lib/startup/app-exit.js RELAUNCH_EXIT_CODE) instead of `app.relaunch()`, so the
# next run is this watcher's child again: crash restart and the lock file (the BT trigger's "already running") cover it too.
RELAUNCH_RC=75
export LAUNCHERS_LAUNCHER_SUPERVISED=1

rotate_log() {
    if [ -f "$LAUNCHER_LOG" ] && [ "$(stat -c%s "$LAUNCHER_LOG" 2>/dev/null || echo 0)" -gt "$LOG_MAX" ]; then
        mv -f "$LAUNCHER_LOG" "$LAUNCHER_LOG.1" 2>/dev/null || true
    fi
}

log() { rotate_log; echo "[$(date)] $1" >> "$LAUNCHER_LOG"; }

# Is the PID a launcher: alive AND one step of the watcher's start chain (its subshell → bin/start.sh → Electron, all `exec`s on the
# one PID; or the `npm start` fallback) — a PID the kernel gave to another process after a lost lock does not count. The same in the
# watcher, the BT trigger and the show script (test/contracts/launcher-lock.test.js).
launcher_pid_alive() {
    if [ -z "${1:-}" ] || ! kill -0 "$1" 2>/dev/null; then return 1; fi
    tr '\0' ' ' < "/proc/$1/cmdline" 2>/dev/null | grep -qE 'node_modules/electron|bin/start\.sh|npm start|launchers-launcher-watcher'
}

start_launcher() {
    log "Starting Launchers Launcher..."
    # Refresh the dynamic XAUTHORITY (separate assign + export: `export FOO=$(...)` would swallow
    # the exit code of the right-hand side — shellcheck SC2155).
    XAUTHORITY="$(ls "$XDG_RUNTIME_DIR"/xauth_* 2>/dev/null | head -1)"
    export XAUTHORITY
    # X access for this user's own processes only (the launcher, the games it starts) — not `+local:`, which let every local UID in.
    xhost "+SI:localuser:$(id -un)" >> "$LAUNCHER_LOG" 2>&1
    # bin/start.sh `exec`s Electron, so $! is Electron itself — no npm/node wrapper waits beside it for the whole run
    # (~75 MB). `npm start` is the fallback for a checkout from before bin/start.sh (e.g. after a self-update rollback).
    (
        cd "$LAUNCHER_DIR" || exit 1
        if [ -f bin/start.sh ]; then exec bash bin/start.sh; fi
        exec npm start
    ) >> "$LAUNCHER_LOG" 2>&1 &
    LAUNCHER_PID=$!
    echo "$LAUNCHER_PID" > "$RUN_LOCK"
    log "Launchers Launcher started (PID: $LAUNCHER_PID)"

    wait "$LAUNCHER_PID"
    LAUNCHER_RC=$?
    rm -f "$RUN_LOCK"
    log "Launchers Launcher exited (exit code: $LAUNCHER_RC)."
}

log "Launchers Launcher Watcher started (socket: $SOCKET_PATH)."
rm -f "$HOME/.local/share/launchers-launcher.lock" # the lock's place before 2026-12-08 (it survived a reboot)

listen_failed=0
while true; do
    # A fresh socket for every listen: ncat leaves the file behind after a message, and a second
    # `ncat -l` on it fails at once ("address already in use").
    rm -f "$SOCKET_PATH"
    MSG=$(ncat -l -U "$SOCKET_PATH" 2>/dev/null)
    NCAT_RC=$?

    if [ "$NCAT_RC" -ne 0 ]; then
        # ncat missing / the runtime dir not writable: wait instead of a busy loop, log the streak once.
        [ "$listen_failed" -eq 0 ] && log "Listening on the socket failed (ncat exit code: $NCAT_RC) — retrying every 5 s."
        listen_failed=1
        sleep 5
        continue
    fi
    listen_failed=0

    if [ "$MSG" != "launch" ]; then
        log "Unknown message: skip."
        continue
    fi

    if [ -f "$RUN_LOCK" ]; then
        LOCK_PID=$(cat "$RUN_LOCK" 2>/dev/null)
        if launcher_pid_alive "$LOCK_PID"; then
            log "Already running (PID: $LOCK_PID), skip."
            continue
        fi
        rm -f "$RUN_LOCK"
    fi

    start_launcher

    # Non-zero exit code = crash → restart immediately without waiting on the socket; RELAUNCH_RC = the
    # launcher asked for a new run → started at once. Both count toward one burst limit against restart
    # loops. Clean exit (0, e.g. PS button / TV-mode exit → app.quit()) → back to the top of the while
    # loop, waiting on the socket.
    crash_count=0
    crash_window_start=$SECONDS
    while [ "$LAUNCHER_RC" -ne 0 ]; do
        now=$SECONDS
        if [ $((now - crash_window_start)) -ge "$CRASH_WINDOW" ]; then
            crash_count=0
            crash_window_start=$now
        fi
        crash_count=$((crash_count + 1))
        if [ "$crash_count" -gt "$CRASH_MAX" ]; then
            log "Too many crashes / restarts ($CRASH_MAX/${CRASH_WINDOW}s) — back to waiting on the socket."
            break
        fi
        if [ "$LAUNCHER_RC" -eq "$RELAUNCH_RC" ]; then
            log "Relaunch requested by the launcher — starting it again ($crash_count/$CRASH_MAX)."
        else
            log "Crash detected (exit code: $LAUNCHER_RC) — restarting immediately ($crash_count/$CRASH_MAX)."
            sleep 2
        fi
        start_launcher
    done
done
