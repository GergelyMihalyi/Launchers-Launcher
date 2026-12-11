# Platforms: KDE, GNOME, X11, Wayland, distros

The project started as a single-machine kiosk (KDE Plasma on Wayland) and now supports GNOME as well. The selection
mechanism is in [infrastructure.md](infrastructure.md#environment-detection) (`desktopEnv()`, `pickOzonePlatform()`);
this page records what differs per platform and what has been verified where.

## What depends on the desktop environment

| Feature | KDE (and `unknown`) | GNOME |
|---|---|---|
| Monitor switching | `kscreen-doctor` (`displays-kde.js`) | Mutter `DisplayConfig` via `busctl` (`displays-gnome.js`), **temporary** apply |
| Activating a foreign window (switch to a running launcher / resume) | KWin `WindowsRunner` over `gdbus` | **not possible** (no public API) — falls back to a normal launch; single-instance apps (Steam, Heroic, Lutris) raise themselves |
| Moving the launcher window to an output | KWin script | X11: Electron `setBounds` with the Mutter geometry; **Wayland: skipped** (no client positioning) |
| Do not disturb | `kde-inhibit --notifications` | `show-banners` gsetting (+ marker file and startup `recover()`) |
| Self-test required commands | + `kscreen-doctor` | no `kscreen-doctor` (`busctl` is part of systemd) |

`unknown` takes the KDE path. Logged as `[desktop] <de> (XDG_CURRENT_DESKTOP=…)`; shown in Diagnostics → Desktop environment.
`install.sh` `is_gnome()` also skips `kscreen-doctor`.

**Details worth remembering:**
- `systemd-inhibit` is **not** a Do-not-disturb alternative: it blocks sleep/idle only, not notifications (the original
  GNOME plan assumed it and was corrected).
- GNOME's persistent apply (method 2) would raise GNOME Shell's own "Keep these display settings?" dialog, which a
  controller cannot answer (reported live on the T410, 2026-09-26); the temporary apply (method 1) is therefore used and the
  launcher's own "Keep this display?" covers the confirmation. **The price:** after a hotplug (e.g. the TV woken over CEC)
  Mutter may reload the layout *stored* in `~/.config/monitors.xml` — to be tried on GNOME with a TV.
- A GNOME Shell extension would be a possible extension later but needs an install step and may break per Shell version —
  not built.
- On GNOME/X11 the Electron `label` of a display is **not** the connector name (on the T410 "Built-in display" / "VP201b"),
  but `bounds` equals the Mutter logical position exactly (measured), so the move maps by geometry
  (`pickDisplayForGeometry`). The move: leave fullscreen (waits for `leave-full-screen`) → `setBounds` → fullscreen again;
  it waits for a just-enabled monitor to appear in Electron.

## Wayland vs X11 (ozone)

The Wayland **socket's existence** decides (`$WAYLAND_DISPLAY`, else `$XDG_RUNTIME_DIR/wayland-0`, else the lowest `wayland-<n>`
found in the runtime dir — `bin/start-plan.js` hands it to `bin/start.sh`, which exports it as `WAYLAND_DISPLAY`, so Chromium, `kscreen-doctor` and spawned games
all connect to it; `lib/exec.js` `sessionEnv` does the same for its fallback), then `DISPLAY` /
`/tmp/.X11-unix/X*` → `x11` (and it fills a missing `DISPLAY`), nothing → `wayland`; `LAUNCHERS_LAUNCHER_OZONE=wayland|x11`
overrides. **Never decide from `XDG_SESSION_TYPE`/`WAYLAND_DISPLAY`, never hard-code `--ozone-platform` in `package.json`**
(on an X11 machine, e.g. GNOME on Xorg, that is an immediate SIGTRAP; `test/contracts/window-hardening.test.js` guards it).
**Chromium picks the ozone platform before any JS runs**, so a `main.js` `appendSwitch('ozone-platform')` is too late (a
watcher start with no environment chose x11 → `Missing X server or $DISPLAY` → SIGTRAP, 2026-09-29): the start goes through
`bin/start.sh`, which passes the `bin/start-plan.js` decision as a CLI switch. Log: `[ozone] <platform> — <reason>`; Diagnostics → Graphical
platform. **Never assume `wayland-0`** (2026-11-02: KWin got `wayland-1` for a whole boot; the launcher chose x11, and `kscreen-doctor`,
pointed at the nonexistent `wayland-0`, saw no monitors — "Startup monitor (DP-2) is not connected", no TV switch, no desktop
profile recorded). The 11 September SIGSEGV was caused by the missing `ozone-platform=wayland`, not by the GPU.

**Chromium's Wayland colour management stays on** (feature `WaylandWpColorManagerV1`, default). Electron 44 and 45 both tag the
window's surface as sRGB through `wp_color_manager_v1`, and KWin (6.8, SDR output) converts it to the output, which lifts the
darkest tones a little (`#0E1120` → `#161825` on a KWin screenshot). **Turning the feature off made the UI visibly darker**
(untagged = no conversion; tried and reverted 2026-12-04). The stderr line `wayland_wp_color_manager … Unable to set image
transfer function` (Electron 45, at startup — in the watcher log too) is harmless: the picture is identical to Electron 44. **Comparing colours
objectively:** a visible fullscreen window + a KWin screenshot (`spectacle -b -n -m -o x.png`) under each version, then the
pixel values; an offscreen `capturePage` never passes through KWin's colour pipeline, and the agent sandbox has no GPU at all
(the probe must run outside it). Measured 2026-12-04: Electron 44 and 45 pixel-identical on the real UI.

## Harmless Chromium stderr at startup

Lines Electron prints on a normal start (terminal `npm start`, or the watcher log). None of them is a launcher error; check this list
before chasing one.

| stderr line | What it is | Action |
|---|---|---|
| `wayland_wp_color_manager.cc … Unable to set image transfer function.` + `Failed to populate image description for color space {…SRGB…}` | Chromium's Wayland colour management (above); Electron 45, every start | none — the picture is identical to Electron 44 |
| `base/nix/mime_util_xdg.cc … Invalid mime.cache file does not contain null prior to ALIAS_LIST_OFFSET=44` | an **empty user MIME database** some other program left in `~/.local/share/mime/` (empty `packages/`, a header-only 96-byte `mime.cache`). Electron 45's Chromium rejects a header-only cache and skips it; the system `/usr/share/mime` is still used. The launcher never writes there | on the machine: delete `~/.local/share/mime/` (it holds no data; a program that installs a MIME type recreates it). Seen from 2026-12-04, removed 2026-12-06 |
| `gpu_persistent_cache.cc … Persistent cache error: 1` | the GPU shader disk cache (`~/.config/launchers-launcher/GPUPersistentCache/`, SQLite). `1` = `persistent_cache::TransactionError::kConnectionError`: only logged — the lookup counts as a miss, or the write is dropped; only `2` (`kPermanent`) is escalated | none for a one-off (seen once, 2026-12-06; the db passed `pragma integrity_check`). On every start: delete `GPUPersistentCache/`, Chromium rebuilds it |

## Distros

- `install.sh` / `host-packages.js` package maps cover Debian (apt), Fedora (dnf; **Nobara** reports `ID=nobara` with
  `ID_LIKE` containing `fedora`, which `distro_id()` maps to `fedora`), Arch (pacman). The Debian 13 packaged Node is 20.x,
  below `engines.node`, so the installer fetches an official Node into `~/.local/share/launchers-launcher/node` (no sudo).
  `LAUNCHERS_LAUNCHER_OS_RELEASE` overrides the os-release for tests.
- **KDE means Plasma 6.** The KWin scripts call Plasma 6's API (`workspace.windowList()`; Plasma 5 had `clientList()`), and the
  package maps give `kscreen-doctor` as the Plasma 6 package (`libkscreen-bin` on Debian / Ubuntu). **Kubuntu 24.04 (Plasma 5.27) is
  not supported**: apt cannot find `libkscreen-bin` and `install.sh`'s package step fails (smoke test, 2026-12-07). Ubuntu 24.04 with
  its default GNOME is fine (no `kscreen-doctor` needed); Kubuntu 26.04 has Plasma 6.
- Fedora: flathub is often only a **system** remote, so in-app `flatpak install --user` first runs
  `flatpak remote-add --user --if-not-exists flathub …`.
- Debian: NTFS/FAT mount options and the `libfuse2` requirement for AppImages are machine setup, not launcher code.
- A GPU on old Intel hardware (ThinkPad T410, OpenGL 2.1) triggers the automatic GPU fallback
  ([infrastructure.md](infrastructure.md#stability-safe-mode-fatal-errors-gpu-fallback)).

## Verified where (as of the last record)

- **KDE / Wayland (author's desktop):** the full path, including KWin scripts (6.7.5), CEC, TV mode, the BT trigger.
- **GNOME 48 / X11 (T410, Debian 13)**, one then two monitors: startup monitor switching to VGA-1 and back with "Keep
  this display?" confirmation; `keepOtherMonitors: true` (GNOME's dialog does not appear; the launcher window moves to the
  chosen monitor); expiry of the countdown restores the old layout; TV-mode exit restores the desktop layout; the flatpak
  Steam shown as running after the `flatpak ps` fix. Multi-monitor logic was also exercised against a **headless GNOME Shell on
  a private D-Bus** (`env XDG_RUNTIME_DIR=/tmp/gsrt dbus-run-session -- gnome-shell --headless --wayland --no-x11
  --virtual-monitor 1920x1080 --virtual-monitor 1280x720`; a short runtime dir is needed because the Wayland socket path
  is limited to 108 bytes; `dbus-launch` is absent — without it the commands would hit the real session bus). **The
  `XDG_RUNTIME_DIR` goes before `dbus-run-session`**, or the private bus's document portal takes the host's flatpaks down
  ([testing.md](testing.md#a-visible-window-without-taking-over-the-screen-a-nested-compositor)).
- **Not yet verified:** GNOME on **Wayland** (switching, expiry restore, TV-mode exit, Do not disturb, raising a running
  launcher), GNOME with a real TV (hotplug behaviour of the temporary apply), the KDE `kscreen-doctor` host-output sample, the
  `get-launchers-launcher.sh` one-liner (the GitHub repo is private as of 2026-09-25), and a hands-off install.
  The open checks are tracked in [open-items.md](open-items.md); a VM per distro / desktop with a checklist:
  [vm-testing.md](vm-testing.md).
