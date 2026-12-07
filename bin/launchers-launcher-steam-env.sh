#!/bin/bash
# Launchers Launcher — Steam launch-option env wrapper.
#
# Steam launch option of a game:   ~/.local/share/launchers-launcher/steam-env.sh %command%
#
# Exports the env the launcher wrote for this game (steam-env/<SteamAppId>.env next to this file: one NAME=value per line — the
# Proton switches, MangoHud, frame generation), then runs the game. A variable that is already set is NEVER overridden: the user's
# own launch option (`PROTON_ENABLE_HDR=1 … %command%`) wins. A `NAME+=value` line APPENDS to a `:` list (once — not when it is
# already in it): MangoHud's OpenGL shim to the `LD_PRELOAD` Steam sets itself. No env file, an unreadable one or a bad line: the game
# just starts. Nothing is evaluated: a value is exported as plain text (`$LIB` stays for ld.so).
#
# The launcher copies this file from the repo (bin/launchers-launcher-steam-env.sh) to ~/.local/share/launchers-launcher/ at every
# start (lib/steam-env/steam-env-files.js) — edit the repo copy. Background: docs/dev/proton.md#steam-games

app="${SteamAppId:-${SteamGameId:-}}"
case "$app" in
    '' | *[!0-9]*) app='' ;;
esac
file="${BASH_SOURCE[0]%/*}/steam-env/${app}.env"

if [ -n "$app" ] && [ -r "$file" ]; then
    while IFS= read -r line || [ -n "$line" ]; do
        name="${line%%=*}"
        [ "$name" = "$line" ] && continue
        value="${line#*=}"
        append=''
        case "$name" in
            *+) name="${name%+}"; append=1 ;;
        esac
        case "$name" in
            '' | [!A-Za-z_]* | *[!A-Za-z0-9_]*) continue ;;
        esac
        if [ -n "$append" ]; then
            [ -z "$value" ] && continue
            current="${!name-}"
            case ":$current:" in
                *":$value:"*) continue ;;
            esac
            export "$name=${current:+$current:}$value"
            continue
        fi
        [ -n "${!name+set}" ] && continue
        export "$name=$value"
    done < "$file"
fi

exec "$@"
