# Home-screen helpers (`renderer/home/`)

The home screen itself is the sidebar layout — [sidebar.md](sidebar.md) (`renderer/sidebar/`, registered as `homeView`,
[overview.md](overview.md#home-screen-homeview)). `renderer/home/` holds the pieces around it: the per-launcher menu
(`card-menu.js`), the quick power menu (`quick-power.js`), the screensaver (`idle.js`) + the idle auto-suspend / controller
disconnect (`idle-power.js`), the first-use tips (`tips.js`) and the warm-up indicator (`warmup.js`). The earlier classic carousel
(cards, quick-launch bar, Continue bar) lives on the `classic-ui` git branch (frozen — [history.md](../history.md)).

## Contents

- [Launcher menu](#launcher-menu)
- [Quick power menu](#quick-power-menu)
- [Screensaver](#screensaver)
- [Startup splash](#startup-splash)

## Launcher menu

`renderer/home/card-menu.js` — the `#cardMenuOverlay` popup, opened **anchored next to a launcher tile** of the sidebar's grids
(`openAnchoredCardMenu`, sidebar-views.js: the `anchored` class + `--pop-x/--pop-y`, removed again by the overlay's `onClose`) — but
**only the `actions` page is anchored**: `renderCardMenu` writes the page into the overlay's `data-page`, and every other page (the
settings + category / accent / covers) opens in the middle with tighter rows (styles/sidebar/04-sidebar-grids.css); after each render
the focused row is scrolled into view (a long list scrolls inside the 82vh panel):
✕ on a launcher / emulator tile = the `actions` page, □ = the settings page directly (user decision 2026-12-03 — earlier △; △ only
undoes a removal). `createOverlay` lifecycle, on entry
`{ cross: true }`, on close `syncEdge(buttonStates, gp, HOME_EDGE_KEYS)`.
- **The ONE place of every per-launcher setting** (user decision 2026-11-30). Pages (`cardMenuPage`):
  `actions` — Launch (`launchLauncher`) / Its games / Launcher settings ▸; `root` — the settings: Category ▸ / Accent colour ▸ /
  Native-flatpak variant… + Set the folder manually… (only a dual-variant catalog entry — `cardMenuCatalog`, the
  catalog's static fields fetched once on the first open) / Custom ROM folder… (`launcherCanHaveRomSource`) / ROM folders… (melonDS, `launcherHasRomDirs`) / **Frame generation (Lossless
  Scaling): ready|set up ▸** (only when the launcher is in the frame-generation status `apps` and not `unsupported` — fetched on
  every open, `loadCardMenuFrameGen`, TTL-cached main-side; the row appears late on the first open and the focus stays on its row
  by id; ✕ = `openFrameGenWizardFor(id)`, the wizard scoped to this emulator, docs/dev/frame-gen.md) / **One entry per game:
  on (USA first)|off** (only the `retroarch` launcher: ✕ flips the `retroOneVariant` pref — the variants of a RetroArch title collapsed in
  the Games panel, [../launchers/retroarch.md](../launchers/retroarch.md#duplicates-and-variants); the value is refetched on every
  RetroArch open, `loadCardMenuRetroOneVariant`, and the `pref-changed` push — `PREF_PUSH` → `onRetroOneVariantPref` — redraws the row,
  toasts and calls `homeView.refreshGameCounts()`) / **Download missing covers ▸** (only `retroarch`: page `covers`,
  `renderer/home/card-menu-covers.js` — per system the missing boxarts + what the libretro-thumbnails listing has of them + the size,
  ✕ starts a system / every system or stops the background job; its state push `retroarch-covers-state` toasts each finished run,
  [../launchers/retroarch.md](../launchers/retroarch.md#download-every-missing-cover)) / **Emulator setup…** (the emulators of `EMU_SETUP_LAUNCHER_IDS`: closes the
  menu and opens Settings → Games → Emulator setup, [../emu-setup.md](../emu-setup.md#checklist)) / Move to
  the front (`setLauncherOrder([id, …rest])`) / Remove
  (only `l.custom`); `category` — the built-in categories + `customSections`, ✕ = `setLauncherCategory`; `accent`; `covers` (above —
  `renderCardMenu` / `handleCardMenuInput` hand it to `card-menu-covers.js` in one line each).
  ○ on `root` steps back to `actions` if it came from there (`cardMenuFromActions`). **The row indexes vary per
  launcher**, so a sub-page's ○ returns onto its row by id (`cardMenuBackToRoot(rowId)`), never a hard-coded index.
- **Variant / manual folder / ROM folder(s)** run their multi-step pickers in Settings → Launchers: the row calls
  `openLauncherRowAction(id, item)` (settings-launcher-row-menu.js) — it opens that sub-view, focuses the launcher and starts the
  same □-menu item (`runPendingLauncherRowAction`); if the item is not offered (e.g. one variant installed), the □ menu stays open.
- **Remove = confirm + undo:** the first ✕ only arms (`.armed`, "ONCE MORE ✕…", resets after
  `CARD_REMOVE_ARM_MS` 3 s; navigating/closing also disarms), the second calls `removeLauncher`. Then for
  `CARD_REMOVE_UNDO_MS` (8 s) the toast reads "NAME REMOVED · △ UNDO" (`showStatus(..., { ms })`) and the home screen's
  △ (`handleSidebarContentInput` checks `launcherUndoPending()` before the tile's own △)
  calls `undoLauncherRemoval()` → `undo-remove-launcher`. The removal step itself is `removeLauncherWithUndo(id, name)`,
  shared with Settings → Launchers (same arm + undo there) — the undo half lives in `renderer/home/launcher-remove-undo.js`
  (loaded before `card-menu.js`). Main logs `launcher removed: <id>` / `launcher restored: <id>`. The main process keeps a one-element trash (`lib/launcher-list/launcher-trash.js`) for
  `LAUNCHER_REMOVE_UNDO_MS` (30 s) with the entry, its order position and its custom ROM sources; the imported icon
  is deleted when the trash empties. A new removal finalises the earlier one.
- **"Its games" row** (`actions`): shown only if `launcherHasGamesEntry(l.id)`: the id is in `LAUNCHER_ID_TO_GAMES_SOURCE`
  (usually 1:1 with the panel's source id: ryujinx/pcsx2/cemu/rpcs3/ppsspp/dolphin/melonds/duckstation/lutris/
  steam; `retroarch` → `'retro'`, as there is no single RetroArch list) **or** `l.id === 'heroic'` (its three stores
  have no single `heroic` filter). On select, `openLauncherGamesFromCardMenu(id, gp)` **closes the menu first**,
  then calls `openGamesPanelForLauncher(id)` (async: it first checks with the launcher's `list-*` IPC that there is at
  least one hit); `false` → a `toast.cardGamesEmpty` and the panel is not opened at all (user decision — no empty
  panel flash). Heroic: `pickHeroicSource(gameRows)` filters to the first non-empty store in
  `HEROIC_SOURCE_PRIORITY = ['gog','legendary','nile']` (L2/R2 hops to another; there is deliberately no combined
  virtual `heroic` filter). `openGamesPanel(initialSource)` takes the starting source.
- **Accent page:** the fixed `CARD_ACCENT_PALETTE` (8 hex + "Default") as `.theme-swatch` colour swatches; ✕ =
  `setLauncherAccent({ id, accent })` (`null` clears). A fixed palette, not HSV (the overlay is 85 % opaque).
  The `suppressLaunchersToast` flag swallows the generic "ORDER SAVED" toast (the menu shows its own).
- Keyboard fallback: `cardMenuKey(btnIndex)` (the `settingsKey` pattern, shared `synthPadFrame`).

## Quick power menu

Start/Options/Menu (`BTN.start`, `buttons[9]`) opens, from **anywhere** on the home screen, a standalone overlay:
Power off / Reboot / Sleep / Close program. `createOverlay` (`quickPower`), `handleQuickPowerInput`; closing syncs
`HOME_EDGE_KEYS` (`syncOnClose`), on entry `{ cross: true }`. `QP_ROWS`: `poweroff`/`reboot`/`suspend`
(`armed: true`, two-step ✕) + `quit` (`armed: false`, immediate `window.launcher.quit()` — the same as the PS combo;
the watcher restarts the launcher at the next BT trigger). No new IPC (`systemAction`/`quit` already existed).
Hand-rolled `edge()` input (not `navList`: "armed" is a third state next to focus/selection), through
`createArmedActionList` ([overview.md](overview.md#settings-view-factories)).
This menu and Settings → System → Power are **two code paths on purpose** (call-site level), so the quick button
does not depend on the settings navigation depth; only the repeated mechanism is shared.

## Screensaver

After the configured gamepad inactivity (`idleTimeout`, default 3 min, 0 = off) a black `pointer-events: none` overlay
shows the **active launchers' icons spinning and bouncing** (the classic bouncing-logo pattern; deliberate on an OLED
TV: a static image — even a static clock — would itself be a burn-in risk) plus a **discreet bouncing clock**
(`HH:MM`, `stepAxis`, no rotation, slower `ATTRACT_CLOCK_SPEED` 55 px/s, updated only at the minute change).
`z-index: 300` — above every overlay. No icon–icon collisions (walls only; an aesthetic/complexity decision). **No
CEC interaction** (turning the TV off/muting would be too aggressive for a visual saver, and the CEC state cannot be
queried reliably from here).
- `pollGamepad()` at the very top (before the branches, like the volume buttons) aggregates the pad, calls
  `noteActivity(gp)` (any button **or** stick movement counts as activity, not only threshold-crossing input) and
  `checkIdle()`. Pure functions: `isIdle(lastInputAt, now, thresholdMs)`, `stepAxis(pos, v, dt, size, boundMax)`,
  `resolveIdleFocus(hasFocus, hadFocus, now, lastInputAt)`.
- **It counts and starts only while the launcher window has focus** (`document.hasFocus()`, not `document.hidden`, which
  covers both "hidden, a game is running" and "another window is in front"); on focus **return**
  `resolveIdleFocus` resets `lastInputAt` to now, so time spent in the background does not count. `main.js` binds the
  `window` `blur` event to `onLauncherBlur()` (`idleHadFocus = false` + hide), because while the window is hidden
  `requestAnimationFrame` (and `checkIdle` with it) pauses, so no loop could notice the focus loss.
- `showIdleOverlay()` spawns an `<img class="attract-icon">` per active launcher (the Games card excluded) with random
  position/direction/spin (`spawnAttractIcons`), driven by its own `dt`-based rAF loop (`attractTick`, ≤ 50 ms/frame);
  `hideIdleOverlay()` cancels the rAF and empties the overlay. It uses inline `transform: translate() rotate()`
  (theme CSS specificity rules out a class).
- **Auto sleep / idle BT disconnect** (`idle-power.js`): `autoSuspend` / `idleDisconnect` measure idleness only while the
  launcher is focused, once per stretch; sleep goes through `system-action`, the disconnect through
  `disconnect-idle-controllers` → `bluetooth.disconnectGamepads()`.
- **Poll throttle while idle:** every `pollGamepad` re-schedule goes through `pollNext()`: with no pad input for
  `IDLE_POLL_MS` (2 s) and `!document.hidden`, `setTimeout(pollGamepad, 66)` (~15 fps) instead of
  `requestAnimationFrame`; the first pad delta returns to rAF (≤ 66 ms latency to the first press). A hidden window
  keeps rAF (the browser stops it by itself). The idle overlay is covered by the same 15 fps; `attractTick`'s own rAF
  stays at 60 fps. Pure helper `shouldThrottlePoll(hidden, lastInputAt, now, idleMs)`.
- **Auto sleep / idle disconnect decisions:** "idle" is the same as for the screensaver (no pad button/stick input **and** the launcher window has focus); a
  running game does not count (the launcher is hidden, the focus-return reset zeroes the counter, `isLaunching` also blocks); one minute before auto sleep a toast
  (`toast.autoSuspendWarning`) appears and any button cancels it; the disconnect has no warning because PS reconnects at once; **each action fires at most once per
  idle stretch** (one `lastInputAt` value) — otherwise the huge idle time measured after a resume would put the machine straight back to sleep; both default off
  (sleep Off/30/60/120 min, disconnect Off/10/20/30 min); disconnect = every connected BT gamepad (wired pads untouched). Limits: only controller input counts as
  activity (not keyboard/mouse); after a wake with no controller (power button) the next sleep arms only in a new stretch after the first controller input; a
  disconnected main controller reconnecting does not start TV mode (the BT trigger's "launcher already running" guard).
- A forgotten-input gotcha: see "panel close / launcher return" in [input.md](input.md#edge-trigger-gotchas).

## Startup splash

The logo's **lift-off animation** covers the start while everything loads in the background (2026-10-27): a controller with the
D-pad-shaped rocket seated in its pad → the pad shakes (ignition: glow, smoke puffs, flame) → the rocket lifts off and the
**camera follows it up: the controller slides out of the frame at the bottom** (`.sp-world`), the rocket grows to the logo size and
its flame shrinks to the logo's short one → the lettering **"LAUNCHERS / LAUNCHER"** slides in **to the right of the rocket**
(final frame = the logo, rocket + lettering centred; no controller). The program's user-visible name is *Launchers Launcher*.
- **Parts:** `index.html` `#bootSplash` (first element of `<body>`: an inline SVG, 1280×720 viewBox — the controller/smoke are in the design's own coordinates inside `.sp-world`, the CSS places them — the letters are *paths*, so no
  font/network is needed at the first paint) + `styles/08-boot-splash.css` + `renderer/boot/boot-splash.js` (a boot script after
  `#sbMenu`, outside the renderer bundle). **Pure CSS animation**, no JS frame loop.
- **Timeline** (the `sp-total` animation on the root = 3.4 s; the delays/durations of the parts sum to that —
  `test/contracts/boot-splash.test.js` guards it): fade-in 0–0.5 s · ignition 0.5–1.2 s · lift-off 1.2–2.7 s (the rocket flies to the logo position, the world drops away, the flame goes long → short) · lettering 2.3–3.4 s.
- **Dismissal = BOTH:** the home screen is drawn (`boot-splash.js` observes the menu rail `#sbMenu` getting its rows — no coupling
  to renderer code) **and** `sp-total` ended. The animation always plays through
  (user decision) — a fast start does not cut it short; a slow start holds the final frame (the flame keeps flickering).
  Then `.is-leaving` fades it out (0.45 s) and the element is removed. A 20 s failsafe removes it anyway.
- **Skip + input lock (2026-12-02, user request):** a **new** button press (or a key) during the splash jumps to the final frame
  (`boot-splash.js` `skip()`: the finite animations are `finish()`ed — the infinite twinkle/flicker keep running), holds it for
  `SKIP_HOLD_MS` (0.5 s), then fades (still only once the home screen is drawn). **No input reaches the UI behind the splash**: the
  gamepad loop's `splashBlocksInput()` (`renderer/gamepad.js`, first thing after the idle check — not even L1/R1 or a PS combo) swallows
  every frame while `#bootSplash` exists, sends the skip as a `splash-skip` DOM event on the root (the boot script is outside the bundle),
  and after the splash is gone keeps blocking **until every button is released** — so the skipping press never acts on the home screen or
  the setup wizard. Sticks/axes are not checked (a drifting stick or a trigger axis resting at −1 would keep the gate shut). Keys: a
  window-capture `keydown` listener in `boot-splash.js` swallows them (except while the fatal overlay is shown).
- **Starts over when the window is shown (2026-12-05):** at startup the window is created hidden while the outputs switch
  ([output-tv.md](../output-tv.md#the-window-during-the-startup-switch)) and the page — and this animation — already run. The
  `startup-window-shown` push (`onStartupWindowShown`) sets every splash animation's `currentTime` back to 0, unless it already
  ended, was skipped or is leaving — so it is seen whole. A missed push (the boot script not yet loaded) only means it started
  moments early. The e2e boot scenario checks it.
- **The BASE style is the final frame**; keyframes only give the `from` state (`both` fill). So `data-motion="off"` (the global
  `animation: none !important`) leaves a **static logo** — and the `animationcancel` event (or `animationName === 'none'` at
  the first style resolve) marks the animation done, so the static logo goes away as soon as the menu is ready.
- **Fixed colours** (`#0E1120` / `#FF7A1A`; no stylesheet is needed for the first paint). `z-index: 340`:
  above the screensaver (300), below the brightness/night filters (350/351) and the fatal error overlay (400).
- The renderer reload (fatal overlay ✕, renderer-crash recovery) shows it again — the only reload triggers.
- **Offscreen tools:** `test/e2e/harness.js` has a scenario that checks the splash is removed (and not before 3.3 s);
  `tools/user-guide/user-guide-shots.js` removes it right after the load (it would cover the shots). A new offscreen script that
  photographs the real UI must do the same.
- **Previewing the animation** (offscreen, deterministic): pause all `document.getAnimations()` and set `currentTime` per
  frame, then `capturePage()` — no wall-clock waiting.
- **Logo assets:** `assets/logo/` (`logo.svg`, `logo-wordmark.svg`, `logo-512.png`); where the logo is used: the `.desktop` icon
  (`share/launchers-launcher.desktop`), the XDG autostart entry, the favicon, the Electron window `icon`, and the setup wizard's
  welcome step (`.wizard-logo`). The window title / `.desktop` `Name` = "Launchers Launcher"; the foreground guard's KWin
  `activateWindow('Launchers Launcher')` matches the window title — they change together. Internal identifiers
  (`launchers-launcher-*` files/units, the repo folder, data dirs) were deliberately NOT renamed.
