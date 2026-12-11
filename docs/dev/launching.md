# Launching games and apps

Code: `lib/launch/*` (state machine, window handling, running detection),
`lib/ipc/launch-ipc.js` (the `launch-*` handlers), `lib/ipc/launcher-manage-ipc.js`, `lib/ipc/flatpak-install-ipc.js`,
`lib/ipc/launcher-variant-ipc.js`, `lib/ipc/launcher-sections-ipc.js`, `lib/ipc/finish-setup.js`.

## Contents

- [Design: who knows what](#design-who-knows-what)
- [The launch state machine](#the-launch-state-machine)
- [The launch scope](#the-launch-scope)
- [A crash during a game](#a-crash-during-a-game)
- [Foreground guard and Do not disturb](#foreground-guard-and-do-not-disturb)
- [Switching to an already-running launcher](#switching-to-an-already-running-launcher)
- [Running detection and the ● RUNNING badge](#running-detection-and-the--running-badge)
- [Force close combo (PS + Select)](#force-close-combo-ps--select)
- [Cancel, resume, session summary](#cancel-resume-session-summary)
- [Launch handlers and argument builders](#launch-handlers-and-argument-builders)
- [Per-game launch options](#per-game-launch-options)
- [Heroic with frame generation or MangoHud](#heroic-with-frame-generation-or-mangohud)
- [RecompLauncher with frame generation or MangoHud](#recomplauncher-with-frame-generation-or-mangohud)
- [Closing the launcher after the game](#closing-the-launcher-after-the-game)
- [Steam games: the env wrapper](#steam-games-the-env-wrapper)
- [Failed launches](#failed-launches)
- [Window activation and moving (KDE)](#window-activation-and-moving-kde)

## Design: who knows what

`createLaunchController(deps)` knows neither Electron nor IPC: it gets a `getWindow()` getter
(the window can be recreated), the guarded `sendToRenderer`, callbacks (`recordUsage`,
`recordRecentGame`, `invalidateRecent`, `launchersPayload`, `onLauncherShown/Hidden`,
`onLaunchSequenceStart/End`, `activateWindow`, `raiseSteamBigPicture`) and optionally `spawn` /
`timings` / `now` overrides for tests. The handler bodies in `launch-ipc.js` get `spawnGame` /
`switchToRunning` injected the same way, plus pre-bound machine-specific thunks. The controller is built by
`lib/launch/launch-services.js` `createLaunchServices` (main.js section 5, one call with the `launch-ipc` channels:
`registerLaunchDomainIpc`, lib/ipc/ipc-groups.js): it supplies the host adapters (flatpak kill /
install check, the PS + Select force close, window activation, the Steam Big Picture raise, `debugChild` from
`LAUNCHER_DEBUG_CHILD`), the session bookkeeping (`lib/recent/session-refresh.js`) and do-not-disturb; `main.js` only hands over
its own state as `hooks` (`onLaunchSequenceStart/End`; `onLauncherShown/Hidden` = `lib/launch/launcher-watchers.js`: the running poller,
the install recheck and the evdev watcher run only while the window is in front — evdev stays on when hidden only for the PS + Select
force close).

**Elapsed time uses a monotonic clock** (`deps.now`, default `performance.now()`, CLOCK_MONOTONIC):
blur-hide minimum, quick-exit detection, external-PID watching and **playtime**. `Date.now()` used to
count a suspend during a game as playtime. Timestamps written into the config remain `Date`.

## The launch state machine

The machine lives in `lib/launch/launch-controller.js`: `spawnGame`, the return on every exit path,
`switchToRunning` and the ways to stop a launch (cancel, PS + Select). It hands the same merged timers (`T`) and
monotonic clock to its six parts:

| Part | Responsibility |
|---|---|
| `lib/launch/launch-child.js` | `createLaunchChild`: the ONE tracked child — `start()` spawns it with the session env (a native program in its own systemd scope: [The launch scope](#the-launch-scope)), and turns `spawn` / `error` / `close` into the controller's callbacks (`onSpawned`, `onReturn(delay?)`, `onTargetFailed`), ignoring a stale child's events (`runningChild` identity); the quick-exit report; `stop()` for the cancel; `current()` / `markKillRequested()` for the force close |
| `lib/launch/launch-window.js` | `createLaunchWindowControl`: stepping behind the app on blur (early-blur guard), hiding only on the fallback timer (steps 2–4 below), `coverDesktopWithLauncher` (step 6) and `hasYielded()` (the return delay) |
| `lib/launch/launch-session.js` | `createLaunchSession`: the session record — the playtime (`begin` on a real `spawn` / a successful switch, `end` in `bringToFront` → `{ closedAppId, summary }`) and the running game behind "▶ back to the game" (`active-session` push, `activate()` tries the window queries) |
| `lib/launch/external-process-watch.js` | `createExternalProcessWatch`: polling a PID we did not spawn ([Switching to an already-running launcher](#switching-to-an-already-running-launcher)) |
| `lib/launch/launch-return.js` | `createLaunchReturn`: bringing the launcher back — the ONE stored `scheduleBringToFront` timer with its delay (`hasYielded()`, the hand-over flag `setHandsOver`) and `bringToFront()` itself (steps 6–7 below) |
| `lib/launch/launch-force-close.js` | `createLaunchForceClose`: `forceCloseSession()`, the PS + Select step — the target is launch-child.js's `runningChild` (its `current()` getter), the processes are `lib/launch/force-close.js`'s ([Force close combo](#force-close-combo-ps--select)) |

It knows neither Electron nor IPC (the caller passes `sendToRenderer`, a `getWindow()` getter and callbacks; `spawn`, the window and
the timers are injectable). The flows across the parts are tested through the controller (`test/launch/launch-controller.test.js`),
each part also on its own (`test/launch/<part>.test.js`). The launched `child` is **not** killed when the launcher quits (game
progress would be lost).

`spawnGame({ appId, cmd, args, meta?, extra? })` (`GameLaunch` in `lib/types.js`; `extra` = `{ env?, name? }`) is shared by `launch-app` and every kind
of `launch-game` (Steam, Heroic, RetroArch, Lutris, the custom ROM folders, the registry emulators). `meta`
(`{ launcherId, key, name, cover, kind, params }`) is given only for sources
whose "recently played" is **recorded at launch time**; derived sources (Steam, RetroArch, PCSX2,
RPCS3, PPSSPP, DuckStation) have none.

1. The window **stays fullscreen throughout** (never `setFullScreen(false)`), so during the loading
   gap the opaque UI and the loading overlay hide the desktop/taskbar. The launched app's window lands
   above the launcher in KWin's stacking. **`spawnGame` first takes the focus** if the launcher does not
   have it (`takeFocus` → the foreground guard's `raise()`; the pad works on an unfocused window — a
   focus refused on the return, a dialog that kept it): without it no `blur` would mark the app's arrival
   (only the fallback hide) and the renderer would park its input at once (no hold ○ cancel). Not in
   `switchToRunning` — the running app's window is activated right away, our own activation would race it.
2. **Stepping behind the app (2026-12-07).** When the app has taken focus (the window's **`blur`**),
   `stepBehindApp()` leaves the launcher **mapped, fullscreen, behind the app** — no `hide()`. When
   the app's window goes, the compositor shows the launcher's last frame at once, so the desktop never
   shows. Until then the launcher was unmapped here, and the desktop showed from the moment the game's
   window closed until its process had exited (flatpak/bwrap teardown, Proton cleanup) and the re-shown
   window had painted (user report: "the desktop, then the closing screen, then the home screen").
   Stepping behind also sends **`launcher-returning`** (step 6): the loading screen already says "BACK
   TO THE LAUNCHER…", so that is the frame seen the moment the game's window goes. A windowed target
   (Heroic, RetroArch windowed) has the focus, so it stays on top; around it the launcher's screen
   shows instead of the desktop (the Plasma panel may sit above the unfocused fullscreen launcher, as
   it sat above the desktop). **Real `hide()` only where the launcher may still be in front:** the
   fallback timer (`hideFallbackMs`, no blur at all — we still have the focus) and "▶ back to the
   game" without an activatable window ([Resume](#cancel-resume-session-summary)).
3. **Early-blur guard:** within `hideMinMs` after `spawn` a blur does not step back immediately (a
   notification or a KWin OSD during loading would otherwise switch the loading screen to "returning"
   and park its input). An `earlyBlurTimer` steps back after the minimum only if the window is not
   focused. The blur listener is therefore `on`, not `once`.
4. `cancelLauncherHide()` removes the listener and both timers; it is called at the start of
   `bringToFront()` and in the `error` / `close` branches (the `steam` wrapper may exit 0 quickly
   while Steam keeps running).
5. **No spawn watchdog:** Node emits `spawn` or `error` on the very next tick after `spawn()` (a
   `spawn` that throws is handled in `start`), so a timer waiting for them could never fire — the 6 s
   `spawnWatchdogMs` was removed on 2026-12-09. `runningChild` identifies the child so a stale session cannot act.
6. **Return:** `scheduleBringToFront()` (from `close` / `error`, overridable timer — don't let both
   branches schedule one each) first calls **`coverDesktopWithLauncher()`**: for a window that had to
   be hidden (step 2), `showInactive()` (not `show()`: no focus, so a still-loading Steam/game isn't
   disturbed) + `setFullScreen(true)`; a visible window (stepped behind, never hidden) is left alone.
   Then `bringToFront()` = `show()` + `setFullScreen(true)` + `focus()` + `ensureFront()` — the window
   waited behind the app still mapped, so `show()` no longer maps it on top, and a plain `focus()` may be
   refused (KWin focus-stealing prevention) when something is left in front (a client's main window, a
   Wine / crash dialog); no `blur` would follow, so main asks the foreground guard's **forced** check
   (`schedule({ force: true })`, below). **The delay** is
   `bringToFrontAfterAppMs` (300 ms) when the app had taken the screen during this launch
   (`hasYielded()`: stepped behind, or hidden for "back to the game" — **not** the fallback hide, where
   no `blur` came and nothing visibly took the screen) — its exit is the real end of the session —, and
   `bringToFrontMs` (1.5 s) when it exited before that (the `steam` wrapper's / a handed-over
   client's early exit while the game is still loading, a failed start; shortened 2026-12-07, user
   request). **A hand-over launch always gets the long one** (`handsOverToClient(args)` in
   `launch-specs.js`: a `steam://` / `lutris:` URI — the spawned process passes the game to a client
   that may already run; what took the screen may have been Big Picture or the client's "Launching…"
   dialog, not the game). Before covering, it sends **`launcher-returning`** (again, after step 2): the renderer
   (`showLoadingReturning()`, `renderer/overlays.js`) swaps the "<name> STARTING..." text for "BACK
   TO THE LAUNCHER..." and hides the "hold ○ = cancel" row, and `handleLaunchCancelInput` ignores ○
   — the game has the screen or has exited, there is nothing to cancel (user report: the stale
   "starting" screen + a live cancel after quitting a game).
7. The launched child is **not killed when the launcher quits** (lost game progress).
8. `BrowserWindow.setOpacity()` is a **no-op on Linux/Wayland** (verified) — don't build on it.
   **Behind the game the renderer parks its input:** a visible but unfocused window's Gamepad API
   still sees every press made in the game (a held ○ would cancel the launch = stop the game, ✕ would
   launch on the home screen). `gameHoldsScreen()` (`renderer/state.js`: a launch or a running
   session, and the window hidden or unfocused) stops `pollGamepad` reading the pad and doing idle
   work — a 250 ms tick only waits for the focus — and sets `body.behind-game`, which pauses every
   CSS animation (`styles/01-base.css`); with the loading screen up (a launch) the UI it covers is
   `visibility: hidden` too, so the GPU drops its tiles and images (~150 → ~93 MiB VRAM at 1080p,
   [testing.md](testing.md#measuring-the-live-launchers-resource-use)). On the way out (the focus is back) the input waits until
   every button is released (at most 1.5 s — [input.md](renderer/input.md)). A hidden window keeps rAF (the browser pauses it). The background
   polls that used to skip on `document.hidden` (the BT controller poll, the audio-device list) also
   skip on `gameHoldsScreen()`. The one in-game controller action, the PS + Select force close, is
   read main-side ([below](#force-close-combo-ps--select)). After `show()` the window `focus` handler
   and `onAppClosed` poke `navigator.getGamepads()`. **Known limit:** there is no occlusion signal on
   Wayland, so a launcher the compositor puts in front of a running game *without* the focus is parked
   like one behind it; the ways out are the menu icon (`second-instance` → `raise()`) and PS + Select.
   A launch itself never starts parked (step 1: `takeFocus`). Main's renderer hang watchdog (`lib/window/renderer-watchdog.js`) is
   disarmed for the whole launch sequence (`launchSequenceActive`): the parked / rAF-paused loop must never look like a hang.
9. **Renderer watchdog** (`LAUNCH_WATCHDOG_MS` 45 s in `renderer/launching.js`): if `isLaunching` is
   still true while the launcher is **in front** and neither `app-closed` nor `app-error` arrived, it
   releases the stuck state (a running session → the home screen with the "back to it" tile, else a
   toast); while a game holds the screen (`gameHoldsScreen()`) it re-arms. Keep it longer than the
   main side timers. **The launcher back in front of a running game** (the window's `focus` while the
   loading screen already says "returning" and a session is live: a client closed to the tray, or a
   process outliving its window — no `app-closed` comes): `onLauncherRefocus()` re-arms it with the
   short `REFOCUS_RELEASE_MS` (3 s) instead of waiting up to 45 s; a game that only recreated its window
   takes the focus back within the grace, and the check re-arms. **Before releasing, one attempt puts the
   game back** (`reclaimGameOrRelease`, once per return to the front): `resume-active-session` with
   `{ strict: true }` — only a GAME session (`<source>-game-<id>`; a client's name, "Steam", is in its
   other windows' captions too), only by its name, only a caption match (`activateWindow(q, { captionOnly:
   true })` — KWin's `Match` is a substring match on caption AND resource class: "isual" finds "Visual
   Studio Code"), and it never hides. For a game whose new window opened below the focused, fullscreen
   launcher (focus-stealing prevention; Alt+Enter, a resolution change, a Proton launcher → the game).
   Activated → re-checked after the grace (an "activated" that left the launcher focused releases then, no
   loop); nothing → the home screen. Accepted: another window whose caption carries the game's name (a
   browser tab) could be the one raised.
10. Known, accepted: after an early `steam` wrapper exit the launcher, no longer hiding, may jump in
    front of a still-loading Steam 1.5 s later.

`app-closed` carries the session summary `{ appId, sessionMs, totalMs }`; the renderer shows
"▶ NAME — 1h 12m · TOTAL 14h 3m" (under a minute: the plain "back to the launcher" text). The loading
screen also shows the game cover (`showLoading(name, action, launcherId, cover)`).

## The launch scope

Every launched **native** program runs in its own systemd user scope (`lib/launch/launch-scope.js`, wired into
`launch-child.js` `start()` as `scopeLaunch`): `systemd-run --user --scope --quiet --collect --expand-environment=no
--unit=app-launchers\x2dlauncher-<app id>-<pid>_<n>.scope -- <absolute program> <args>`.

- **Why (2026-12-08):** a child of the launcher lands in the launcher's own cgroup — under the watcher, the
  `launchers-launcher-watcher.service` unit (`KillMode=control-group`, `Restart=always`). Stopping or restarting that unit
  (`systemctl --user restart …`, `install.sh --uninstall`, the watcher script exiting and systemd restarting it) killed every running
  game with it — and a Steam / Heroic / Lutris client the launcher had started; systemd-oomd (on by default on Fedora Workstation,
  off on the dev machine) kills a whole unit under memory pressure: launcher, watcher and game together. A scope of its own takes
  the game out of all of these. Flatpak apps were never affected: `flatpak run` moves the app into its own
  `app-flatpak-<id>-<n>.scope` itself — `cmd === 'flatpak'` is not wrapped.
- **Nothing else changes (measured, systemd 262):** a scope execs the program **in place** — the same PID, process group and session
  (no `setsid`), the args verbatim, the env as given (a `$` in an env value too); `close` / the exit code / signals are the program's.
  So the `spawn` / `error` events, the quick-exit report, the cancel (`child.kill`) and the PS + Select force close (the `/proc` tree of the
  PID) work as before; `activeLaunch` keeps the program's own `cmd` / `args` (the Steam / flatpak checks, the error messages). ~5 ms
  more per launch.
- **`--expand-environment=no`:** since systemd 254, systemd-run expands `$VAR` in the command line — without the flag a `$` in a ROM
  path was replaced (measured). Older systemd-run never expanded and does not know the flag → it is added by the probed version
  (`scopeFlags`).
- **A program that is not found stays a plain spawn:** systemd-run would only exit with 1 ("Failed to find executable"), and with the
  child's stdio ignored that message is lost — the program is resolved first (`lib/command-path.js` `resolveOnPath`: an absolute path
  if it is an executable file, else the first one on the child env's `PATH`), and only a found one is wrapped, so ENOENT / EACCES keep
  their own error ("Command not found: …"). A relative path with a `/` is never wrapped.
- **The capability is probed once** at construction (`launch-services.js`): `systemd-run --version` (`checkParsed('systemd-run-version')`,
  a probe in `tools/capture-host-output.js`), then one empty scope with the same flags (`-- true`: the user manager answers).
  Until it answers, and where it fails (no systemd, no user manager — a container, a non-systemd distro), launches spawn as before;
  the log says `Launch scope: on (systemd N)` / `Launch scope: off — <reason>`, each launch `Launch scope: <unit>`.
- **The unit name** follows the desktop app-scope convention `app-<launcher>-<app id>-<random>.scope` (a `-` inside a field is
  `\x2d`, so the launcher field is `launchers\x2dlauncher`); the app id's characters outside `[A-Za-z0-9_.:]` become `_` (a `-` too),
  at most 80 — readable in `systemctl --user status` / `systemd-cgls` / a system monitor. Unique per launch (`<pid>_<n>`): systemd-run
  refuses a name already loaded. `--collect` drops the unit when its last process exits, a failed one too.
- A client started by the launch (the `steam` wrapper starting the Steam client) stays in the scope after the wrapper exits — out of
  the watcher's cgroup too. Not done (yet): the PS + Select force close through the scope (`systemctl --user kill <unit>`, which would
  also reach a process that left the process tree).

## A crash during a game

When the launcher dies while a game runs (a main-process crash, an OOM kill of the Electron process, a watcher restart), the game
survives — its [scope](#the-launch-scope) (or flatpak's) is outside the launcher's cgroup — and the watcher starts the launcher
again at once. Before 2026-12-08 the new run knew nothing of the game: it switched the TV / monitor outputs, revealed its fullscreen
window **on top of the running game**, armed the foreground guard, and the playtime of the session was lost. Now the next run takes
the session over (`lib/launch/session-handoff.js`):

- **The handoff record:** `session.begin()` (`launch-session.js`) writes `$XDG_RUNTIME_DIR/launchers-launcher/active-session.json`
  (folder `0700`, file `0600`, atomic) whenever the session has a PID — a spawn (`onSpawned(child.pid)`) or `switchToRunning` —
  and `session.end()` removes it, on every exit path ([step 6](#the-launch-state-machine)). The runtime folder is a tmpfs: a
  reboot or logout drops a stale record by itself. Fields: `appId`, `pid`, the PID's start time, `cmd` / `args`, the meta's
  `name` / `cover` / `wmMatch` (`pickMeta`), the shown name, and `startedNs`.
- **Same process, not just the same PID:** the record carries field 22 of `/proc/<pid>/stat` (start time in clock ticks since
  boot, `lib/proc/proc-stat.js` `procStartTime`); `findLive()` accepts the record only while that PID runs with the same start
  time and is not a zombie — a PID reused by another process, an exited game or an invalid record is logged and removed.
- **Playtime across the crash:** `startedNs` is `process.hrtime.bigint()` — CLOCK_MONOTONIC, system-wide, so the next process
  can subtract it (a suspend does not count, as with the session clock). The taken-over session starts `elapsedMs` back, and a
  second handoff keeps the original stamp — the summary toast and the booked playtime cover the whole session. The launch itself
  is not booked again (`recordUsage` ran in the crashed run).
- **At startup** (`main.js` `whenReady`, before the window exists): `takeOverRunningSession()` (`launch-services.js`) →
  `controller.adoptRunning(rec)`: the launch sequence on (foreground guard paused, do-not-disturb by its pref, no app-update
  check), `hideLauncherNow()` (so the return gets the short delay: the game had the screen), `session.begin(…, { pid, elapsedMs,
  startedNs })` (the "BACK" item, `active-session`), and the external-PID watch (as for `switchToRunning`). `main.js` then skips the
  CEC power-on, the startup outputs, the reveal and `launcherWatchers.onShown()`; the window stays hidden.
- **The reveal waits for the game's end:** `onLaunchSequenceEnd` calls `windowReveal.revealAfterOutputs(null)` — a no-op once the
  window has been shown, so only a taken-over session's first return reveals it (no output switch: the outputs the game ran on are
  kept). The renderer start check counts from the reveal, the hang watchdog is off while the launch sequence runs. A second
  instance (the menu icon) reveals it early, the same way (`bringToFront` in `lib/window/window-services.js`: a window still hidden
  while a game runs; while it only waits for the startup outputs, it stays hidden).
- **PS + Select** reaches the taken-over game: with no child of our own the force-close target is the adopted PID
  (`forceCloseTarget()` in the controller; "still running" = the same PID + start time). `onLauncherHidden` starts the evdev
  watcher with the combo on — there was no `onShown` before it.
- **Safe mode takes over too** (a crash loop must not cover a running game). Not covered: a Steam hand-over — the `steam` wrapper
  exits at once, the session ends with it, there is no PID to find.
- **A user quit drops the record** (PS + ○, the TV-mode exit, the quick-power "Quit": main.js's `quit` dep → `forgetSession()`,
  `launch-services.js`; 2026-12-09): a client in the tray / a leftover process still running from the "BACK" state would otherwise
  be taken over by the next run, which then stayed hidden. Not at `will-quit` in general — a SIGTERM (a watcher restart) is a takeover.
- The summary toast's name: a taken-over session's renderer has no launch name, so `app-closed`'s summary carries `name`.

## Foreground guard and Do not disturb

- **Foreground guard** (`lib/window/foreground-guard.js`, `createForegroundGuard`): on `blur`,
  `schedule()` (500 ms debounce); `guard()` retakes the foreground only if `alwaysOnTop` is on, **no
  launch sequence is active**, the window is visible and unfocused: `moveTop()` + `focus()` + a
  fire-and-forget `windowActivate.activateWindow('Launchers Launcher')` (KWin focus-stealing prevention
  on Wayland). The launch-sequence flag is set by the controller's `onLaunchSequenceStart` (at the
  start of `spawnGame` / `switchToRunning`, synchronously) / `onLaunchSequenceEnd` (in `bringToFront`) — this separates "a game
  is starting, hand over the screen" from "an autostarted Spotify barged in after login". Kiosk
  principle: without a game, the screen always belongs to the launcher. **Why closing apps in `tvMode` is not enough:** `tv-mode-enter.sh` closes
  the listed apps at the trigger moment, but e.g. Spotify starts *later* (a login autostart), after the trigger has run; the guard reacts at the moment of the
  focus theft whoever took it. **It does not affect:** Settings / Games panel / screensaver (same renderer window, no `blur`); a game launch or run
  (`launchSequenceActive` / `!isVisible()` → a no-op); the TV-exit `app.quit()` (the 500 ms-delayed `blur` finds the window destroyed). The guard is also paused
  during the in-app package install so it doesn't steal focus from the polkit dialog.
  **The launcher's own "come forward" moments** (2026-12-07): `schedule({ force: true })` after
  `bringToFront()` — the same check without the `alwaysOnTop` condition (that switch is about other
  windows rising above the launcher, not about its return); a plain `schedule()` from a `blur` meanwhile
  keeps the pending force. `raise(reason)` is the bare taking-back (visible + unfocused only) for the
  `second-instance` handler (the menu icon / `launchers-launcher-show.sh`): behind a game the window is
  mapped, `show()` + `focus()` alone did not bring it in front.
- **Do not disturb** (`lib/launch/do-not-disturb.js`, `createDoNotDisturb`) uses the same two
  callbacks. **KDE:** `which kde-inhibit` (once, cached) →
  `spawn('kde-inhibit', ['--notifications', 'tail', '-f', '/dev/null', '--pid=<launcher pid>'], { detached: true })`; `stop()` kills the
  process group (`process.kill(-pid, 'SIGTERM')`, falling back to the pid on ESRCH). **A crashed / SIGKILLed launcher takes the inhibit
  along** within a second: `tail --pid` ends once the launcher's process is gone (reaped — by the watcher, or the desktop that started
  it); until 2026-12-08 the child was `sleep 86400`, so a crash during a game muted the notifications for a day (measured: the inhibit
  ends 2.0 s after a 2 s watched process); an internal
  `wanted` flag guards the async `which` race. **GNOME:** the `show-banners` gsetting —
  `start()` sets it `false` only if it was `true` (the user's own DND is never switched back on);
  `stop()` runs a detached `gsettings set … true` (so it works even before `app.exit()`). Because that
  setting is persistent, a marker file (`~/.local/share/launchers-launcher/gnome-dnd-active`) records that
  *we* turned it off and `recover()` restores it at startup after a crash. `systemd-inhibit` is
  not an alternative (it blocks sleep/idle, not notifications). The `doNotDisturb` pref gates `start()`;
  `stop()` always runs (both wired to the launch sequence in `lib/launch/launch-services.js`, which also runs `recover()` at
  construction). A `will-quit` cleanup stops a detached inhibit.

## Switching to an already-running launcher

`launch-app` is async: `running.isLauncherRunning(launcher)` — if it already runs, `switchToRunning`
instead of `spawnGame`:

- Same experience (loading overlay + hide; the text says "SWITCH").
- Raise the window: Steam → `steam steam://open/bigpicture` (the running client switches to Big
  Picture and comes forward); anything else → `activateWindow(launcher.wmMatch || launcher.name)`. If
  a non-Steam launcher has no activatable window → **fall back to `spawnGame`** (new instance). On
  GNOME there is no public API to activate a foreign window, so it falls back / hides.
- `usage.recordUsage()` as if it had been launched.
- **Return on exit:** no `close` event (we did not spawn it), so `createExternalProcessWatch` (`lib/launch/external-process-watch.js`) polls
  `process.kill(pid, 0)` every 1.5 s (max 12 h) and schedules the bring-to-front when the pid is gone;
  without a pid a fallback timer is used. Known limit: Steam's "Exit Big Picture" (to desktop mode)
  does not kill `steam.pid`, so the launcher returns only when Steam is closed completely (accepted on
  a kiosk).

## Running detection and the ● RUNNING badge

`lib/launch/running.js` `isLauncherRunning(launcher, homeDir)` → `{ running, pid }`:

- **Native Steam:** `steamClientPid` from `~/.steam/steam.pid` — only while that PID is alive **and named `steam`**
  (`readProcStat`, [infrastructure.md](infrastructure.md#reading-proc)): Steam leaves the file behind when it exits, so a PID the
  kernel later gave to another program made Steam look running (2026-12-08; steam.sh does the same check by the pipe).
- **Any flatpak launcher, Steam included:** `flatpak ps --columns=application,pid`
  (`parseFlatpakPs`, tab-separated, language-independent). **The flatpak Steam's `steam.pid` is a PID in
  the sandbox's namespace and meaningless on the host** — a running flatpak Steam used to look
  stopped.
- **Native binary:** an exact match on the kernel's 15-character `comm`, read from `/proc/<pid>/stat` (`procProcessList` — the
  `ps -eo pid=,comm=` lines without a spawn; a zombie is left out, as `ps` printed it `<comm> <defunct>`; `ps` only if /proc cannot be
  read). Measured 2026-12-08: the read ~3–5 ms, a `ps` spawn ~22 ms CPU. The TV-mode close list's `(RUNNING)` badge
  (`runningProcessNames`) uses the same list, filtered to the user's own processes.
- A `createProbe()` memoises the lookups so one `detectRunningLaunchers` round runs
  `flatpak ps` and the process list once, not once per launcher. Every error means "not running".

`lib/launch/running-poll.js` `createRunningPoll` keeps the `Set` of running ids; `start()` when the
window is shown, `stop()` when hidden, `setPaused(true)` while the screensaver is up (the renderer heartbeat's `idle` flag, via the hang watchdog's
`onIdleChange` in `lib/window/renderer-watchdog.js` — nobody looks at the badge; `setPaused(false)` refreshes at once) — every `RUNNING_POLL_MS` (10 s; it was 4 s with a `ps` spawn, ~0.8 %
of a core on an idle home screen). A launch never relies on the poller (`launch-app` checks the launcher itself). `refresh()` pushes
**`running-changed`** only when the set actually changed (`sig()` compare), deliberately a channel
separate from `launchers-changed` (which would show the renderer's "ORDER SAVED" toast). The renderer
hands it to `homeView.refreshRunning()` (the sidebar redraws its view — the "● RUNNING" tiles — and re-queries the recently played
strip). The payload is `launchersWithUsage()` (the launchers + `running`).

## Force close combo (PS + Select)

Holding **PS + Select for 2 s** force closes the app launched from the launcher, from any emulator
or launcher, with the launcher behind the game or hidden (added 2026-12-02; `forceCloseCombo` pref, default on,
Settings → Controllers). It is the **only** controller exit the launcher adds: an emulator without an
exit of its own (melonDS) gets no special case. With the pref off, such an emulator can only be closed
with a keyboard or mouse. History: melonDS used to have a PS-alone "kill-watch" with the launcher
window kept visible — removed 2026-12-04 ([history.md](history.md)).

- **Detection is main-side** (`lib/evdev/evdev-pads.js`): a hidden Electron window's renderer loop
  **stops in practice** — hide + `webContents.setBackgroundThrottling(false)` (in theory Page
  Visibility stays `visible`) did not help on the machine, the Gamepad API never saw the press —, and
  behind the game the renderer parks its input on purpose ([step 8](#the-launch-state-machine)). The
  evdev drain also tracks `BTN_SELECT` and `checkHoldCombo()` fires
  `onHoldCombo` once per hold (re-armed when either button is released). With the pref on, `main.js`'s
  `onLauncherHidden` hook **keeps the evdev watcher running** during a game (and starts it: a session taken over after a crash hides
  with no `onShown` before it, [A crash during a game](#a-crash-during-a-game)). Draining a pad's events every
  50 ms costs next to nothing. With the pref off, the watcher stops as before once the launcher steps behind the game or hides (`onLauncherHidden`). In the
  renderer, `maskChordButtons` also masks Select while PS is held, so the combo never opens Settings
  while the launcher is visible.
- **Target** = `runningChild`, our own still-live spawned process (`forceCloseSession()` in
  `lib/launch/launch-force-close.js`, a part of the launch controller). It does not apply to **Steam** (`isSteamLauncher({ cmd, args })`:
  the wrapper exits right away, and closing the client is not wanted, a user decision), nor to a
  launcher we only switched to (`switchToRunning` spawns no child of ours). With no child of ours, a session taken over from a crashed
  run is the target, by its PID ([A crash during a game](#a-crash-during-a-game)). Heroic/Lutris games run
  under the client. If the client was started by this launch, closing it closes the game too. If
  the client was already running, our `flatpak run` handed over and exited, so there is nothing to close.
- **Two steps** (`lib/launch/force-close.js`): first `SIGTERM`, so the app can save and exit cleanly.
  After `LAUNCH_TIMINGS.forceCloseGraceMs` (5 s) comes the hard stop if it is still running.
  - Flatpak: `flatpak ps --columns=application,pid,child-pid` finds the instance whose `pid` is our
    spawned PID (a foreground `flatpak run` execs the outer `bwrap`), or else every instance of the
    app id. SIGTERM goes to every process **under the sandbox init** (`child-pid` = the inner bwrap),
    walked through host `/proc` (`<pid>/stat` ppid). **The bwraps and `xdg-dbus-proxy` are not
    signalled**: the outer bwrap's death SIGKILLs the sandbox (`--die-with-parent`), which would be
    no graceful exit at all. The hard stop is `flatpak kill`, only while our child still runs. With
    no process in the sandbox, it goes straight to `flatpak kill`.
  - Native: SIGTERM to the spawned process **and all its descendants**. Signalling the wrapper
    alone would orphan the real app: a shell wrapper dies on SIGTERM. The process is not spawned
    `detached`, so its process group is the launcher's own, and the tree walk replaces a group
    kill. The hard stop is SIGKILL to the step-1 targets that still exist **with the same comm**,
    which spares a PID reused in the meantime, plus the live child's current tree.
- `killRequested` keeps the SIGTERM/137 exit from being reported as a failed launch. The return
  runs through the normal `close` → `bringToFront()` path. A second hold from the SIGTERM until the hard stop ran is
  ignored (`reason: 'pending'`) — the flag is set **before** the first `await` (2026-12-08: it was set with the grace timer, after
  `terminate()`, so a pad seen as two evdev nodes — Steam Input, InputPlumber — started two SIGTERM rounds and two timers).
- No visual feedback while holding: the game is in front. A rumble would need an evdev
  force-feedback `ioctl`, which Node cannot do without a native addon. Known side effect: many
  emulators bind PS (Guide) to their own menu, and Steam to its overlay, so pressing PS may open it
  for a moment.

## Cancel, resume, session summary

- **Cancel** (hold ○ for 1 s on the loading screen, `LAUNCH_CANCEL_HOLD_MS`; progress bar in
  `#loadingCancel`): `cancel-launch` → `cancelLaunch()` stops **only our own still-live spawned child**
  (flatpak: `killFlatpakApp`; otherwise `SIGTERM`), nulls `runningChild` so its later `close` is a stale
  session, then `bringToFront()`. If the process already detached (the `steam` wrapper exited 0 /
  we switched to a running launcher) only the launcher returns and the reply is `killed: false` — the
  toast says the game may be starting in the background. Not available once the game has taken the
  screen.
- **A cancel also reaches a launch still being prepared** (`lib/launch/launch-requests.js`): every `launch-app` / `launch-game`
  call is one request, run in an `AsyncLocalStorage` context, and `registerLaunchIpc` hands the handlers a `spawnGame` /
  `switchToRunning` that is dropped (logged `Launch dropped …`) when called from a stale request — one a cancel or a newer request
  outdated while it waited (the ROM check on a sleeping NAS, a first-run config, a running Heroic closed). Before, such a game
  started seconds after the user was already back on the home screen. A call outside any request (Steam opened by the frame
  generation setup) always runs. **Its replies are dropped too** (the handlers' `sendToRenderer` is guarded the same way): a stale
  request's late `app-error` / `launcher-restart-needed` tore down the NEWER launch's loading screen. **A cancel of a request still
  before its spawn stops nothing** (`requests.preparing()` → `cancelLaunch({ beforeSpawn: true })`): the child still tracked is the
  PREVIOUS game's (a launch picked over a running game) — it keeps running with its session; only `app-closed` (no summary) releases
  the loading screen, and the reply's `spawned: false` skips the "may still be running" toast.
- **A new launch over a running session** (the launcher came back over a game — sleep, Alt-Tab — and another one was picked):
  `spawnGame` / `switchToRunning` first close the open session (`closeOpenSession()` in the controller — the playtime booked up to
  now, the external-PID watch stopped, the recently played cache of its source cleared, and its child no longer tracked —
  `launchChild.detach()`: a switch spawns nothing that would replace it), so neither the old game's end nor its PID watch brings the
  launcher back over the new one, and PS + Select / a cancel cannot hit the old game.
- **Resume** (the Games strip's "back to it" tile): the controller tracks the live launcher-started game
  (`activeSession`, opened on `spawn` and `switchToRunning`, closed in `bringToFront`), pushed as
  `active-session` `{ appId, name, cover }|null` (plus `get-active-session` at startup). The Games strip
  then shows the running game first; ✕ →
  `resume-active-session`: window activation is tried with `meta.wmMatch`, the game name, the flatpak
  app-id / command name — the name from `meta`, or for the sources without one (Steam, RetroArch, PCSX2,
  RPCS3 …) the launch payload's shown name (`extra.name`, also the "BACK" tile's label instead of the raw
  app id); it goes before the app id because an emulator with a main window next to the game's (RPCS3
  runs with its GUI) matches the app id with both, and the launcher no longer hides to reveal the game; an activated game → `stepBehindApp()` (the launcher waits behind it, as after a
  launch). **No window activated:** on GNOME (`canActivateWindows()` false — no foreign-window activation
  at all) `hideLauncherNow()`, the launcher still hides (the game's fullscreen most likely shows below; on
  its exit the desktop may show until the cover, step 6), reply `hidden: true`, toast `toast.resumeNoWindow`.
  On KDE no match means the game has **no window** (a client closed to the tray — Steam, Heroic —, or a
  game tearing down after its window went): hiding would only leave the empty desktop, so the launcher
  stays (`hidden: false`, toast `toast.resumeNoGameWindow`; 2026-12-07).
  The 45 s watchdog then relies on the "BACK" item instead of reporting a failed launch. "□ = quit the
  game" is not included. Closing a running game is the PS + Select hold
  ([Force close combo](#force-close-combo-ps--select)).

## Launch handlers and argument builders

`lib/ipc/launch-ipc.js` `createLaunchHandlers(deps)`; the pure cmd/args builders (`steamLaunchSpec`,
`variantExecSpec`, `heroicGameArgs`, `emulatorRecentMeta`, `withName` …) live in `lib/launch/launch-specs.js` (imported from there —
`lib/launch/` never reaches into `lib/ipc/`; tests: `test/launch/launch-specs.test.js`). Its two parts: `lib/launch/launch-gates.js` `createLaunchGates` (the pre-spawn gates every handler shares:
`rejectLaunch`, `rejectIfMissing`, `whenEmulatorReady`, `freshLauncherReady`) and `lib/launch/emulator-game-launch.js`
`createEmulatorGameLaunch` (the registry emulators' `launchEmulatorGame`, below). The renderer sends every game over ONE channel,
`launch-game { kind, … }`; `launchGame` routes it (`GAME_LAUNCHES`: the store kinds + `custom`, else the registry emulator with
`source: kind`). Payloads are validated **before**
`spawnGame()`; a missing mandatory field goes through `rejectLaunch(appId, reason, errorKey)` =
`log` + `sendToRenderer('app-error', …)` — otherwise the launcher would hide for a launch that never
starts.

Pure argument builders (exported for tests): `steamGameArgs` (`-gamepadui -tenfoot
steam://rungameid/<id>`), `steamExecSpec(launcher, extraArgs)` (the single native-vs-flatpak Steam
decision; `raiseSteamBigPicture` uses it too), `findSteamLauncher` (built on the single Steam
definition `isSteamLauncher`: id `steam`, native `cmd: steam`, or flatpak `com.valvesoftware.Steam`),
`heroicGameArgs` (`flatpak run … --no-gui heroic://launch?…`), `retroarchGameArgs(core, rom)`,
`lutrisGameArgs` (`lutris:rungameid/<id>` — launch syntax verified live; `steamAppId` / `lutrisGameId` take only digits, ≤ 12, from
the renderer — the id goes into the URI),
`rpcs3GameArgs` (`"%RPCS3_GAMEID%:<titleId>"` — and **deliberately no `--no-gui`**, for RPCS3's Big
Picture Mode).

**The seven path-based emulators** (Ryujinx, PCSX2, Cemu, PPSSPP, Dolphin, melonDS, DuckStation) are
launched through the descriptor in `lib/launchers/emulator-sources/<id>-source.js`: its **`launch`** field
(`gameId(p)`, `args(p)`, `missingReason`; i18n key `err.<id>MissingPath`) plus the
`<x>GameArgs` builder that lives in the emulator's own library module. The shared
`launchEmulatorGame(kind, payload)` (`lib/launch/emulator-game-launch.js`) checks `path`, derives the id (serial/title id/game id, or a
path-hash fallback), and calls `spawnGame({ appId: '<kind>-game-<id>', cmd: 'flatpak', … })`. The "recently played"
meta is the single generic `emulatorRecentMeta(entry, id, p)` — only for
non-`derivedRecent` rows. **A new path-based emulator touches neither `launch-ipc.js` nor `emulator-game-launch.js`.** Emulator
flag notes live in [launchers/](launchers/README.md) (e.g. DuckStation `-batch`, melonDS
`--fullscreen`, Dolphin `-b -e … -C Dolphin.Display.Fullscreen=True`).

**Native variant:** `variantExecSpec(launcher, flatpakArgs)` — if the added launcher's `cmd` is not
`flatpak`, the `['run', <appid>, …]` prefix is dropped and the native binary is used; Heroic,
RetroArch and the emulators all go through it (the builders stay flatpak-shaped).

`finish-setup` (the wizard) records: the launcher step (catalog ids copied into `customLaunchers`,
unknown/already-added skipped), the startup monitor **written only** (applied at the next start), the
sink **applied immediately**, the main controller (pref + sidecar), the language, then
`setSetupDone(true)`.

`launcher-manage-ipc.js` covers order and accent validation, add/remove (catalog id **or** full
object, with `matchCatalogEntry` enriching a hand-added flatpak) and the installed-apps list for the add
wizard; the in-app flatpak install (one at a time) is `flatpak-install-ipc.js`, which adds the installed
launcher through manage's `addLauncher` ([launchers/README.md](launchers/README.md#in-app-install)). A removed
launcher goes to a one-element main-side trash (`lib/launcher-list/launcher-trash.js`) for `LAUNCHER_REMOVE_UNDO_MS` (30 s) so △ in
the toast can undo; when it expires the imported icon is deleted. Native/flatpak variant and manual path logic
is in `launcher-variant-ipc.js` (including the startup `repairLauncherVariants()`); a launcher's category and the user-made
menu sections in `launcher-sections-ipc.js` ([renderer/sidebar.md](renderer/sidebar.md)).

## Per-game launch options

`lib/launch/launch-options.js` (parse + build) and `lib/launch/game-launch-env.js` (`withLaunchOptions`: the options + the
frame-generation env of [frame-gen.md](frame-gen.md), the user's own env wins); the `gameLaunchOptions` config key; edited in the game details view
("Launch options" row, on-screen keyboard). Text such as `MANGOHUD=1 --fullscreen`: `NAME=value`
environment variables + extra arguments. **Only path-based launches** (Steam/Heroic/Lutris URL
launches take no extra arguments; RPCS3 is title-id based): the registry emulators (key
`<id>-game-<gameId>`), RetroArch (key `retroarch-rom:<ROM path>` — the playlist label is unknown at
launch time), custom ROM sources (`custom-game-<id>`). The renderer's `gameOptionsKey` and the main
`withLaunchOptions` use the **same key formula — change both together** (frame generation reuses it).

Security (the renderer must not be able to add an arbitrary command): no shell — the text is split
into tokens (`splitWords`: quotes, no evaluation) and goes into the `spawn` argument array; the
command is the already-chosen emulator. Env names match `^[A-Z][A-Z0-9_]{1,63}$` and a deny list
(`LD_*`, `BASH*`, `PATH`, `NODE_*`, `ELECTRON*`, `XDG_*`, `HOME` …); ≤ 300 characters, ≤ 24
arguments, ≤ 8 env entries, no control characters. `set-game-launch-option` rejects unparsable text;
a hand-broken stored text is skipped at launch with a log line (the game launches without options).
`applyLaunchOptions`: natively the extra arguments go **before** the ROM path (and a preceding `--`),
env via `spawnGame`'s 5th parameter (`extra.env`); for **flatpak** env becomes `--env=KEY=VAL`
(the sandbox does not get the host env) before the app-id, extra arguments after the app-id (never
as flatpak options).

## Heroic with frame generation or MangoHud

A Heroic game takes **no launch options** (Heroic's own launch arguments are per game in Heroic), but it does get the generated env of
frame generation ([frame-gen.md](frame-gen.md)), MangoHud ([mangohud.md](mangohud.md)) and the Proton switches
([proton.md](proton.md)), keyed `heroic-game-<appName>`:
`launchHeroicGame` (`lib/ipc/launch-ipc.js`) calls `withLaunchOptions(key, spec, null, { userOptions: false, extraEnv })`, and the env
goes on the **Heroic** command (`flatpak run --env=… com.heroicgameslauncher.hgl --no-gui heroic://launch?…`, or the native spawn env).

- **Heroic passes its own env on to the game** — verified in Heroic 2.22's `app.asar`: `callRunner` spawns with
  `env: { ...process.env, ...options.env }`, and its own per-game env (`enviromentOptions`, its DXVK FPS limit) is the `options.env`,
  so a value set in Heroic wins over ours. The Heroic flatpak's `PATH` already has `/usr/lib/extensions/vulkan/MangoHud/bin`: the
  `VulkanLayer.*` extensions of its runtime are mounted in the sandbox, and the Proton / umu game inherits them.
- **An already running Heroic only gets the deep link** (its single-instance lock forwards it; the new process exits), so the env would
  be lost. With env to give, the launch first checks `isLauncherRunning` (`freshLauncherReady` in `lib/launch/launch-gates.js`, shared with the
  [RecompLauncher](#recomplauncher-with-frame-generation-or-mangohud) launch): running → no spawn, a `launcher-restart-needed` push
  `{ appId, launcherId, name, appName }`; the renderer (`renderer/games-panel/games-panel-restart.js`) drops the loading screen and
  shows a toast; **launching the same game again within 10 s confirms** (`closeRunning: true` in the payload — the arm-then-confirm
  pattern). Main then closes Heroic (`lib/launch/launcher-close.js`: SIGTERM to the processes in the sandbox / the native process tree,
  `LAUNCHER_CLOSE_GRACE_MS` 6 s, then `flatpak kill` / SIGKILL and 3 s more) and launches; if it does not close: `app-error`
  `err.launcherCloseFailed`. A game running inside Heroic closes with it — the toast says so. Without env the launch goes through a
  running Heroic as before.
- **A held launch returns to where it started:** a launch from the Games panel closes the panel first, so `startGameLaunch` records
  whether it left the open panel (`setLaunchLeftPanel`) and `armLauncherRestart` reopens it — its
  [place memory](games-panel.md#playtime-reminder-place-memory) focuses the held game, and the confirming ✕ goes to it. Before
  (found on the machine 2026-12-08) the ✕ went to the home screen's focused game — the last played one — and launched that instead.
  A launch from a sidebar strip keeps its focus anyway; the details view opened from a strip passes `fromPanel` with the panel closed,
  so nothing reopens. **Verified on the machine 2026-12-08** (a Heroic game with MangoHud from the ALL list).
- **Verified on the machine (2026-12-03, user test):** MangoHud and frame generation in Heroic games, the FPS cap, and the
  "already running → ✕ again closes Heroic and launches" flow (again 2026-12-08 from a sidebar strip, after the cleanup round).
- The base-FPS cap of a frame-generated Heroic game (`frame-gen-ipc` `fpsCapEnv`, async because it asks the current display) is the
  `extraEnv`.

## RecompLauncher with frame generation or MangoHud

The same "env on a fresh launcher process" path, for the registry's **`freshEnv`** sources (today RecompLauncher; key
`recomplauncher-game-<recompId>`). `launchIdEmulatorGame` (`lib/launch/emulator-game-launch.js`, async for these) calls
`withLaunchOptions(key, spec, null, { userOptions: false })` and puts the env on the RecompLauncher spawn (`… --bigpicture --play <id>`);
RecompLauncher passes it on to the recomp it starts. Both env-only features are offered (the renderer's `gameEnvFeaturesSupported`,
`renderer/games-panel/games-panel-game-features.js`); frame generation since 2026-12-06 ([frame-gen.md](frame-gen.md#recomps-recomplauncher)).

- **Verified on the machine (2026-12-03, user test):** `MANGOHUD=1 RecompLauncher.AppImage --bigpicture --play totk-pc-recomp` with
  RecompLauncher not running → the overlay showed in the game (TotK Recomp, native Linux, Vulkan).
- **A running RecompLauncher** only gets the job handed over (`--play` → its running instance) → `freshLauncherReady`, shared with Heroic:
  the `launcher-restart-needed` question, the same game again confirms, `closeLauncher` closes it (the AppImage's runtime process is the
  one `isLauncherRunning` finds — `comm` = the file name cut to 15 characters — and the force close takes its whole process tree).
- **Already running WITH the env** (it was started by an earlier launch of ours and stayed open): `processEnvHas(pid, env)`
  (`lib/launch/running.js`, `/proc/<pid>/environ`) → launched through it, no question. Heroic gets the same check, but its flatpak's
  `flatpak ps` PID does not carry the `--env=` values, so there it still asks. The flip side: a game with the overlay OFF launched through
  such an instance still shows it (the env is the instance's) — accepted for the overlay.
- **Not for frame generation** (user decision, 2026-12-06): here `freshLauncherReady` runs with `exactFrameGen` — even for a launch that
  generates no env — and the instance's `LSFGVK_*` env (`processEnvOf`) must equal the launch's (`sameFrameGenEnv`). On vs off, another
  multiplier, flow scale or light mode → the same restart question. Heroic does not get this check (its flatpak's env is unreadable
  anyway).
- **A game RecompLauncher will ask the setup of** (`launch.envBlocked(id)` → 'setup', [recomplauncher.md](launchers/recomplauncher.md))
  is spawned with NO generated env — its setup window would pass it on to any game started from it — and the restart check still runs
  (an instance with frame generation would host that window too).

## Closing the launcher after the game

A game played THROUGH a launcher whose process may outlive it — the registry's **`outlivesGame`** sources (`shared/launcher-registry.js`
`OUTLIVES_GAME_IDS`; today RecompLauncher) — gets that launcher closed once the game is over, unless the player keeps it open: the
launcher menu's **"Keep open after the game closes: yes / no"** row (`renderer/home/card-menu-stay-open.js`), the `launcherStayOpen`
pref (`{ <launcher id>: boolean }`, `boolFlagsPref`, default `false` = closed). Heroic needs none of this: its `--no-gui` process is
the game's whole session and exits with it ([launchers/heroic.md](launchers/heroic.md)); a Heroic that was open before keeps running.

- **Why (machine, 2026-12-10):** RecompLauncher's `--play` is a waiter that hands the job to a second copy (`--handoff`) and exits when
  the game's "playing" marker goes — our session ends right; the copy that became the launcher was meant to exit with its game
  (`headless`, read in its source), but on the machine (0.95.0 beta 1) it stayed running after every game: the next launch went through
  that instance ("the running RecompLauncher already has the generated env" in our log, no new "started" line in its
  `launcher-trail.log`), and its card showed ● RUNNING.
- **When:** `lib/launch/launcher-after-game.js` `gameEnded(appId)` — the launch return (`lib/launch/launch-return.js`
  `onSessionReturned`, after `bringToFront`: every way a session ends — the game exits, PS + Select, a cancel on the loading screen)
  starts a `LAUNCHER_AFTER_GAME_CLOSE_MS` (10 s) timer for an `outlivesGame` source's key (`<source>-game-<id>`), unless the pref keeps
  it. **The delay:** RecompLauncher removes the marker FIRST, then books the playtime into `library.json` and copies the save
  (`cloud::after_session`, read in its source) — a close right on our return could cut those; a save copy it did not finish is made at
  its next start (`finish_open_sessions`). **Every launch start cancels it** (`onLaunchSequenceStart` → `cancel()`, also while the
  running-check is out: a generation counter) — the next recomp may already be going through that instance.
- **Kept open anyway** — the descriptor's `afterGame.keepReason(id)` (`lib/launchers/emulator-sources/recomplauncher-source.js`), logged
  `RecompLauncher stays open after the game: <reason>`: `setup` = the game still asks for its files (`recompNeedsSetup`: its setup page
  may be open, the player may be in it), `playing` = one of its games runs (`lib/launchers/recomplauncher-playing.js`: a marker under
  `<data root>/playing/` touched within 60 s — it touches them every 20 s; e.g. a game started from its own window, or the one a
  cancelled launch could not stop).
- **The close** is the Heroic one (`lib/launch/launcher-close.js` `closeLauncher`: SIGTERM to its process tree / the flatpak sandbox, the
  hard stop after `LAUNCHER_CLOSE_GRACE_MS`), only when `isLauncherRunning` still finds it. Log: `Closing RecompLauncher after the game
  (the launcher menu's "keep open" is off)`.
- **Known limit:** a game whose setup RecompLauncher asks for in a way we cannot tell (`recompNeedsSetup` only knows the sure case) keeps
  our `--play` waiter up to its 5 min; if the player is still in that setup page when it gives up, the launcher comes back and closes
  RecompLauncher 10 s later. **New `outlivesGame` launcher** = the registry flag + the descriptor's `afterGame.keepReason`; the pref's
  field, the menu row and the close follow from the flag.

## Steam games: the env wrapper

`steam://rungameid/<appid>` goes to the running Steam client, so the spawn env never reaches the game. The same features (frame
generation, MangoHud, the Proton switches, key `steam-game-<appid>`) reach it through a one-line wrapper in the game's **Steam launch
option** (`<wrapper> %command%`), which reads a per-game env file. `launchSteamGame` (`lib/ipc/launch-ipc.js`) is async: it first
awaits `prepareSteamGame(appid)` (`lib/ipc/steam-env-ipc.js` `prepareGame` — the env file with the current display's FPS cap, never
throws), then sends the URL. No running client has to be closed. Details, files and the machine test: [proton.md](proton.md#steam-games).

## Failed launches

`lib/launch/launch-errors.js`: `child.on('error')` → `spawnErrorInfo` (`ENOENT` → `err.cmdNotFound`,
`EACCES` → `err.cmdNoPermission`, other → `err.spawnFailed`) — and a `spawn` that THROWS the same way (`launch-child.js` `start`:
Node throws, instead of an `error` event, for an invalid argument such as a NUL byte in a path / env value and for E2BIG / ENOMEM;
before 2026-12-08 that escaped `spawnGame` after the hide was scheduled, so the launcher hid with nothing started; no install recheck
for it); a **quick exit with a non-zero code** (`quickExitMs` 8 s, `isQuickFailure`: no signal,
not a requested kill — so the `steam` wrapper's `exit 0` and melonDS's 137 are not failures) →
`reportQuickExit`: for flatpak `isFlatpakInstalled(appId)` decides `err.flatpakNotInstalled` vs
`err.quickExit { name, code }`. Before launching, the path-based emulators, RetroArch and the custom sources check that the
ROM file exists (`rejectIfMissing` of `lib/launch/launch-gates.js`, injectable `fileStatus`) → `err.fileMissing { file }` (only the
file name in the toast, the full path in the log). **The check runs outside the main process:** `lib/launch/rom-file-check.js`
`romFileStatus` = a `test -e <file>` process (`test -f` with `regularFile`: the custom ROM-folder launch, where a folder named like a
ROM must not pass), SIGKILLed after `ROM_CHECK_TIMEOUT_MS` (12 s). On a `hard` NFS mount (the machine's
`/mnt/*`) whose server sleeps or is gone, a `stat` waits until the server is back — the former `fs.existsSync` froze the whole main
process (IPC, PS + Select, everything); an async `fs` call would hold one of libuv's few pool threads for good. No answer in time →
`err.fileUnreachable { folder }` ("not responding — a network drive? try again"); a check that could not run (`unknown`) lets the
launch go. A launcher id main does not know (the renderer's list a step behind a removal) → `err.unknownLauncher`, so the loading
screen is released at once instead of by the 45 s renderer watchdog. A spawn error and a quick failure also hand the command to
`onTargetFailed(cmd, args)`: the launcher install state checks that program again, so the tile gets its *Not installed* mark right after
the failed launch ([launchers/README.md](launchers/README.md#install-state-of-the-added-launchers)). Payload `app-error { appId, errorKey, params,
error }`; the toast shows `⧉ LOG`, and Select within `LOG_JUMP_MS` (10 s) opens the Log sub-view
directly (`openSettingsView('log')`, which can open any sub-view). **There is deliberately no stderr
capture:** a pipe would give the still-running game / Steam client a SIGPIPE when the launcher quits,
and a file would grow with Steam/Proton's verbose output; `LAUNCHER_DEBUG_CHILD=1` logs it when
debugging.

## Window activation and moving (KDE)

- **Activate** (`lib/window/window-activate.js`): no `kdotool`/`xdotool`/`wmctrl` on the machine (and
  they would not work on Wayland), but KWin offers a KRunner window-switcher on D-Bus:
  `gdbus call --session --dest org.kde.KWin --object-path /WindowsRunner --method
  org.kde.krunner1.Match "<query>"` (fuzzy against caption and resource class), then `…Run "<matchId>"
  ""`. The reply is Python-repr-like tuples whose `icon-data` can be hundreds of KB, so only the prefix
  is regexed (`parseWindowsRunnerMatches`); `pickMatch` prefers a caption match. `gdbus` (glib) is
  always present; `qdbus` fails on the complex return type. On GNOME it returns `false` without a
  call.
- **Move the launcher to an output** (`lib/window/window-to-output.js`): on Wayland a client cannot
  position its window (Electron `setBounds` x/y is a no-op) but a KWin script can:
  `moveWindowToOutput(pid, output, log)` writes a script (`workspace.windowList()` by `pid` — the
  Electron browser process is the main `process.pid` → `workspace.sendClientToScreen`) and loads it with
  `gdbus … /Scripting loadScript` → `run` → `unloadScript`; it never throws. Needed **only with
  `keepOtherMonitors`** (the old output stays on and KWin won't move the window); without it KWin moves
  the window off a disabled output itself. Verified on KWin 6.7.5: the fullscreen window moves
  correctly and takes the target's full size **without toggling `fullScreen` off/on** (toggling
  raced — don't reintroduce it); the script moves only on a mismatch and only turns fullscreen back
  *on*. It is called **twice at startup** (once the window is both loaded and shown — `did-finish-load` + `windowReveal.afterReveal` — and
  `STARTUP_WINDOW_MOVE_RETRY_MS` 1.5 s later)
  because KWin overwrote an early move of a window still entering fullscreen, and only with **more than
  one active output** (`shouldMoveToStartupMonitor`). A missing KWin (`isKwinMissingError`:
  `ServiceUnknown`, non-KDE session) is logged once and then silently skipped. **To debug a KWin
  script use `console.warn(...)` — `print()` does not reach the journal** (`journalctl --user | grep …`).
  `createLauncherMover` moves the *launcher* window: KDE via KWin, GNOME+X11 via Electron `setBounds`,
  GNOME+Wayland skipped.
