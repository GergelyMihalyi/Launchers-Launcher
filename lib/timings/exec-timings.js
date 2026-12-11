// @ts-check
'use strict';

// The limits of the external commands (one domain file of lib/timings.js — require that, not this): exec, clipboard, Bluetooth,
// Wi-Fi, flatpak, Lutris, the emulator setup's scans, the self-update's git / npm, the host-package and lsfg-vk installs.

// --- External commands ---
// Uniform timeout for every external command (lib/exec.js `EXEC_TIMEOUT_MS`/`PACTL_OPTS`). Without it a
// stuck helper process causes a forever-hanging `ipcMain.handle` → the UI is stuck on "LOADING..." with
// no way out by controller.
const EXEC_TIMEOUT_MS = 8000;
// Writing the clipboard with `wl-copy` + reading it back with `wl-paste` (lib/clipboard-text.js), each step.
const CLIPBOARD_TIMEOUT_MS = 3000;
// `bluetoothctl connect/disconnect/trust` (lib/exec.js `BT_TIMEOUT_OPTS`). A successful connect is usually
// ~1 s; for an unreachable device BlueZ's "page timeout" fails by itself after ~5 s — this is only a safety
// net against a rarer ("connection busy") hang.
const BT_CONNECT_TIMEOUT_MS = 12000;
// One pairing from the UI as an interactive `bluetoothctl` session (lib/bluetooth/bt-pair-session.js): BlueZ waits 60 s for the
// agent's answer (a PIN typed on the on-screen keyboard) + the pairing itself. The device forgotten since the scan (BlueZ drops an
// unpaired one 30 s after discovery) is searched again for at most `BT_PAIR_RESCAN_MS`; after stdin EOF bluetoothctl quits by itself,
// a kill only after `BT_SESSION_EXIT_GRACE_MS`.
const BT_PAIR_SESSION_TIMEOUT_MS = 90000;
const BT_PAIR_RESCAN_MS = 12000;
const BT_SESSION_EXIT_GRACE_MS = 2000;
// `bluetoothctl --timeout N scan on` exits by itself after N s; this much slack on top.
const BT_SCAN_GRACE_MS = 8000;
// Disconnecting the BT controllers before a user quit (lib/bluetooth/quit-disconnect.js): the device list + one parallel
// `bluetoothctl disconnect` per pad, usually well under 1 s — a stuck one must not hold the quit for longer than this.
const QUIT_GAMEPAD_TIMEOUT_MS = 8000;
// Wi-Fi (lib/network/wifi.js): `nmcli dev wifi list --rescan yes` takes ~6 s (measured on the laptop);
// connecting also waits for a DHCP lease — `nmcli --wait` is 5 s shorter than this.
const WIFI_SCAN_TIMEOUT_MS = 15000;
const WIFI_CONNECT_TIMEOUT_MS = 40000;
// The quick flatpak queries (`list`/`info`/`ps`) — shorter than the general one: catalog detection runs
// in parallel for every entry, one slow call must not drag the list.
const FLATPAK_QUERY_TIMEOUT_MS = 5000;
// `flatpak remote-add` (quick, network-bound) and the `flatpak install` of a small Vulkan-layer extension (lib/flatpak/flatpak-vulkan-layer.js).
const FLATPAK_REMOTE_TIMEOUT_MS = 25000;
const FLATPAK_INSTALL_TIMEOUT_MS = 300000;
// The in-app install of a launcher (lib/launcher-list/flatpak-installer.js, one `flatpak install -y` per app): stopped only when flatpak
// prints nothing for `_IDLE_MS` — its progress line comes several times a second while it downloads, so a slow but progressing download
// of a runtime (hundreds of MB) is never cut off; `_MAX_MS` is the last resort against a run that never ends. A network error is
// retried once, `_RETRY_DELAY_MS` later.
const FLATPAK_APP_INSTALL_IDLE_MS = 5 * 60000;
const FLATPAK_APP_INSTALL_MAX_MS = 2 * 3600000;
const FLATPAK_INSTALL_RETRY_DELAY_MS = 5000;

// `lutris --list-games --installed --json` (~0.6-0.7 s on the machine).
const LUTRIS_LIST_TIMEOUT_MS = 8000;
// RetroArch's own `--scan=<folder>` of one game-folder system (lib/emu-setup/retroarch-scan.js): ~2 s for one ROM on the machine, but it
// hashes every file against its database — a big folder on NFS takes minutes.
const RETROARCH_SCAN_TIMEOUT_MS = 10 * 60000;
// Recognizing + copying the BIOS folder's files (lib/emu-setup/bios-import.js): small local files; the limit guards a hung NFS.
const BIOS_IMPORT_TIMEOUT_MS = 60000;

// Self-update (lib/update/self-update.js): `git fetch`/`pull` is network-bound; `npm install` may download
// the ~280 MB binary on an electron version change; the rollback's `git reset --hard` (bootstrap.js) is local.
const GIT_FETCH_TIMEOUT_MS = 25000;
const NPM_INSTALL_TIMEOUT_MS = 300000;
const GIT_RESET_TIMEOUT_MS = 15000;
// Dependency hygiene (lib/update/dep-health.js): `npm outdated` / `npm audit` — network-bound, informational only.
const NPM_QUERY_TIMEOUT_MS = 30000;

// Installing missing system packages from the launcher (lib/host-deps/host-packages.js): the polkit password
// prompt + the package manager download together — the user may be sitting at the password dialog.
const HOST_PACKAGE_INSTALL_TIMEOUT_MS = 15 * 60 * 1000;
// lsfg-vk 2.x install (lib/frame-gen/lsfg-install.js): the release tarball download (~0.6 MB) + listing/unpacking it with `tar`.
const LSFG_DOWNLOAD_TIMEOUT_MS = 60000;
const LSFG_EXTRACT_TIMEOUT_MS = 60000;

module.exports = {
    EXEC_TIMEOUT_MS, CLIPBOARD_TIMEOUT_MS, BT_CONNECT_TIMEOUT_MS, BT_PAIR_SESSION_TIMEOUT_MS, BT_PAIR_RESCAN_MS, BT_SESSION_EXIT_GRACE_MS,
    BT_SCAN_GRACE_MS, QUIT_GAMEPAD_TIMEOUT_MS, WIFI_SCAN_TIMEOUT_MS, WIFI_CONNECT_TIMEOUT_MS, FLATPAK_QUERY_TIMEOUT_MS, FLATPAK_REMOTE_TIMEOUT_MS,
    FLATPAK_INSTALL_TIMEOUT_MS, FLATPAK_APP_INSTALL_IDLE_MS, FLATPAK_APP_INSTALL_MAX_MS, FLATPAK_INSTALL_RETRY_DELAY_MS,
    LUTRIS_LIST_TIMEOUT_MS, RETROARCH_SCAN_TIMEOUT_MS, BIOS_IMPORT_TIMEOUT_MS, GIT_FETCH_TIMEOUT_MS, NPM_INSTALL_TIMEOUT_MS,
    GIT_RESET_TIMEOUT_MS, NPM_QUERY_TIMEOUT_MS, HOST_PACKAGE_INSTALL_TIMEOUT_MS, LSFG_DOWNLOAD_TIMEOUT_MS, LSFG_EXTRACT_TIMEOUT_MS,
};
