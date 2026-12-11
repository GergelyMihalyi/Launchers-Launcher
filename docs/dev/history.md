# History: what was removed or replaced, and why it matters

Only things that could come back as a question, or whose "why not that way" saves a dead end. The full record is in git.

## Removed or replaced

- **The classic carousel layout, the themes and the background images (removed from `main` 2026-12-02, user decision).** The
  sidebar layout became the only home screen (`index.html`; the old `index-sidebar.html` was renamed). Gone from `main`: the
  carousel (`renderer/home/carousel*.js`, the quick-launch and Continue bars, the Games card), the 15 themes (`themes/`, the
  `theme` key, the Theme sub-view, `boot-theme.js` / `boot-cards.js`), the per-theme background images (`assets/backgrounds/`,
  `data/backgrounds.json`, the `background` key), the `uiLayout` key + the "Interface layout" setting + the wizard's Layout / Theme
  steps, the `recentGamesUi` key, the Games panel's "Recently played" row (it only showed on the classic layout). **The last state
  is kept on the `classic-ui` git branch** (frozen, not developed further — a future revival starts from there). The old config
  keys (`theme`, `background`, `uiLayout`, `recentGamesUi`) are not migrated away: unknown keys stay inert in `config.json`, so
  checking out the branch still finds the old choices. A future theming of the sidebar would be redesigned, not restored.
- **One IPC channel triple per preference (replaced 2026-12-02).** Every simple preference used to have its own `get-x` / `set-x` /
  `x-changed` (≈ 75 channel names, 3 preload methods each). Now ONE triple `get-pref` / `set-pref` / `pref-changed` carries every
  key of `PREFS` (lib/prefs.js) — [infrastructure.md](infrastructure.md#preferences).
- **The root udev trigger chain (removed 2026-09-10).** A rule in `/etc/udev/rules.d/99-dualsense-tv-mode.rules` watched BT
  gamepad connects and ran `/usr/local/bin/dualsense-tv-mode.sh` **as root**, which dropped back to the user with
  `sudo -u` / `su -l`; the TV-mode exit was a hard-wired `/usr/local/bin/tv-mode-exit.sh`. Replaced by the root-free
  `systemd --user` chain (BT trigger watching BlueZ over D-Bus + `sweep_connected` at start-up + `tv-mode-enter.sh` from the
  sidecar); the exit moved into the main process. Removal criteria that were verified before deleting: reconnect churn
  clean and `gdbus monitor` survives `systemctl restart bluetooth`; days of stability; no SDDM-autologin on the machine, so
  "fires as root before login" gave nothing (the watcher socket and the user's apps only exist after the session starts);
  the "already connected when the watcher starts" gap closed by `sweep_connected`; a cold start with the controller left on
  confirmed (the launcher entered TV mode by itself after login). The old files and the `sudo rm` were done on the machine
  and in the repo.
- **`bin/dualsense-connect.sh`** and the four old root JSON files (`launcher-order.json`, `launchers-custom.json`,
  `display-config.json`, `theme-config.json`) — the latter were merged once by `config.migrateFromLegacy()` (not deleted; a
  `_migratedFrom` marker was written; `.gitignore` covers them on the development machine). The merge itself was removed
  2026-12-06: those files only ever existed on the development machine, long migrated.
- **Built-in launchers (launcher model v2).** Steam/Heroic/RetroArch used to be fixed built-ins; now they are catalog entries
  (`common: true`) and every active launcher lives in `customLaunchers` and is removable. A one-off migration copied the three
  into `customLaunchers` for installs that had finished setup. The old, always-empty `data/launchers.json` was deleted
  2026-09-24. The migration's code (`migrateBuiltinLaunchers`, `seedBuiltinCustomLaunchers`, the `disabledBuiltins` /
  `_launcherModelV2` key types) was removed 2026-12-06 — every install is past it (the public repo starts at 1.1.0); its
  `MIGRATIONS` row stays as a no-op, because it holds schema number 1.
- **TV volume / mute over CEC** (`tv-volume` / `tv-mute` IPC, `cecUserControl`; removed 2026-12-06): no UI had called them since the
  main-menu Square/L2/R2 binding was dropped (2026-09-11). For a rebind: `cec-ctl -s --playback -o PC -t<target>
  --user-control-pressed ui-cmd=volume-up|volume-down|mute --user-control-released` (`display.cecTarget`; `mute` is a **toggle** on
  the TV; `--give-audio-status` is unreliable on a plain TV, so only a toast, no numeric bar). The `ddc` field of
  `get-tv-capabilities` (always false) went with them.
- **Per-emulator IPC channels** (8 emulators × 3 channels) → the three shared `{ source }` channels (2026-09-26).
- **TV volume/mute on the main menu (Square + L2/R2, 2026-09-11):** the buttons were freed for other roles; the CEC handlers
  remain unbound.
- **△ as the Settings button** → Select/View; △ now opens the Games panel. PS alone used to quit the launcher; it is now a
  deliberate no-op and PS+○ quits (2026-09-22).
- **The `feedback.wideSettings` switch** (a 4K-only conditional two-column Settings layout with an `@container` query): the
  panel is now always a fixed-size two-column box (2026-09-13).
- **The overlapping "solitaire" cover cascade** in the Games grid (≈ 68 % row overlap): replaced by an even gap on request
  (2026-09-17).
- **A per-launcher "ensure all missing covers at once" download** → the windowed lazy fetch shared by all network-cover
  sources (2026-09-22).
- **`--disable-gpu --disable-software-rasterizer` in `npm start`** → hardware GPU by default (software rendering cost ~38 %
  of a core idle vs ~7 %); there is deliberately no `--disable-software-rasterizer`.
- **The Games panel's old "12-step paging" D-pad** (RetroArch ROM list) → a real cover grid with letter jump (2026-09-18).
- **The Heroic/RetroArch-only "recently played" panel strip** → one cross-source strip from `globalRecentGames`.
- **The old fake 2 s `.loading-bar`** and the grey skeleton rows → the shared launcher-icon loader.
- **Per-theme `--glow` hack** → the `--focus-shadow` full-value token.
- **The two-layer stylesheet ("classic base + sidebar override", until 2026-12-06)** → one layer. `styles/sidebar/01-sidebar-base.css`
  re-set ~80 declarations of the shared `styles/NN-*.css` rules (tokens, root size, clock, panels, chips, the exit bar) that were left
  from the classic look; its values were merged into those rules and the file removed (its fonts, tokens and scrollbars are in
  `styles/01-base.css`). Verified by a computed-style snapshot of every element in 44 scenes × the 5 colour schemes (scratch tool, built
  on `tools/user-guide/`): identical, apart from two dead values of the always hidden `.clock-date`.
- **The spawn watchdog** (`spawnWatchdogMs` 6 s, `err.spawnTimeout`, removed 2026-12-09): it waited for a child's `spawn` / `error`
  event, but Node emits one of them on the very next tick after `spawn()` (a throwing `spawn` is caught in `launch-child.js` `start`), so
  it could never fire — [launching.md](launching.md#the-launch-state-machine).
- **The "● RUNNING" poll with a `ps` spawn every 4 s** (until 2026-12-08) → the process names read from `/proc` every 10 s
  (`lib/proc/proc-table.js`). The spawn cost ~33 ms CPU a round, ~0.8 % of a core on an idle home screen; the `/proc` walk ~3–5 ms
  ([launching.md](launching.md#running-detection-and-the--running-badge)).
- **A `showStatus()` that overwrote the running toast** (one 3 s timeout per call) → a queue (`renderer/toast.js`): poller pushes
  arriving together swallowed each other, and an old timeout cleared the new toast early.
- **△ = a launcher tile's settings on the home grid** (until 2026-12-03, user decision) → □, as everywhere else; △ there is only the
  undo after a removal.

## Deliberately rejected (do not re-add)

- **`pkill -f <pattern>` in TV mode** — it killed the system-wide VS Code (the pattern `vscode` also matched
  `/usr/share/code/...`). `tv-mode-enter.sh` uses only `flatpak kill` by id and `pkill -TERM -x` with the **exact** name.
- **Adding TV-mode `preCommands` from the Settings UI** (user decision 2026-12-05, when `closeNative` got its UI): it would be the one
  renderer payload that reaches a shell (`bash -lc`), against every other gate (`checkLauncherPayload`, the launch options);
  the UI shows and removes them, adding stays a `config.json` edit — [output-tv.md](output-tv.md#closing-programs-on-entry).
- **Automatic launcher reordering by usage** — a predictable card position is the point on a kiosk; the manual pin (and the
  passive `★ FAVORITE` badge) cover the need.
- **A separate `systemd/launchers-launcher.service`** (the "B" variant) — dual life-cycle responsibility next to the watcher; the
  crash-restart lives in `bin/launchers-launcher-watcher.sh`.
- **Replacing `cec-toolbox` wholesale with raw `cec-ctl`** — `powerOnTv()` stays fallback-only (`cec-toolbox on` first).
- **A `display.cec` `"auto"/"always"/"never"` enum** and an HDMI-hotplug poll — the `tvIsStartupMonitor` bool + connector match
  is enough. (The targeted `display.cecPowerOn: false` kill-switch is a separate, allowed opt-out bool.)
- **A comment diet in hot-path files** — the user rejected it (2026-09-08): the generous Hungarian comments are intentional.
- **A bundler/build step for the renderer, mandatory ESLint/Prettier, multiple user profiles** — against the project's pillars.
- **An immediate stderr capture of launched apps** — SIGPIPE risk when the launcher quits, and Steam/Proton output would grow a
  file for hours.
- **Auto-granting flatpak filesystem access to every emulator** (extending the melonDS model silently) — it widens a sandbox
  without asking; the shipped design is "show, then grant on confirmation, keep a revocable record".
- **A synchronous main-process fallback when the scan worker fails** — it would reintroduce the freeze; failures degrade to
  errors and a cooldown instead.
- **Lazy loading of emulator library modules at start-up** — measured: loading all of them is ~36 ms cold, not worth the
  complexity.
- **A "what should I play?" random picker** (user: "no random") and **a per-user profile by controller** (a "multiple user profiles" idea, rejected as against
  the project's pillars; only a deliberate reversal could bring it back) — and a `strict: true` TypeScript setup.
- **A daily playtime limit / parental control** (a PIN-protected per-day cap that would end a game with a warning 10 minutes before): the user declined it
  (it also clashes with the "no multiple profiles" pillar); the shipped, non-blocking variant is the playtime *reminder* shown on return from a game.
- **Sending CEC standby when switching *away* from the TV** to a desktop monitor — only power-on is implemented; standby on switching back could disturb an AVR-passthrough
  setup (a `standbyOnExit` hand flag covers leaving TV mode instead).
- **Ball-to-ball collisions in the screensaver:** measured as negligible in CPU/GPU (n ≈ 4–12 icons → tens of pair checks; no tunnelling at ≤ 7.5 px/frame), so purely
  an aesthetic and complexity decision: it needs a `resolveCollisions(icons)` over the whole array (worse testability than the then pure per-axis `stepAxis`) and a
  non-overlapping spawn; left out. Since 2026-12-08 the motion is compositor animations ([renderer/home.md](renderer/home.md#screensaver)) —
  collisions would need a per-frame JavaScript step again, i.e. the ~3× CPU that change removed.
- **Node's compile cache (`module.enableCompileCache()`) in `bootstrap.js`** (measured 2026-12-08): plain Node 24 loaded all of `lib/`
  in ~58 ms instead of ~77 ms, but inside Electron 45's main process it gained nothing (~62 ms with and without, after a warm cache) —
  not worth a cache folder.
- **Replacing the home screen's `.sb-glow` `filter: blur(10rem)` with a `radial-gradient`** (measured 2026-12-08 in a nested KWin, the
  real `index.html` with the user-guide data, separate runs): VRAM 144.5 MiB at 1080p and 306.6 MiB at 4K with and without it, the idle
  CPU the same (~0.5–1 %) — Chromium does not keep a costly layer for it. Not worth a visual change.
- **Considered and dropped in the Electron 44 review:** replacing `get-boot-state`'s `sendSync` by `webPreferences.additionalArguments` (~1 ms gain, a second data path to
  maintain); moving `lib/net.js` to Node 24's global `fetch` (the redirect/`maxBytes`/timeout logic must stay and `lib/` is tested on Node ≥ 22.12); `@types/node`
  ^22 → ^24 (it would admit APIs the supported Node 22.12 lacks — only together with an `engines` bump: done 2026-12-06); a blanket rewrite to modern CSS
  (`@starting-style`, `:has()`, container queries) — adopt it when a file is touched anyway; scan workers → Electron `utilityProcess` (Electron-independence of `lib/` matters more).
- **Persisting the sleep timer** — a self-arming timer is wrong on a kiosk; it is session-only.
- **Turning Chromium's Wayland colour management off** (`--disable-features=WaylandWpColorManagerV1`, Electron 45 upgrade,
  2026-12-04): a new stderr line was misread as the cause of a "darker picture"; a KWin screenshot then showed
  Electron 44 and 45 pixel-identical and the switch itself darker (KWin no longer converts the untagged surface). Reverted the
  same day — see [platforms.md](platforms.md#wayland-vs-x11-ozone).

- **The user-guide clips as GIF, or encoded by ffmpeg's `libwebp_anim`** (2026-12-10): a GIF's 256 colours band the dark gradients
  and the backdrop cross-fades, at several times the size. ffmpeg's animated WebP encoder sets no key frames and treats a change below
  its quality-dependent threshold as "unchanged", so a slow dark fade left the previous screen's outlines in the picture (still faint
  at quality 95). Pillow's encoder with `kmin`/`kmax` key frames was clean and ~2× smaller, but a Python dependency for a Node tool;
  the clips are encoded by Chromium + our own container writer instead ([testing.md](testing.md#the-end-user-guide-screenshots-and-clips)).

## Decisions whose reason is easy to forget

- **A TV that does not answer the CEC power-on still gets the picture** (user decision 2026-12-08): after the 3 verified attempts the
  startup profile switches the desktop monitor off anyway — no fallback to the desktop ([output-tv.md](output-tv.md#cec)).

- Config keys never change type; a new shape gets a new name (a downgrade guard protects a rollback).
- The scan metadata cache persists only when a worker explicitly enables it, so tests cannot wipe the real cache.
- `bootstrap.js` is the entry so a parse error in `main.js` is catchable and the self-update rollback can act; the
  single-instance lock lives there too.
- `main.js` is a pure composition root with a line ceiling (now the general one of `test/contracts/file-size.test.js`, no exception); every channel name lives next
  to its handler in `lib/ipc/<domain>-ipc.js`.
- The "always on top" setting (`alwaysOnTop`) does **not** call Electron's `BrowserWindow.setAlwaysOnTop()`: Wayland deliberately lets
  no client force its stacking order, so the API is unreliable there. The setting only switches the foreground guard on or off
  ([launching.md](launching.md)); its `moveTop` + `focus` + KWin activation is the path proven on the machine.
- **The melonDS kill-watch was removed (2026-12-04).** melonDS has no controller exit, so PS alone used to force close it: the
  launcher window was deliberately **not** hidden during a melonDS session (a hidden Electron window's renderer loop stops, so the
  Gamepad API would never see the press), the renderer caught PS on its own edge state and sent `kill-active-game` (`flatpak kill`,
  `SIGTERM` for a native melonDS), and the 45 s renderer watchdog had to treat the session as "taken over". It was never extended
  to other emulators, and once the PS + Select force close (2026-12-02, [launching.md](launching.md#force-close-combo-ps--select))
  closed any launched program main-side, with the window hidden, it became the only special case of the launch controller —
  removed with its `killable` descriptor field, its meta fields, the `kill-active-game` / `app-launched` channels and the
  renderer's `killWatchActive`. melonDS is now closed with PS + Select like every other emulator.
