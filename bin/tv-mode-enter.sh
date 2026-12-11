#!/bin/bash
# Launchers Launcher — enter TV mode (close apps + start the launcher via the watcher socket).
#
# Runs in the user's session (called by bin/launchers-launcher-bt-trigger.sh, a
# `systemd --user` unit) — so there is NO `sudo -u` / `su -l` hop. Monitor/audio switching
# AND CEC power-on are done by the launcher at startup (main.js applyStartupOutputs /
# maybePowerOnTv) — this script only closes programs and messages the watcher.
#
# The programs to close come from the SIDECAR FILE (~/.local/share/launchers-launcher-tvmode),
# written by the launcher from the config.json `tvMode` key (lib/sidecars/tv-mode-enter.js).
# Missing/empty sidecar → closes nothing, only starts.
#
# Sidecar format (one per line):
#   flatpak <app-id>         flatpak kill <id>   (stops the whole flatpak sandbox)
#   native  <process-name>   pkill -TERM -x <name>   (EXACT name match, never -f!)
#   cmd     <shell-command>  bash -lc '<command>'   (stdin /dev/null, at most CMD_TIMEOUT_SEC)
#
# ⚠️ There is INTENTIONALLY NO `pkill -f <pattern>` fallback: a user pattern (e.g. "vscode")
# would also match system (non-flatpak) apps and kill them. `flatpak kill` stops the
# flatpak app's whole cgroup — that is enough.

set -uo pipefail

LOG="$HOME/.local/share/launchers-launcher-bt-trigger.log"
# The BT trigger's log (it calls this script): the same cap and `.1` rotation as
# bin/launchers-launcher-bt-trigger.sh, checked before every append here too — so the file stays
# bounded when only this script writes it (a `cmd` line's output included).
LOG_MAX=$((1024 * 1024))
SIDECAR="$HOME/.local/share/launchers-launcher-tvmode"
SOCKET="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/launchers-launcher.sock"
UID_NUM="$(id -u)"
# A `cmd` line's time limit (then SIGTERM, 5 s later SIGKILL): a hanging command must not hold the launcher's start back.
CMD_TIMEOUT_SEC="${TV_MODE_CMD_TIMEOUT:-60}"
# The pause between closing the programs and starting the launcher (0 in the tests).
SETTLE_SEC="${TV_MODE_SETTLE_SEC:-1}"

rotate_log() {
    if [ -f "$LOG" ] && [ "$(stat -c%s "$LOG" 2>/dev/null || echo 0)" -gt "$LOG_MAX" ]; then
        mv -f "$LOG" "$LOG.1" 2>/dev/null || true
    fi
}

log() { rotate_log; printf '[%s] tv-mode-enter: %s\n' "$(date -Is)" "$1" >> "$LOG"; }

# `cmd` lines run a shell command: only if the sidecar is ours (owned by the user) and
# neither group nor others can write it. flatpak/native lines
# (app ID / exact process name) run regardless.
sidecar_trusted() {
    local owner mode
    read -r owner mode < <(stat -c '%u %a' "$SIDECAR" 2>/dev/null) || return 1
    [ "$owner" = "$UID_NUM" ] || return 1
    [ $(( 8#$mode & 8#022 )) -eq 0 ]
}

close_flatpak() {
    local app="$1"
    if timeout 10 flatpak ps --columns=application 2>/dev/null | grep -qxF -- "$app"; then
        timeout 10 flatpak kill "$app" 2>/dev/null || true
        log "flatpak kill $app"
    fi
}

close_native() {
    # -x: EXACT process-name match (never -f/pattern matching — that would catch system apps too).
    # pgrep/pkill read the name as a regex: only plain names (the launcher writes nothing else,
    # lib/sidecars/tv-mode-enter.js nativeProcessName), with `.` and `+` escaped to literals.
    local proc="$1" pat
    if [[ ! "$proc" =~ ^[A-Za-z0-9_][A-Za-z0-9._+-]{0,14}$ ]]; then
        log "native skipped (not a plain process name of at most 15 characters): $proc"
        return
    fi
    pat="${proc//./\\.}"
    pat="${pat//+/\\+}"
    if pgrep -u "$UID_NUM" -x "$pat" >/dev/null 2>&1; then
        pkill -u "$UID_NUM" -TERM -x "$pat" 2>/dev/null && log "stopped: $proc" || true
    fi
}

if [ -s "$SIDECAR" ]; then
    log "entering — closing programs ($SIDECAR)"
    ALLOW_CMD=1
    sidecar_trusted || { ALLOW_CMD=0; log "the sidecar is not trusted (not ours / writable by others) — cmd lines are skipped"; }
    # The sidecar on fd 3, not stdin: nothing a line runs can read (swallow) the lines after it.
    while IFS= read -r line <&3 || [ -n "$line" ]; do
        [ -z "$line" ] && continue
        case "$line" in \#*) continue ;; esac
        kind="${line%% *}"
        rest="${line#"$kind"}"; rest="${rest# }"
        case "$kind" in
            flatpak)
                close_flatpak "${rest%% *}"
                ;;
            native)
                close_native "${rest%% *}"
                ;;
            cmd)
                if [ "$ALLOW_CMD" != 1 ]; then log "cmd skipped (untrusted sidecar): $rest"; continue; fi
                # `bash -lc` for the login shell's PATH/functions (e.g. `dev` from .bashrc) —
                # NOT `su`, that would ask for a password from a non-root process. stdin is /dev/null: a command
                # that reads it (read, ssh, ffmpeg, mpv …) gets EOF instead of waiting.
                rotate_log
                timeout --kill-after=5 "$CMD_TIMEOUT_SEC" bash -lc "$rest" < /dev/null >> "$LOG" 2>&1
                rc=$?
                if [ "$rc" -eq 0 ]; then log "cmd OK: $rest"
                elif [ "$rc" -eq 124 ] || [ "$rc" -eq 137 ]; then log "cmd timed out (${CMD_TIMEOUT_SEC} s): $rest"
                else log "cmd failed / did not run (exit code $rc): $rest"; fi
                ;;
            *)
                log "unknown sidecar line: $line"
                ;;
        esac
    done 3< "$SIDECAR"
else
    log "entering — no program to close (empty/missing sidecar)"
fi

# --- Start the launcher via the watcher socket ---
# No "already running?" check here: the watcher skips the message itself while the launcher's lock PID lives
# (bin/launchers-launcher-watcher.sh). A process-name match could not tell them apart — the bt-trigger's and the
# watcher's own command lines contain the name too.
sleep "$SETTLE_SEC"
if command -v ncat >/dev/null 2>&1; then
    rotate_log
    if echo "launch" | ncat --send-only -U "$SOCKET" 2>>"$LOG"; then
        log "launch message sent ($SOCKET)"
    else
        log "ERROR: the watcher socket failed ($SOCKET)"
    fi
else
    log "ERROR: ncat is missing — the launch message cannot be sent"
fi
