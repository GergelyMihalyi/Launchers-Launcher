# Displays, audio, TV (CEC) and TV mode

Code: `lib/output/*`, `lib/ipc/output-ipc.js`, `lib/ipc/tv-mode-ipc.js`, `lib/sidecars/tv-mode-enter.js`,
`bin/launchers-launcher-bt-trigger.sh`, `bin/tv-mode-enter.sh`. Config: the `display` and `tvMode`
keys ([config-keys.md](config-keys.md)).

**Name:** the user-facing name is **Couch mode** (renamed 2026-12-05 in the i18n tables, the Settings menu labels and the user
docs). Only the visible strings changed: the code, the config keys (`tvMode`, `tvExitHold`), the i18n keys, the sidecar, the
`bin/` scripts, their log lines and these dev docs keep `tv` / "TV mode" (renaming them would need a config migration and
touches the installed units' `ExecStart`).

## Contents

- [The TV-mode lifecycle](#the-tv-mode-lifecycle)
- [Closing programs on entry](#closing-programs-on-entry)
- [The window during the startup switch](#the-window-during-the-startup-switch)
- [Monitor backends](#monitor-backends)
- [Audio](#audio)
  - [The startup sink follows the startup monitor](#the-startup-sink-follows-the-startup-monitor)
- [CEC](#cec)
- [Leaving TV mode](#leaving-tv-mode)
- [Machine facts](#machine-facts)

## The TV-mode lifecycle

1. A Bluetooth controller connects → the root-free `systemd --user` unit
   (`launchers-launcher-bt-trigger.service`, `ExecStart` straight from the repo) sees
   `Connected: <true>` on `gdbus monitor --system --dest org.bluez`
   ([devices.md](devices.md#bluetooth)). A one-off startup sweep (`sweep_connected`) also walks
   `bluetoothctl devices Connected`, because a controller that auto-reconnects during boot, before
   login, produces no transition signal. **Once per user-manager lifetime** (2026-12-09): a marker in the runtime folder holds
   `$MANAGERPID`, so a restart of the unit (a script edit, a `Restart=` respawn, install.sh after a move) does not sweep again —
   it used to run a full TV-mode entry over the desktop with the pad connected and the launcher closed.
2. Guards, in order: automatic start enabled (`controllerAutostart` sidecar), 15 s per-MAC
   debounce, launcher not already running (the watcher's `$XDG_RUNTIME_DIR/launchers-launcher.lock` naming a live launcher process —
   [install-update.md](install-update.md#bin-scripts-and-where-they-run-from) —, or the repo's own Electron process for a start without the
   watcher), the device is a gamepad
   (`Icon: input-gaming`), and it is the main controller (sidecar MAC; empty = any).
3. `bin/tv-mode-enter.sh` closes the configured programs (from the `tvMode` sidecar) and sends
   `launch` to the watcher socket (`printf 'launch' | ncat --send-only -U <socket>`).
4. The launcher starts, creates its window **hidden**, applies the startup monitor and sink while the page loads
   (`applyStartupOutputs`, `lib/output/startup-outputs.js`), shows the window only after that
   ([below](#the-window-during-the-startup-switch)) and — only when the startup monitor *is* the TV — powers the TV on over
   CEC (`maybePowerOnTv`). **Monitor/audio switching and CEC are done by the launcher itself; no
   `bin/` script does them any more.**
5. Leaving: hold ○ (default 5 s, `tvExitHold`) → `exit-tv-mode`.

`launchers-launcher-bt-trigger.sh` is a long-running `while true` watcher: **editing it does not
affect the running process** — restart it with
`systemctl --user restart launchers-launcher-bt-trigger.service`. `tv-mode-enter.sh` starts fresh on
every trigger, so an edit is live at the next one. The old udev → root chain was removed in
September 2026 (it needed root and a `sudo` call that silently failed from a user process).

## Closing programs on entry

The `tvMode` key holds three lists, mirrored into the `launchers-launcher-tvmode` sidecar (`lib/sidecars/tv-mode-enter.js`, `0600`)
that `bin/tv-mode-enter.sh` reads at every entry, before it asks the watcher to start the launcher. **An entry is only a controller start**
(step 1–3 above): a start from the icon / at login / by hand runs none of it — hence the item's name (2026-12-10, user decision; it was
"Close apps on Couch mode") and its place right under *Start on controller connect*; with that switch off the subview heads the list
with a warning (`sv.tvAutostartOff`).

| List | Sidecar line | The script runs | Set in Settings → TV mode → Apps to close on controller start |
|---|---|---|---|
| `closeFlatpak` | `flatpak <app-id>` | `flatpak kill <id>` (only if `flatpak ps` lists it) | the running flatpak apps + the selected ones as checkboxes |
| `closeNative` | `native <name>` | `pkill -u <uid> -TERM -x <name>` | typed on the on-screen keyboard (✕ edits, △ twice removes); the `(RUNNING)` badge is the user's processes in /proc (`runningProcessNames`, = `ps -u <uid>`) |
| `preCommands` | `cmd <shell>` | `bash -lc '<cmd>'` (only from a trusted sidecar; stdin `/dev/null`, at most 60 s) | **shown and removable only** (△ twice) — added by hand in `config.json` |

- **A native name is the kernel's process name** (`/proc/<pid>/comm`, what `ps -e` shows): **cut to 15 characters**, because
  `pkill -x` compares only those (`pgrep` warns and matches nothing for a longer pattern — `akonadi_birthdays` → `akonadi_birthda`).
  `nativeProcessName` is the one rule, for the `set-tv-mode` payload AND for a hand-edited config at serialization: only
  `[A-Za-z0-9._+-]`, not starting with `.`/`-`/`+` (`pkill` reads the name as a regex — `.*` would hit every process of the user —
  and a leading `-` as an option), and **not a protected name** (`PROTECTED_PROCESS_NAMES`: the compositor / shell / session
  manager, D-Bus, PipeWire, the shells and tools the script itself runs on, the launcher's own chain — `launchers-launc`,
  `tv-mode-enter.s`, `electron`). A refused entry comes back in the `tv-mode-changed` payload's `rejected` (`invalid` / `protected`,
  own toast). The script repeats the plain-name check and escapes `.` / `+` before `pgrep`/`pkill` (defence in depth).
- **A flatpak entry is an app id, on both paths:** `lib/validate.js` `flatpakAppId` (≥ 3 dot-separated parts, no leading `-`) filters
  the `set-tv-mode` payload AND a hand-edited `closeFlatpak` at serialization, so `--all` / a pattern never becomes a `flatpak kill`
  argument (the script's `flatpak ps` match is a second gate).
- **A `cmd` line cannot take the other lines or the start with it** (2026-12-08): the script reads the sidecar on fd 3 and runs a
  `cmd` with stdin `/dev/null` — before, it inherited the loop's stdin, so a command that reads it (`read`, `ssh`, `ffmpeg`, `mpv`,
  `docker compose`) swallowed the lines after it (measured: a `cmd read -r x` ate the next `native …` line). Each `cmd` runs under
  `timeout` (`CMD_TIMEOUT_SEC`, 60 s, then SIGKILL 5 s later; `TV_MODE_CMD_TIMEOUT` for tests): a hanging command used to hold the
  launcher's start back for good. The flatpak check matches the app id literally (`grep -qxF`), the flatpak calls have a 10 s limit. The 1 s pause before the start
  message (`SETTLE_SEC`) is `TV_MODE_SETTLE_SEC=0` in the tests.
- **`preCommands` are never added from the renderer** (user decision 2026-12-05): every other payload gate refuses a shell from the renderer
  (`checkLauncherPayload` forbids `bash`/interpreters, the per-game launch options are split without a shell) — a `set-tv-mode`
  `preCommands` list is only allowed to *drop* current entries (`setTvMode` keeps the current commands the payload still names).
  The on-screen keyboard has no `|`, `>`, `<` anyway.
- There is deliberately **no `pkill -f`** anywhere (a pattern such as `vscode` once killed a system-wide VS Code).
- **Verified on the machine** (2026-12-05): a native program added in the subview is closed on TV-mode entry, and the armed △ removal (the first press arms, the second removes) works with a real pad.

## The window during the startup switch

**A window that loses its output while it is being mapped never shows up** (2026-09-24, Electron 44, KDE Wayland: "no picture, it
only turned off a monitor") — so the window must not be *on* any output while the startup profile switches them. Until 2026-12-05
the window was simply created after `applyStartupOutputs`; since then (`lib/startup/window-reveal.js`) it is **created hidden
at `appReady`**, its page loads during the switch, and `revealAfterOutputs` shows it once the outputs settled (capped by
`STARTUP_OUTPUTS_MAX_WAIT_MS`, 7 s — a stuck `kscreen-doctor` / `pactl` must not keep it hidden; safe mode skips the outputs
and shows it at once).

- **Not `fullscreen: true` in the constructor** (`lib/window/main-window.js`): on Linux Electron's `SetFullScreen` *shows* a hidden
  window in the fullscreen state, so `show: false` + `fullscreen: true` maps the window at once — the race would stay. The
  window is created `show: false` only, and the reveal is `setFullScreen(true)` (+ `show()` only if that left it hidden): it maps
  straight in fullscreen, no windowed frame first. Checked 2026-12-05 on a nested, virtual KWin (`kwin_wayland --virtual`,
  Electron 45) under Wayland and X11 (Xwayland): `isVisible()` false until the reveal, then fullscreen at the output's size. A
  hidden Wayland window has no `xdg_toplevel` at all (Chromium creates it on show), so the compositor cannot place it on an output.
- **After the reveal only:** the KWin move to the startup monitor (KWin cannot see a hidden window — `afterReveal`, together with
  `did-finish-load`), and a `second-instance` `show()` is ignored until then.
- **The page runs while hidden** (`paintWhenInitiallyHidden`): the renderer counts as visible, so the boot splash would play
  unseen — `startup-window-shown` restarts its animations (`renderer/boot/boot-splash.js`). The hidden page lays out at the
  default 800×600 until the reveal; the UI is sized by CSS (`vh`), so the resize is harmless.
- **Gain:** the renderer load (~380 ms from window creation to the drawn home screen on the author's PC, `[startup]` log
  2026-12-05) overlaps the switch (~120 ms there without a real switch, 250–500 ms with one on the T410). Startup marks:
  `windowCreated` → `outputsApplied` → `windowShown`.
- **Machine test pending:** a real boot into TV mode on the author's KDE 2-monitor PC ([open-items](open-items.md#waiting-for-a-machine-test)).
  If the picture ever stays dark at startup, the old order is one revert of this change away.

## Monitor backends

`lib/output/displays.js` is DE-independent (`applyStartupMonitor`, `captureDesktopSnapshot` at every start, `restoreMonitors`,
`activeLayoutPlan`/`restoreActiveMonitors`). A switch is a `LayoutPlan` `{ order, disable }`
(`order` enabled, first = primary; `disable` turned off; everything else untouched). The backend is
chosen with `lib/desktop-env.js`; both implement the whole `DisplayBackend` interface (`listMonitors`, `applyLayout`,
`outputGeometry`) — KDE's `outputGeometry` is `null` (the window is moved by the KWin script there), so the caller needs no
capability check:

- **KDE** (`displays-kde.js`): `kscreen-doctor -j` → `parseMonitors`; `kscreenArgs(plan)` builds
  `output.<n>.enable` + `priority.<i>` / `output.<n>.disable`. `priority` is an **int, 1-based**
  (1 = primary), `0` for a disabled output (sorted last in snapshots).
- **GNOME** (`displays-gnome.js` — the busctl calls; the pure state parser + config builder: `mutter-config.js`): Mutter
  `org.gnome.Mutter.DisplayConfig` over
  **`busctl --user --json=short`** with **`LC_ALL=C`** (`strtod` in the Hungarian locale does not read
  `1.25`). The GVariant text is never parsed. Verified on GNOME Shell 48.7 (X11 session plus a
  headless virtual-monitor shell): the smallest x/y must be 0 ("positions are offset"), logical
  monitors must touch ("not adjacent"), scale must come from the mode's `supported_scales`, a disabled
  monitor has no `is-current` mode (use `is-preferred`), the serial does not change after apply,
  `layout-mode` 1 = logical (Wayland), 2 = physical (X11, `global-scale-required`).
  `applyLayout` uses **method 1 (temporary) on purpose**: the persistent method would raise GNOME
  Shell's own "Keep these display settings?" dialog, which a controller cannot answer — the
  launcher's own "Keep this display?" countdown covers it. Cost: after a hotplug Mutter may reload a
  stored layout. A stale serial gives `Access denied` → one retry. A freshly enabled monitor takes
  the preferred mode and scale; existing ones keep theirs; if nothing is disabled the existing layout
  stays and the new monitor goes to the right edge.
- Both backends return the same `Monitor` shape: `{ name, width, height, refresh, active, priority, label }`. `refresh` is the
  current mode's rate in Hz to 2 decimals (`roundHz`; kscreen `refreshRate`, Mutter mode `refresh`), `null` when unknown. Frame
  generation uses it to warn about a multiplier the display cannot show ([frame-gen.md](frame-gen.md#known-limits)).
- Window moves between outputs: KDE via a KWin script (`lib/window/window-to-output.js`); GNOME on
  X11 via Electron `setBounds` using the Mutter geometry mapped to an Electron display (the `label`
  is *not* the connector); GNOME on Wayland is skipped (accepted limit, see
  [platforms.md](platforms.md)).

Monitor switching (`lib/output/monitor-switch.js`) is serialised; "Keep this display?" runs a main-side countdown
(`MONITOR_CONFIRM_MS`, 15 s) and restores the previous layout without confirmation (with a second
attempt after the TV's CEC wake-up). With `keepOthers` the window is moved as well. A final switch makes the startup sink follow the
monitor ([below](#the-startup-sink-follows-the-startup-monitor)).

## Audio

`lib/output/audio.js` — `pactl` sink handling. **The system locale may be Hungarian, so always run
`pactl` with `LC_ALL=C`** (otherwise field names are `Név:`/`Leírás:` and parsing silently yields an
empty list). The default sink is addressed as `@DEFAULT_SINK@`; volume is stored per sink by
PipeWire, so a different percentage after switching device is expected. `applyStartupSink` is a
logged no-op for a sink that is not present (returns `false`). **The TV's HDMI sink only exists once the TV is awake** — after the
CEC power-on that is seconds *after* the launcher started (2026-11-02: three of ten starts logged `Startup audio device … is
unavailable` right after `TV power-on over CEC`, ~70 ms apart, and the sound stayed on the old device). So
`applyStartupOutputs` follows a `false` with `waitForStartupSink` **in the background** (re-checks every
`STARTUP_SINK_POLL_MS` × `STARTUP_SINK_POLL_TRIES`, 1 s × 30; the window does not wait for it) and switches as soon as the
sink appears. It gives up if the *default* sink changed meanwhile while the target is still absent (the user chose something
else — never override that). It polls whether or not CEC was used (the TV may be switched on with the remote too). `changeVolume(delta)` steps with the `volumeMax` ceiling
(`stepVolume`); the renderer supplies the step size in `delta`.

### The startup sink follows the startup monitor

User decision 2026-12-10 (review X5-2): an HDMI/DP sink plays on one monitor, so a startup sink of another monitor is wrong after a
change of the startup monitor — on 2026-12-02 the startup monitor was DP-3 while the saved sink was still HDMI-A-1's `…extra3`, and
every start logged `Startup audio device … did not appear`. Now, once a switch is **final** (no "Keep?" question → right after it;
with the question → on ✕; never on a revert), and also when the current startup monitor is picked again (that mends an old mismatch),
`lib/output/startup-sink-follow.js` re-checks the saved sink in the background (`STARTUP_SINK_POLL_MS` × `STARTUP_SINK_POLL_TRIES`: a
disabled monitor's sink lingers a moment, a woken TV's appears seconds later):

- **The tie:** PipeWire sets an HDMI/DP sink's `alsa.name` to the monitor name of the ELD (`parseSinks` → `monitorName`, only for an
  `hdmi-…` profile; the kernel's own PCM name stays `HDMI 3`), and the connector's EDID carries the same name in its 0xFC descriptor
  (`lib/output/monitor-edid.js`, from `/sys/class/drm/card*-<connector>/edid` — KMS keeps it for a connected, disabled output; Mutter's
  `HDMI-1` is the kernel's `HDMI-A-1`). Measured here: HDMI-A-1 = `SAMSUNG` = `…extra3`, DP-3 = `LG TV SSCR2`. A sink with no ELD (no
  monitor) or two sinks of the same name match nothing — no guessing.
- **Switch:** the saved sink is HDMI/DP (`.hdmi-` in its node name — it is judged also once it is gone), it is not the new monitor's
  own, and either `keepOtherMonitors` is off or the saved sink is gone → the own sink becomes the default sink and `display.sink`,
  and `audio-sink-changed` carries `startupFollowed` (a warning toast, the startup view's marker moves).
- **No own sink in time** and the saved one is gone → only `audio-sink-changed` with `startupOrphan` (a warning; the config stays).
- **Never touched:** a USB / analog / Bluetooth startup sink, no saved sink, a sink still present beside kept monitors. A newer
  monitor switch (`cancel`) or a startup sink picked by hand meanwhile ends a running check silently.
- Not done at launcher start: `applyStartupOutputs` keeps waiting only for the saved sink (re-picking the startup monitor mends it).

## CEC

`lib/output/cec.js`. Most desktop GPUs have **no HDMI-CEC**, so everything is behind
`cecAvailable()` (cached: a `/dev/cec*` node exists **and** `cec-ctl` is on `PATH`);
`get-tv-capabilities` → `{ cec }` (DDC/CI is deferred, [open-items.md](open-items.md)). The user is in
the `video` group, so no sudo.

- **Power on:** `powerOnTv(target)` is **fallback-only**: first `cec-toolbox on` (present on the
  author's machine), otherwise raw `cec-ctl -s --playback -o PC -t<target> --image-view-on`. `standbyTv` sends
  `--standby`.
- **⚠️ `cec-ctl` exits 0 whether or not anyone heard it** — a `Tx, Not Acknowledged` message and an unconfigured adapter
  ("Adapter is unconfigured, please configure it first.", nothing sent) both end with exit code 0, and `cec-toolbox` only returns its
  last command's code. So a successful power-on call proves nothing; **`powerOnTvVerified`** (`lib/output/startup-outputs.js`) asks
  the TV's state after each attempt (`queryPowerStatus` = `--give-device-power-status`, `parsePowerStatus` → `on` / `standby` /
  `to-on` / `to-standby`, `null` = no answer) `CEC_POWER_ON_VERIFY_MS` (2.5 s) later, and sends the power-on again until the TV
  reports `on` / `to-on`, `CEC_POWER_ON_TRIES` (3) attempts in all. Each answer is logged (`TV power-on over CEC: the TV reports
  "to-on" (attempt 1/3)` / `reports nothing`) — the log tells a TV that did not hear it from a launcher that did not try.
- **A failed power-on does not stop the output switch** (user decision 2026-12-08): after `CEC_POWER_ON_TRIES` unanswered attempts
  the startup profile is still applied and the desktop monitor goes off. There is no fallback to the desktop monitor; the way back
  is the TV-mode exit (○ held), which restores the `desktop` profile.
- **The DP CEC-tunnel adapter comes and goes** (amdgpu over a DP→HDMI adapter, `Adapter Name : DP-3`, caps include `Needs HPD`):
  the kernel registers it anew (`Registered IR keymap rc-cec` in the journal) whenever the TV's link comes back, and a new
  adapter is **unconfigured** (`Logical Address Mask : 0x0000`) — hence `--playback -o PC` (the same OSD name as `cec-toolbox`)
  in front of every raw command of the launcher: it claims a logical address first, in the same call. `cecAvailable()`'s cache
  only answers "is there CEC hardware at all".
- **Which connector is the TV:** `kscreen-doctor` gives **no** connector type (all outputs are `type: 14`, `model: null`, all `DP-*`), so a TV cannot be recognised from it; the
  `Adapter Name : <connector>` line of a bare `cec-ctl` says on which connector the CEC device — the TV — hangs, which makes the rule self-configuring and free of hard-coded names
  (the old `tv-mode` script woke the TV unconditionally, even when the user wanted the desktop monitor). The wake-up now happens ~2–4 s later (Electron boot) than the old udev script.
- **When** (`maybePowerOnTv`, at `whenReady` before the window and when the user picks the TV as
  the active monitor — fire-and-forget there, because `cec-ctl` can take up to 8 s; **both before the output switch**): (1) no CEC →
  logged no-op; (2) `cecPowerOn === false` → skip; (3) `tvIsStartupMonitor` → power on at once;
  (4) otherwise the `Adapter Name : <connector>` line of a bare `cec-ctl` is compared with
  `display.monitor` — the adapter's connector is where the TV hangs — and only on equality the TV is
  woken (in desktop mode the startup monitor is the ultrawide, not the TV). Switching back to a
  desktop monitor does **not** send standby (intentional).
- **Before the switch, not after** (live, 2026-12-05): picking the standby TV in Settings sent the power-on only *after*
  `kscreen-doctor` had turned its output on and `verifyLayout` had checked it — and the TV stayed dark, while the startup power-on
  (sent right at `whenReady`, before the outputs switch) has always worked. The journal showed the DP→HDMI adapter link-training
  to the standby TV (`PCON TX link training has not finished`) and the CEC adapter registered anew only when the TV was switched
  on by hand ~20 s later. So `switchMonitor` (`lib/output/monitor-switch.js`) now calls `maybePowerOnTv` right after writing
  `display.monitor`, before `applyStartupMonitor` — the same order as at startup — and the verified retries cover a first
  message that is still lost.
- **TV volume/mute over CEC:** removed 2026-12-06 (no UI called it since the main-menu Square/L2/R2 binding was dropped) — the
  command line for a future rebind is in [history.md](history.md).
- **Standby on exit:** `display.standbyOnExit` → `standbyTv` after the cleanup (4 s, best effort).

## Leaving TV mode

`exit-tv-mode` (`lib/ipc/tv-mode-ipc.js`; the orchestration is `lib/output/tv-mode.js` — not to be confused with the *entry*
sidecar `lib/sidecars/tv-mode-enter.js`; there is no hard-wired sink/connector fallback) restores the desktop **directly from the main process**
(no sudo, no script — an earlier `sudo tv-mode-exit.sh` silently failed because a user process
cannot answer the password prompt). Two independent best-effort steps run with
`Promise.allSettled` + `withTimeout`; failures go to the log; finally the injected `quit()` callback (so the lib stays
Electron-free) — the shared user quit, which disconnects the BT controllers first while `disconnectOnExit` is on
([devices.md](devices.md#controllers-off-when-the-launcher-quits); until 2026-12-10 a third, unconditional step here):

- **Monitors** (`restoreMonitors`): from `display.desktop.monitors` only — connected outputs listed
  there get `enable` + `priority.<i+1>`; if none of the saved monitors is connected → no-op (the
  screen must not go dark) **— but only after re-checking for ~4 s** (`MONITOR_RESTORE_RETRY_MS` × `…_TRIES`). A monitor the
  launcher itself disabled can flap its hotplug line: the ultrawide on HDMI-A-1 disconnects/reconnects roughly every 5 s while it
  gets no signal (journal: `Removing connected display on bus 5` / `Adding connected display` from powerdevil, 2026-11-02), and
  the first TV-mode exit landed in the ~1 s gap → `none of the saved monitors is connected`, desktop left on the TV. A switch that
  fails because the output dropped between query and apply is retried too. The final no-op line names what *was* connected; `disableOthers` (default true) disables connected outputs not in the list
  (typically the TV). **No hard-coded connector fallback**: no `desktop` profile → logged no-op.
- **Audio** (`restoreDesktopAudio`): from `desktop.sink` only; missing → logged no-op. The desktop sink
  is often the desktop monitor's **own HDMI/DP audio**, which only reappears once the monitor step (running
  in parallel) has enabled that monitor again — so the exact saved name is **re-checked for up to ~4 s**
  (`TV_EXIT_SINK_POLL_MS` × `…_TRIES`, but at most `…_BUDGET_MS` = 4 s from the step's start, monotonic — slow `pactl` calls
  must leave the switch room inside the step's 6 s limit). Only then `resolveDesktopSink` falls back to a sink starting with
  the saved name minus its trailing digits (≥ 12 chars; derived from the saved name, never
  machine-specific), and **never to the default sink at exit** (the TV-mode sink being left). The
  `extraN` suffix names a *connector*, so the TV's HDMI sink on the same GPU shares the desktop
  monitor's prefix: before the wait, every logged exit (2026-11-09, -14, -20) "restored" to the TV
  (`the saved sink (…extra3) is gone → …extra2`). The switch itself is `setAudioSink` (default sink +
  moving `sink-input`s).

**Desktop snapshot:** at *every* start `captureDesktopSnapshot()` (first thing in
`applyStartupOutputs`, before switching to the TV) overwrites `desktop` with the currently active
monitors (sorted by priority) and `pactl get-default-sink`, so exit always restores the state from
before *this* session (TV-mode entry is always a fresh process start). `sink` defaults to the
previously saved value (a transient `pactl` failure must not null it); `disableOthers` is inherited.
Two guards prevent a wrong overwrite: `desktop.pinned === true`, and "the only active monitor is
the saved startup monitor" (`refreshDesktopModeSink`). That is either a restart while in TV mode
(crash-restart / `second-instance`; the profile names other monitors → kept as it is) or **desktop
mode**, where the startup monitor *is* the desktop's only monitor (`desktop.monitors` = `[monitor]`):
there only the sink is refreshed, unless the default is the startup sink `display.sink` (already
applied by an earlier start of the session). Before 2026-12-09 desktop mode skipped the snapshot
altogether, so a TV-mode exit restored the sink of an older session.
**Known, unfixed edge case:** with `keepOtherMonitors: true`, a crash-restart during TV mode with 2+
active monitors defeats the second guard (it only checks `active.length === 1`) and would record
the TV layout as the desktop one; `keepOtherMonitors` is not on on the author's machine. A crash
**during a game** no longer gets here: the next run takes the game's session over and skips the
startup outputs altogether ([launching.md](launching.md#a-crash-during-a-game)).

## Machine facts

The author's desktop: DP-1 = 4K (priority 2), DP-3 = LG ultrawide 2560×1080 (priority 1),
DP-2 (priority 3). These are examples only — nothing is hard-coded; a `desktop` profile and the
connectors always come from the live machine.
