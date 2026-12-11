#!/usr/bin/env bash
#
# Install smoke test in containers: `install.sh --yes --no-autostart` on clean distro images, as a
# non-root user with sudo, then checks what the installer promises (the commands the launcher
# calls, the package map, the Flathub remote, the .desktop icon) and runs `npm test` on the
# installed tree. No graphics and no systemd: the auto-start chain and the GUI stay a manual test.
# Background: docs/dev/testing.md#install-smoke-test-in-containers
#
#   tools/install-smoke.sh                  debian, fedora and arch, in parallel
#   tools/install-smoke.sh debian ubuntu    only these (known: debian fedora arch ubuntu)
#   tools/install-smoke.sh fedora=registry.fedoraproject.org/fedora:44   a name with another image
#   tools/install-smoke.sh --help
#
# Needs podman (CONTAINER_ENGINE=docker for docker) and network. The working tree is copied as it
# is (uncommitted changes included, ignored files such as node_modules not; without .git all of it but
# node_modules), the Electron zip comes
# from ~/.cache/electron when it is there. Each distro writes its own log; the folder is printed.
#
# Internal modes (inside the container): --inside (root: base setup + the test user), --user-phase.

set -euo pipefail

SELF="$(readlink -f "${BASH_SOURCE[0]}")"
DEFAULT_TARGETS=(debian fedora arch)
TEST_USER=tester

say()  { printf '==> %s\n' "$*"; }
die()  { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

usage() {
    sed -n '3,16p' "$SELF" | sed 's/^# \{0,1\}//'
}

# image_for <name | name=image> — the container image of a target
image_for() {
    case "$1" in
        *=*)    echo "${1#*=}" ;;
        debian) echo docker.io/library/debian:13 ;;
        fedora) echo docker.io/library/fedora:latest ;;
        arch)   echo docker.io/library/archlinux:latest ;;
        ubuntu) echo docker.io/library/ubuntu:26.04 ;;
        *) return 1 ;;
    esac
}

# --- host: one container per target, in parallel --------------------------------
# stop_containers — the Ctrl+C trap of host_main (sees its `engine` / `names` locals)
stop_containers() {
    local n
    for n in "${names[@]}"; do "$engine" rm -f "ll-install-smoke-$n-$$" >/dev/null 2>&1 || true; done
    exit 130
}

host_main() {
    local repo engine work ver zip t name
    local -a targets names pids pull_args=()
    repo="$(cd "$(dirname "$SELF")/.." && pwd)"
    targets=("$@")
    [ "${#targets[@]}" -gt 0 ] || targets=("${DEFAULT_TARGETS[@]}")
    for t in "${targets[@]}"; do
        image_for "$t" >/dev/null || die "unknown distro: $t (known: debian fedora arch ubuntu — or name=image)"
    done
    engine="${CONTAINER_ENGINE:-podman}"
    command -v "$engine" >/dev/null 2>&1 || die "$engine is missing (or set CONTAINER_ENGINE)"
    # podman refreshes a moving tag (latest) when the registry has a newer one; docker has no such mode
    [ "$(basename "$engine")" = podman ] && pull_args=(--pull=newer)

    work="$(mktemp -d "${TMPDIR:-/tmp}/launchers-launcher-install-smoke.XXXXXX")"
    say "working tree → $work/tree.tar"
    if [ -e "$repo/.git" ]; then
        # -c also lists tracked files deleted in the working tree: tar would fail on them
        (cd "$repo" && git ls-files -co --exclude-standard -z \
            | while IFS= read -r -d '' f; do { [ -e "$f" ] || [ -L "$f" ]; } && printf '%s\0' "$f"; done \
            | tar --null -T - -cf "$work/tree.tar")
    else
        # a copy without git (a release archive, the release gate's export): all of it but the installed dependencies
        tar -C "$repo" --exclude=./node_modules -cf "$work/tree.tar" .
    fi
    cp "$SELF" "$work/install-smoke.sh"

    ver="$(sed -n '/"node_modules\/electron": {/,/}/s/.*"version": "\([^"]*\)".*/\1/p' "$repo/package-lock.json" | head -1)"
    # -print -quit, no `| head`: a missing cache folder (find exits 1) or a second match (SIGPIPE) must not end the script under pipefail
    zip="$(find "$HOME/.cache/electron" -maxdepth 2 -name "electron-v$ver-linux-x64.zip" -print -quit 2>/dev/null || true)"
    if [ -n "$zip" ]; then
        # the cache folder name is a hash of the download URL: the same in the container
        mkdir -p "$work/electron"
        cp -a --reflink=auto "$(dirname "$zip")" "$work/electron/"
        say "Electron $ver from the local cache"
    else
        say "Electron $ver is not in ~/.cache/electron — every container downloads it (~110 MB)"
    fi

    names=()
    pids=()
    for t in "${targets[@]}"; do
        name="${t%%=*}"
        names+=("$name")
        say "$name: $(image_for "$t") → $work/$name.log"
        (
            rc=0
            # AUDIT_WRITE: sudo in the image logs to the audit system (rootless podman leaves it out)
            "$engine" run --rm "${pull_args[@]}" --cap-add=AUDIT_WRITE --name "ll-install-smoke-$name-$$" \
                -v "$work:/smoke:ro,z" "$(image_for "$t")" bash /smoke/install-smoke.sh --inside \
                >"$work/$name.log" 2>&1 || rc=$?
            echo "$rc" >"$work/$name.rc"
        ) &
        pids+=("$!")
    done
    # Ctrl+C: stop the containers too (their processes are not our children)
    trap stop_containers INT TERM
    say "running (several minutes per distro: packages, Node, npm install, npm test) …"
    wait "${pids[@]}" || true
    trap - INT TERM

    rm -rf "$work/tree.tar" "$work/electron" "$work/install-smoke.sh"
    local failed=0 rc
    echo
    for name in "${names[@]}"; do
        rc="$(cat "$work/$name.rc" 2>/dev/null || echo '?')"
        if [ "$rc" = 0 ]; then printf '%s: PASS\n' "$name"; else printf '%s: FAIL (exit %s)\n' "$name" "$rc"; failed=1; fi
        grep '^SMOKE ' "$work/$name.log" | sed 's/^SMOKE /    /' || printf '    (no result — see the log)\n'
    done
    echo
    say "logs: $work"
    return "$failed"
}

# --- container, as root: what a fresh desktop install already has --------------------
inside_root() {
    local home="/home/$TEST_USER"
    say "base setup (root): sudo + the user '$TEST_USER'"
    if command -v apt-get >/dev/null 2>&1; then
        export DEBIAN_FRONTEND=noninteractive
        apt-get update -qq
        apt-get install -y -qq --no-install-recommends sudo >/dev/null
        # install.sh runs its own `apt-get update` — as on a machine whose lists are stale
        rm -rf /var/lib/apt/lists/*
    elif command -v dnf >/dev/null 2>&1; then
        dnf install -y -q sudo shadow-utils tar
    elif command -v pacman >/dev/null 2>&1; then
        # the image ships without package databases; a real Arch system has synced (and current) ones
        pacman -Syu --noconfirm --needed sudo >/dev/null
    else
        die "no apt-get / dnf / pacman in the image"
    fi
    useradd -m -s /bin/bash "$TEST_USER"
    printf '%s ALL=(ALL) NOPASSWD: ALL\n' "$TEST_USER" >"/etc/sudoers.d/$TEST_USER"
    chmod 0440 "/etc/sudoers.d/$TEST_USER"

    # the default install folder, as get-launchers-launcher.sh would clone it
    mkdir -p "$home/launchers-launcher"
    tar -xf /smoke/tree.tar -C "$home/launchers-launcher" --no-same-owner
    if [ -d /smoke/electron ]; then
        mkdir -p "$home/.cache/electron"
        cp -r /smoke/electron/. "$home/.cache/electron/"
    fi
    chown -R "$TEST_USER:$TEST_USER" "$home"
    # not root: root ignores file modes (the 0600 / trust tests would lie), and install.sh must use sudo itself
    exec sudo -u "$TEST_USER" -H bash "$home/launchers-launcher/tools/install-smoke.sh" --user-phase
}

# --- container, as the test user: install + checks ------------------------------------
FAILED=0
result() {
    # result <ok|FAIL> <what>
    printf 'SMOKE %-4s %s\n' "$1" "$2"
    [ "$1" = ok ] || FAILED=1
}

# Every command of the package map is present after the install — the one the run did not
# install (cec-ctl: only with a CEC device) is installed now from its mapped package.
check_package_map() {
    local map cmd pkgs
    local -a pm
    if command -v apt-get >/dev/null 2>&1; then pm=(apt-get install -y)
    elif command -v dnf >/dev/null 2>&1; then pm=(dnf install -y)
    else pm=(pacman -S --needed --noconfirm); fi
    map="$(node -e '
        const hp = require("./lib/host-deps/host-packages.js");
        const distro = hp.detectDistro(require("node:fs").readFileSync("/etc/os-release", "utf8"));
        if (!distro) process.exit(2);
        for (const [cmd, pkgs] of Object.entries(hp.PACKAGE_MAP[distro])) console.log(cmd + "\t" + pkgs);
    ')" || { result FAIL "package map: unknown distro family"; return; }
    while IFS=$'\t' read -r cmd pkgs; do
        if ! command -v "$cmd" >/dev/null 2>&1; then
            # shellcheck disable=SC2086
            sudo "${pm[@]}" $pkgs </dev/null >/dev/null 2>&1 || { result FAIL "package map: $cmd → $pkgs (no such package)"; continue; }
        fi
        if command -v "$cmd" >/dev/null 2>&1; then
            result ok "package map: $cmd → $pkgs"
        else
            result FAIL "package map: $cmd → $pkgs (installed, but no $cmd)"
        fi
    done <<<"$map"
}

user_phase() {
    local repo="$HOME/launchers-launcher" node_home="$HOME/.local/share/launchers-launcher/node"
    local distro
    cd "$repo"
    distro="$(sed -n 's/^PRETTY_NAME=//p' /etc/os-release | tr -d '"')"
    say "$distro — install.sh --yes --no-autostart"
    if ./install.sh --yes --no-autostart; then
        result ok "install.sh --yes --no-autostart ($distro)"
    else
        result FAIL "install.sh --yes --no-autostart ($distro)"
        exit 1
    fi
    # install.sh puts the per-user Node on its own PATH only; the watcher / show script do the same
    if [ -x "$node_home/bin/node" ]; then PATH="$node_home/bin:$PATH"; export PATH; fi
    result ok "node $(node -v) ($(command -v node))"

    say "checks"
    check_package_map
    # the launcher's own startup self-test (Settings → Diagnostics)
    if node -e '
        require("./lib/host-deps/selftest.js").checkCommands().then((rows) => {
            const missing = rows.filter((r) => !r.ok).map((r) => r.cmd);
            if (missing.length) { console.log(missing.join(" ")); process.exit(1); }
        });
    ' >/tmp/selftest.out 2>&1; then
        result ok "launcher self-test"
    else
        result FAIL "launcher self-test — missing: $(tr '\n' ' ' </tmp/selftest.out)"
    fi
    if flatpak remotes --user --columns=name 2>/dev/null | grep -qx flathub; then
        result ok "flathub user remote"
    else
        result FAIL "flathub user remote"
    fi
    if grep -qx "Exec=$repo/bin/launchers-launcher-show.sh" "$HOME/.local/share/applications/launchers-launcher.desktop" 2>/dev/null; then
        result ok ".desktop icon"
    else
        result FAIL ".desktop icon"
    fi

    say "npm test"
    if npm test >/tmp/npm-test.out 2>&1; then
        # skipped: shellcheck is not installed by install.sh (test/contracts/shell.test.js skips it)
        result ok "npm test ($(sed -nE 's/^(#|ℹ) pass //p' /tmp/npm-test.out | tail -1) passed, $(sed -nE 's/^(#|ℹ) skipped //p' /tmp/npm-test.out | tail -1) skipped)"
    else
        cat /tmp/npm-test.out
        result FAIL "npm test ($(sed -nE 's/^(#|ℹ) fail //p' /tmp/npm-test.out | tail -1) failed — the output is above)"
    fi
    if [ "$FAILED" = 0 ]; then result ok RESULT; else result FAIL RESULT; fi
    exit "$FAILED"
}

case "${1:-}" in
    --inside)     inside_root ;;
    --user-phase) user_phase ;;
    -h|--help)    usage ;;
    *)            host_main "$@" ;;
esac
