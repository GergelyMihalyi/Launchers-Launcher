#!/bin/bash
# Entry point of the launcher (`npm start`, the watcher, the menu icon): asks bin/start-plan.js for the ozone platform decision
# + the Electron binary, then REPLACES itself with Electron (`exec`). So no wrapper process waits beside the launcher for the
# whole run, and the PID + exit code the caller sees are Electron's own (the watcher's crash restart relies on the exit code:
# 0 = clean exit / relaunch, anything else = crash; a signal-killed Electron gives 128+n).

set -uo pipefail

# The repo is wherever this script is (bin/ → its parent) — the install folder is the user's choice.
ROOT="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/.." && pwd)"
cd "$ROOT" || exit 1

if ! plan="$(node "$ROOT/bin/start-plan.js")"; then
    echo "start: could not work out how to start Electron (bin/start-plan.js failed)" >&2
    exit 1
fi

electron=''
ozone=''
while IFS='=' read -r key value; do
    case "$key" in
        electron) electron="$value" ;;
        ozone) ozone="$value" ;;
        display) export DISPLAY="$value" ;;
        wayland_display) export WAYLAND_DISPLAY="$value" ;;
    esac
done <<< "$plan"

case "$ozone" in
    wayland|x11) ;;
    *) echo "start: unknown ozone platform '$ozone'" >&2; exit 1 ;;
esac
if [ ! -x "$electron" ]; then
    echo "start: the Electron binary is missing ($electron) — run npm install" >&2
    exit 1
fi

exec "$electron" "--ozone-platform=$ozone" "$ROOT" "$@"
