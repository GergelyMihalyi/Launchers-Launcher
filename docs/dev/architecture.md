# Architecture

Launchers Launcher is an **Electron kiosk app for a single machine** (the author's PC, KDE Plasma + Wayland; GNOME on X11 too
since 2026-09-26): a fullscreen, frameless launcher you navigate with a controller, used to start Steam / Heroic / RetroArch
and emulators. It is wired to a **"TV mode"**: host-level shell scripts under `bin/` (triggered by `systemd --user`) close
programs around the launcher; **the launcher itself** switches monitor and audio when entering TV mode (the `display` config
key's startup profile) and **powers the TV on over CEC** — but only when the startup monitor is the CEC adapter's connector
(the TV).

## Contents

- [Process and file map](#process-and-file-map)
- [`main.js`: the composition root](#mainjs-the-composition-root)
- [IPC conventions](#ipc-conventions)
- [Preload and the sandbox](#preload-and-the-sandbox)
- [Shared main/renderer files](#shared-mainrenderer-files)
- [Folder organisation rules](#folder-organisation-rules)
- [File size and responsibility](#file-size-and-responsibility)
- [`lib/` folder map](#lib-folder-map)
- [Typing without a build step](#typing-without-a-build-step)
- [Data and assets](#data-and-assets)
- [Where to read next](#where-to-read-next)

## Process and file map

| Entry / file | Role |
|---|---|
| `bin/start.sh` (`npm start`, the watcher, the menu icon) | asks `bin/start-plan.js` for the ozone platform decision + the Electron binary, then `exec`s Electron — no wrapper process stays beside the launcher (a Node + `npm` wrapper held ~75 MB for the whole run, measured 2026-12-03) |
| `bootstrap.js` | the real entry (`package.json` `main`): single-instance lock, `try { require('./main.js') }`, global error safety net, self-update rollback — [install-update.md](install-update.md) |
| `main.js` | the composition root — below |
| `preload.js` | `contextBridge` exposing `window.launcher.*` |
| `index.html` + `renderer/**` + `styles/NN-*.css` + `styles/sidebar/` | the UI (the sidebar layout); native ES modules, no build step — [renderer/overview.md](renderer/overview.md) |
| `shared/` (`controller-id.js`, `launcher-registry.js`, `facet-vocabulary.js`, `game-key.js`, `tri-state.js`, `favorite-order.js`) | the modules shared by main and renderer: ES modules (`shared/package.json` `"type": "module"`) — the renderer imports them, main `require()`s them (Node's `require(esm)`, Electron's Node 24) |
| `lib/**` | Electron-free services (unit-testable) |
| `bin/*.sh`, `systemd/`, `share/` | host integration — [install-update.md](install-update.md) |
| `data/`, `assets/` | versioned data and artwork |
| `tools/` | developer tools (`new-emulator`, `capture-host-output`, `install-smoke`, `user-guide` screenshots, `measure-resources` — the running launcher's CPU / memory from `/proc`) |
| `docs/user-guide/`, `docs/dev/` | end-user guide and this developer documentation |

## `main.js`: the composition root

`main.js` constructs the `lib/` services, calls the `lib/ipc/*` `register*Ipc({ ipcMain, … })` functions, and drives the
life cycle (`whenReady`, `forceQuitCleanup`, `relaunch`). **It contains no business logic and no `ipcMain.on/handle` call**:
a channel's name sits next to its handler in `lib/ipc/<domain>-ipc.js`. It is under the general line ceiling like every
file: a group of constructions that grows in it moves out as one factory called once from main (`create*Services` /
`register*Ipc` group) — main keeps only the shared state (the window reference, `launchSequenceActive`, `hostInstallActive`), the
order and the lifecycle. It has six numbered sections (`// ═══ N. … ═══`):

1. early steps before ready (logger **first**, `bootConfig`, safe mode, GPU, ozone) · 2. launcher-list state
(`lib/launcher-list/launcher-state.js` `createLauncherState`: `raw()` = `customLaunchers`, `list()` = `orderLaunchers` +
`applyAccentOverrides` + `applyCategories`, `load()` also hands the native/flatpak variant map to `lib/xdg.js` — no merge with
built-ins: there are none since the v2 model, [history.md](history.md)) · 3. Electron-free services (the game-data layer is ONE call:
`lib/games/game-data-services.js` `createGameDataServices` builds the worker scans, the emulator descriptors, `usage`, the cover
downloads, `recentCovers` and `recentGamesMerge`, with their circular wiring inside; the launcher tiles' live state is
`lib/launcher-list/launcher-live-state.js` `createLauncherLiveState`: the "● RUNNING" poll + the "Not installed" recheck + usage as
the `launchersWithUsage()` payload, `pushLauncherState()`) · 4. the window — ONE call, `lib/window/window-services.js`
`createWindowServices`: the foreground guard, `createLauncherMover`, the startup reveal, the renderer crash guard / start check / hang
watchdog, `logChildProcessGone`, `bringToFront` (the `second-instance` handler of section 1) and `createWindow()` (returns the window,
main stores it): `createMainWindow` in `lib/window/main-window.js` (the hardened `webPreferences`, the navigation lock to the single
entry page `ENTRY_PAGE`/`entryPagePath`/`entryPageUrl`, the permission lock `denyPermissions`, the renderer crash guard
`watchRendererCrashes`, its `watchers`: the renderer start check + the hang watchdog) + the load-time steps (main's `onFirstLoad`
warmup, the move to the startup monitor, the GPU check) · 5. IPC per domain: the IPC groups of `lib/ipc/ipc-groups.js`, among them the launch domain
(`registerLaunchDomainIpc` = `lib/launch/launch-services.js` `createLaunchServices` — the launch controller with its host adapters:
flatpak kill / install check, PS + Select force close, window activation, the Steam Big Picture raise — plus do-not-disturb while playing
and the session's "recently played" bookkeeping, + the `launch-ipc` channels; main hands over its own state as `hooks`, the window
watchers of `lib/launch/launcher-watchers.js` among them) · 6. the life cycle.

A section depends only on the ones above it; callbacks handed over at construction run only after `whenReady`. The only true
cycles are the emulator descriptor ↔ `recentCovers`/`recentGamesMerge` (a lazy getter, inside `createGameDataServices`) and the construction-time callbacks
(`launchersPayload`, `onDerivedChanged`, …). A `register*Ipc` returns its handlers when main needs them
(`gamesHandlers.scheduleGamesWarmup`, `outputHandlers.abandonPendingMonitor`). The startup chain is one explicit dependency
chain (logger → config → launchers → services → window services (`foregroundGuard`/`createWindow`) → `gamesHandlers` →
launch services (launch controller + `doNotDisturb`) → `registerDevicesIpc` (`outputHandlers`) / `registerAppUpkeepIpc` →
`app.whenReady`).

**Relaunch = `relaunch(reason)`** (`forceQuitCleanup()` + `app.relaunch()` + `app.exit(0)`) — the watcher's exit-code
convention in one place; `update-ipc` and the renderer-crash guard use it. `forceQuitCleanup` also stops a detached
inhibit, flushes the cover-miss cache and abandons a pending monitor switch.

## IPC conventions

Renderer → `window.launcher.X()` (preload) → `ipcMain.on/handle('event-name', …)`. Fire-and-forget actions use
`ipcRenderer.send` + `ipcMain.on`; queries returning data use `invoke` + `handle`. **Main → renderer feedback goes through
`sendToRenderer('event', data)`** — the guarded helper (`mainWindow && !mainWindow.isDestroyed()`); never call
`mainWindow.webContents.send` directly, because an async command finishing later may find the window `null`.

- **A new channel:** write the preload method with the channel as a **literal string**
  (`ipcRenderer.invoke('channel', …)` — there is no separate name map, 2026-12-03), and register it in its **domain's** `lib/ipc/<domain>-ipc.js` `register*Ipc` with a **literal string**
  (`ipcMain.on/handle('channel', …)`) — never in `main.js`. A new domain = a new `lib/ipc/<domain>-ipc.js` + one call in
  `main.js` section 5. `test/contracts/ipc-channels.test.js` fails if the two sides do not cover each other (its main-side scan
  takes every `lib/**/*.js` that calls `sendToRenderer(`).
- **`ipcMain` is wrapped once** (`guardIpcMain`, [infrastructure.md](infrastructure.md#validation-of-renderer-input)); fields
  from the renderer are taken over with `lib/validate.js`; every constructor calls `requireDeps` (`test/ipc/require-deps.test.js`
  enforces it). An async `on` listener RETURNS its Promise (`(event, p) => h.run(p)`) — the guard logs a rejection with the
  channel name; a `.catch(() => {})` of its own would only hide it.
- **A new `lib/ipc/*` constructor** (`register*Ipc` / `create*Handlers`) has the shape
  `function x(deps) { const { … } = deps; requireDeps(deps, [<fields without a default>], 'x'); … }`
  (`lib/ipc/require-deps.js`). A missing field then throws at **startup** — where the self-update rollback in `bootstrap.js` still
  protects — instead of on the first IPC call hours later. Only `undefined` counts as missing; `null` is an intentional "none".
- **Related domains in one call** (`lib/ipc/ipc-groups.js`, because of the `main.js` line cap): `registerLauncherListIpc` =
  launcher-manage + the in-app flatpak install (`flatpak-install-ipc`, receives manage's `addLauncher`; split off launcher-manage
  2026-12-08) + launcher-variant (the variant module receives manage's `saveLauncherEntry`) + launcher-sections (a launcher's
  category + the user-made menu sections, split off launcher-manage 2026-12-06); `registerGamesDomainIpc` =
  games + recent (`loadGames`) + game-sources (`invalidateGameSource`); `registerDevicesIpc` = output (returns its handlers) + TV mode /
  CEC + Bluetooth + Wi-Fi + system power + clipboard; `registerAppUpkeepIpc` = prefs + setup wizard + save backups (returns `saves`) +
  diagnostics + update (returns `appUpdates`); `registerLaunchDomainIpc` = the launch state machine (`createLaunchServices`, returned) +
  `launch-ipc` (receives the machine's `spawnGame` / `switchToRunning` / `cancelLaunch` / session calls). The channels stay in the member modules, whose constructors check their own deps; the
  members of one group share ONE deps object, so a new member's dep name must not clash with a sibling's (same name = same meaning).
- **Domain files worth knowing** (all `register*Ipc({ ipcMain, … })`):
  `diagnostics-ipc.js` — the Log sub-view (`readLogTail` reads only the END of the file), export, the bug-report package
  (`export-bug-report`, [infrastructure.md](infrastructure.md#bug-report-package)), renderer errors, the startup timeline,
  the input loop's `renderer-heartbeat` (the hang watchdog), `get-app-info`, the self-test, missing-package install;
  `update-ipc.js` — self-update, config restore, "What's new" (the relaunch is injected);
  `bluetooth-ipc.js` — Bluetooth devices and the PS-combo pad;
  `wifi-ipc.js` — the Wi-Fi picker;
  `system-power-ipc.js` — power actions and `quit-launcher`;
  `downloads-ipc.js` — the download activity behind the top bar's chips (`get-download-activity`, `download-activity-changed`);
  `clipboard-ipc.js` — `read-clipboard-text`, the Ctrl+V of the on-screen keyboard (the main-side `clipboard`).
- **List handlers** (`list-audio-sinks`, `list-monitors`, `list-bt-devices`, `read-log`, …) return **`{ ok, items }`** through
  `safeList(label, fn)`, not a bare array. `ok: false` = the command failed (timeout …); the renderer then shows
  `renderSubviewError(...)` instead of a silently empty list. **Follow this for every new list handler**, and on the renderer
  side `if (!res.ok) { renderSubviewError(...); return; }`. (`lib/ipc/bluetooth-ipc.js`'s `bt-device-changed` payload is a bare `devices`
  array — that is a push, not a handler reply.) **`safeList` is `lib/ipc/safe-list.js` `createSafeList(log)`, built at the
  top of `main.js`'s services section, right after `sendToRenderer`**, because the games/TV/output handlers need it at their own
  construction.
- **Preferences** do not get their own channels: every key of `PREFS` (lib/prefs.js) travels over the generic `get-pref` /
  `set-pref` / `pref-changed` triple ([infrastructure.md](infrastructure.md#preferences)).
- **`log-client-error`** (renderer → main) writes renderer errors to the log as `[renderer] <context>: <message>`
  (fields stringified, capped at 4000 chars; the line shape is `lib/log/client-error-log.js`) so the Log sub-view shows a renderer
  crash too — on a kiosk without devtools this is the only trace of one.
- **Push channels worth knowing:** `running-changed` (the ● RUNNING badge; deliberately separate from `launchers-changed`,
  which makes the renderer show an "ORDER SAVED"/"LAUNCHERS UPDATED" toast), `app-closed`, `app-error`,
  `games-warmup-state`, `active-session`, `launchers-changed`, and the `*-changed` push of every preference.
- **Launcher-removal undo trash, install in flight, monitor switch queue:** one-element main-side state in the relevant
  `register*Ipc` closure.

## Preload and the sandbox

Electron ≥ 20 (including the project's `^45`) runs the preload with `sandbox: true`; `mainWindowOptions()`
(`lib/window/main-window.js`) writes it out explicitly, with `spellcheck: false`, and `guardNavigation()` forbids
`will-navigate` / `window.open` so the kiosk window never leaves `index.html` (`test/contracts/window-hardening.test.js`).
`spellcheck: false` because the UI has no text field (the on-screen keyboard is its own DOM) and on Linux Chromium would fetch Hunspell dictionaries from a
Google CDN. The navigation lock exists because a stray `<a href>` (in the changelog) or a drag-and-drop would otherwise navigate the whole kiosk window
away with no way back; the fatal overlay's `location.reload()` is not a `will-navigate`, and both guards log a `log.warn`.
**Permission lock** (`denyPermissions()`, on the window's `webContents.session`): every permission request is refused (logged as
`permission lock: <name> request refused`) and every permission check answers `false`. Electron's default is to GRANT: measured on a
scratch Electron 45 (2026-12-08), a page got `Notification.requestPermission()` → `granted`, `permissions.query({ name: 'camera' })` →
`granted` and a working `getUserMedia({ audio: true })` without any prompt; with the lock `denied` / `NotAllowedError`, the Gamepad API
unaffected. The UI needs none of them (pads = Gamepad API, fullscreen = main's `setFullScreen`, clipboard / devices through main) —
**a new feature that needs a web permission = an allow-list in `denyPermissions`, never dropping the lock**; the WARN line names it.
In a sandboxed preload **`require()` works only for `electron`** (and `electron/renderer` / `electron/common`; since Electron 45
the `events` / `timers` / `url` shims and the `Buffer` / `setImmediate` / `clearImmediate` globals are gone too — use
`setTimeout` / `queueMicrotask`, `URL`, `Uint8Array` / `TextEncoder`; `ipcRenderer` keeps its EventEmitter methods): requiring a
local file (e.g. `require('./data/launcher-catalog.json')`) fails silently/with an error at the top of the script, so
`contextBridge.exposeInMainWorld(...)` never runs and **`window.launcher` is missing entirely** (an early `TypeError`
stops every `renderer/*.js`: no home screen, no gamepad). Anything the preload needs from a file or config must be loaded in
**the main process** and passed through `ipcMain.handle` + `ipcRenderer.invoke` (as `get-launchers` and `list-audio-sinks`
do).
**The one exception, for synchronous data before first paint:** `get-boot-state` (`ipcRenderer.sendSync` in the preload,
`ipcMain.on` + `event.returnValue` in main) returns the safe-mode reason (`window.launcher.initialSafeMode`) and a corrupt-config
rescue of this start (`initialConfigRecovery`, [infrastructure.md](infrastructure.md#config-store)) **blockingly**. Use
`sendSync` only for such rare start-up cases.

A push listener's wrapper has a block body — `onX: (cb) => { ipcRenderer.on('x', …); }` — so it returns nothing: the expression form
returned `ipcRenderer` itself, and `contextBridge` copied part of it (`_events`, `_maxListeners`) into the page (2026-12-09).

Every IPC channel name appears **once** in the preload, as a literal in its method (main is the other side, with the same
literals; the preload is sandboxed and cannot share a constants file by `require`). There was a separate `CH` name map until
2026-12-03 — it repeated every name and pushed the unsplittable file to its 450-line ceiling, so it was inlined.
`test/contracts/ipc-channels.test.js` requires each call to use a single-quoted literal and each channel to appear in one call. `module.exports = { api }` (guarded) exists only for the type export.

## Shared main/renderer files

- **`shared/controller-id.js`** — controller-type detection shared by main and renderer (`classifyController(text)` → `dualsense` /
  `dualshock` / `xbox` / `generic`); an ES module — main `require()`s it, the renderer
  imports it. Main calls it with the `bluetoothctl` Modalias+Name blob, the renderer with the Gamepad
  API's `pad.id`. **Never rewrite the vendor/product logic elsewhere.** It also holds `CONTROLLER_SYMBOLS` and
  `controllerSymbols(type)` ([devices.md](devices.md#controller-identification-and-battery)).
- **`shared/launcher-registry.js`** — the shared data registry of the Games panel's emulator sources
  ([launchers/README.md](launchers/README.md#module-layout)); loaded by `<script src>` after `shared/controller-id.js` and before the
  renderer. Test: `test/shared/launcher-registry.test.js`; `test/contracts/launcher-tables.test.js` fails when a table row is missed.
- **`shared/game-key.js`** — THE game key format: `<source>-game-<id>` (the `spawnGame()` appId, `usage`, recent / favorites /
  collections, per-game settings), `retroarch:<system>:<label>` (a playlist row), `retroarch-rom:<path>` (a RetroArch ROM's per-game
  settings), the shared `retroarch-game` launch appId. `gameKey` / `parseGameKey` / `steamAppIdOf` / `retroarchEntryKey` /
  `parseRetroarchEntryKey` / `retroarchRomKey` / `retroarchRomPathOf` / `launcherIdOfAppId`. **A key is never built or parsed by hand.**

## Folder organisation rules

**Mandatory for every new file in the whole project** (user decision, 2026-09-24: files go into the logically fitting folder
**from the start** — later "packing" is expensive, and a thematic structure reads better to a human):

1. **Group by role/domain, not by technical type** (`lib/ipc/`, `lib/launchers/`, `renderer/settings/`, `docs/dev/<topic>`).
2. **If a fitting folder exists, the file goes there**, even if the root is "handy": a new `*-ipc.js` into `lib/ipc/`, a new
   emulator module into `lib/launchers/`, a new sub-view into `renderer/settings/`.
3. **No folder yet but the new file is the 2nd member of a family** (same role/domain): create the folder **now** and move the
   first member in the same change — do not wait for five. A single lonely file needs no folder of its own.
4. **Roots** (repo root, `lib/`, `renderer/`) hold only entry points and truly lonely, widely used infra
   (`lib/config/config.js`, `lib/exec.js`, `renderer/util.js`).
5. **The file name stays unique project-wide, with its role suffix** (`lib/ipc/games-ipc.js`, `lib/launchers/steam-library.js`,
   `renderer/settings/output/settings-audio.js`) — grep, stack traces and the log stay unambiguous; the folder name does not replace
   the suffix.
6. **Tests mirror the source subfolders**: `lib/ipc/x.js` → `test/ipc/x.test.js` (the glob finds them recursively; a test in a
   folder requires `../../lib/...`, the repo root is `path.join(__dirname, '..', '..')`). Exceptions: repo-level contract tests in
   `test/contracts/`, shared helpers in `test/helpers/`.
7. **When moving / making a folder, update:** relative `require`/`import('./types.js')` paths (one level up: `../exec.js`), the
   `main.js` requires, the renderer's `import` paths + its `index.html` `<script type="module">` line, tests that read source
   (`test/contracts/ipc-channels.test.js`, `renderer-smoke.test.js`, `dom-ids.test.js`), `jsconfig.json` `include`, and docs
   references. Use `git mv`. A test that reads a source as `path.join(root, 'lib', '<file>')` is not caught by a require rewrite —
   update it by hand (the `test/contracts/` tests walk `lib/`/`renderer/` recursively and need no change).

## File size and responsibility

User decisions (2026-12-02, 2026-12-08): files are built in the right structure **from the start**, instead of being split up after
they grew too big — on 2026-12-08 every file was split under the ceiling below, and the rules here keep it that way without another
round of splitting. The rules for the code INSIDE the folders:

1. **One file = one responsibility, said in one sentence** — the file's header comment. If it needs "… and … and …", it is two files.
2. **Tables, not branches.** Behaviour that differs per item (an emulator, a preference, a source, a menu row) is a table row or a
   descriptor field (the emulator descriptor, `PREFS`, `SETTINGS_MENU`, `GAME_LOADERS`), not one more `if` in the core — a new item
   then does not grow the central file.
3. **Pure logic apart from the wiring.** Parsers, decisions and calculations are plain functions (testable without Electron / the DOM);
   the I/O, DOM and IPC wiring is a thin layer around them.
4. **A new sub-domain = a new file from its first version.** If a new feature is a part of its own (≈ 80+ lines, its own state or its
   own input) and the target file is already over 200 lines, it starts in its own file in the fitting folder (folder rule 3 applies).
5. **Renderer:** an overlay or a sub-view is its own file; one that grows splits into HTML building and input handling (the
   `renderer/games-panel/` pattern: `games-panel` the core, `-render` / `-cells` the HTML, `-input` the gamepad dispatch). A simple
   preference view is one factory call in `settings-simple-prefs.js`.
6. **CSS:** one file per surface/area, numbered by cascade position; a file reaching the ceiling is split into numbered files with
   the cascade unchanged.
7. **The ceiling** (`test/contracts/file-size.test.js`, it fails the pre-commit hook): **300 lines per JS file, 400 per stylesheet,
   with no exceptions** (the i18n tables and the tests are exempt). The 2026-12-02 ceiling (450 / 600) had a ratchet list for the
   files already over it; it emptied, the ceiling came down, and an exception list is never brought back. **Never raise a ceiling to
   fit a change** — move code out instead.
8. **The growth guard** (`test/contracts/file-growth.test.js`, also in the pre-commit hook): a file over **200** lines may grow by at
   most **40** lines in one commit. It reads what is STAGED (`git diff --cached --numstat`, modified files only, the same file set as
   the ceiling); with nothing staged — `npm test`, CI — it checks nothing. It is the "from the start" half of the rule: a feature that
   would add more to a big file is a new file in the same commit, not a split later. A real exception (a table that grows by rows):
   `FILE_GROWTH_OK=1 git commit …`, with the reason in the message.
9. **The plan names the place.** A proposal (step 1 of the task workflow) says which file new code goes into, why, and its size after
   the change; when a touched file would reach ≥ 90 % of its ceiling (JS 270 / CSS 360), the extraction is part of the same task.
10. **The line ceiling** (`test/contracts/line-length.test.js`, pre-commit): **200 characters per line** in the same file set (+ the
   `bin/*.sh` scripts and `install.sh`), so the line-count cap does not push code sideways. Wrap instead: a multi-line `import { … }`,
   a part of an HTML template pulled into a `const` (`rawHtml(...)` in the outer template), a regex built from `.source` pieces or
   split into two table rows, a reflowed comment. Exempt only a line carrying a data blob with no natural break (inline `<svg>`,
   a `data:` URI, a `unicode-range` list).

## `lib/` folder map

| Folder | Contents |
|---|---|
| `lib/` (root) | shared infra: `exec`, `clipboard-text` (a clipboard write read back — on Wayland Electron's `writeText` from a controller press is lost, so `wl-copy`), `timings`, `desktop-env`, `text` (`clipText`, `escapeRegExp`), `prefs`, `xdg`, `net`, `fs-atomic`, `fs-read` (the never-throwing JSON / text / byte-range reads), `file-hash` (the streamed sha256 of a file), `command-path` (`resolveOnPath`: the `which` lookup without a spawn), `ttl-cache`, `single-flight` (keyed in-flight dedupe), `types`, `dir-browse`, `system-power`, `validate` (the shared validators of renderer payloads) |
| `lib/timings/` | the timeouts by domain — `launch-timings.js`, `exec-timings.js`, `download-timings.js`, `output-timings.js`, `background-timings.js`, `ipc-timings.js`; the code requires only their index, `lib/timings.js` ([infrastructure.md](infrastructure.md#timeouts)) |
| `lib/flatpak/` | the flatpak helpers: `flatpak-parse` (the pure output / argument parsers), `flatpak-cli` (the best-effort `ps` / `list` / `info` / `kill` calls + the streaming `runFlatpak`), `flatpak-vulkan-layer` (one VulkanLayer extension: runtime branch, installed, install) — [infrastructure.md](infrastructure.md#flatpak-helpers) |
| `lib/log/` | the app log: `app-log` (`createLogger` + the ONE shared `appLog()` of bootstrap.js and main.js), `log-lines` (level classification, tail, export), `client-error-log` (a renderer error's log line), `resource-log` (the hourly `[resources]` line: CPU / memory per Electron process type + the external commands spawned) |
| `lib/config/` | the config store (`config` — the entry: get / set / patch + the type check; its parts `config-file` (path, cached read, atomic write), `config-key-types` (`KEY_TYPES`), `config-backups` (daily backups, restore, the corrupt-file rescue)), the preference building blocks of `lib/prefs.js` (`pref-factories`: bool / enum / bool-flags; `structured-prefs`: main controller, TV-mode lists, seen tips, launch options), its boot chain (`config-boot`), the schema migrations (`config-migrations`), the transfer between machines (`config-transfer`) |
| `lib/startup/` | startup decisions + stability: `early-switches` (main.js section 1 in one call), `safe-mode`, `fatal-policy`, `gpu-fallback`, `ozone-platform`, `startup-timeline`, `window-reveal` (the hidden window shown after the startup outputs), `renderer-start-check` (did the UI come up: the healthy point, the rollback marker, rollback / one reload) |
| `lib/launcher-list/` | the launcher **list** (≠ the `launchers/` folder): `launcher-list` (list / order / accent / categories + sections / v2 migration — and the FACADE re-exporting the other two, passed to the IPC modules as `launchersLib`), `launcher-state` (main's active list held between reloads), `launcher-live-state` (the tiles' "● RUNNING" poll + "Not installed" recheck + usage as ONE payload, main.js section 3), `launcher-trash` (a removal with its undo window), `launcher-variants` (native ↔ flatpak, manual path, install detection), `launcher-safety` (the add-launcher payload gate + the manual executable check), `appimage-scan` (a catalog program's AppImage in `~/Applications` / `~/AppImages` / `~/.local/bin` — the last native candidate), `flatpak-installer` (the in-app Flathub install: one `flatpak install -y` per app, one overall progress) + `flatpak-install-batch` (its pure batch bookkeeping), `flatpak-install-errors` (why an install failed, as an actionable reason) |
| `lib/ipc/` | IPC per domain (`*-ipc.js`, `finish-setup.js`): handler body + channel registration (`register*Ipc({ ipcMain, … })`); `require-deps` (the constructors' fail-fast deps check), `ipc-guard` (the guarded `ipcMain`), `safe-list` (the query handlers' `{ ok, items }` answer), `ipc-groups` (related domains in one call: launcher list, games domain, devices, app upkeep) |
| `lib/host-deps/` | the machine's system dependencies: `selftest`, `host-packages` (installing the missing ones from the launcher), `format-drift` (external command output format alarm) |
| `lib/launchers/` | per-launcher/emulator discoverers (`<x>-library.js`, + `duckstation-disc`, `dolphin-disc`, `ppsspp-disc`, `ryujinx-title-id`, `retroarch-history` + `retroarch-recent` (its order + the runtime logs' times), `retroarch-cores` (the installed core of a system), `cemu-icon` (iconTex.tga → PNG cover), `steam-config`), `emulator-sources/` (the descriptor: one `<id>-source.js` per registry emulator + the `emulator-sources.js` composer that derives the rest from the registry), `rom-access.js`, `flatpak-grants.js`, `custom-roms-library.js` |
| `lib/launchers/shared/` | the discoverers' common format parsers/helpers: `iso9660`, `param-sfo`, `pbp-reader`, `ps-game-db`, `png-encode`, `game-id`, `cover-cache`, `cover-miss-cache`, `cover-override`, `zip-reader`, `vdf-text`, `yaml-scalar` (one scalar of a flat YAML file), `rom-variants` (No-Intro tags → same ROM / version group), `libretro-rdb` (RetroArch `.rdb`), `libretro-thumbs` (server → GitHub mirror), `libretro-thumb-index` (a repo's boxart listing, GitHub API, 30-day disk cache) + `libretro-thumb-match` (label → ROM file name → short name), `libretro-archive-path` (`<zip>#<member>`) |
| `lib/launch/` | launch / running detection: `launch-services` (main.js section 5 in one call: the launch controller + its host adapters + do-not-disturb + the session bookkeeping), `launch-controller` + its parts (`launch-child` — a native program in its own systemd scope, `launch-scope` —, `launch-window`, `launch-session`, `external-process-watch`, `launch-return`, `launch-force-close`), `launch-specs` (pure cmd/args builders), `launch-gates` (the pre-spawn gates of the `launch-*` handlers: rejection, the game file's existence, a fresh launcher for the env, the emulator's first-launch config), `emulator-game-launch` (the registry emulators' launch by the descriptor's `launch` field), `game-launch-env` (launch options + the per-game env providers + `envFeatureLaunchers`, the launchers those features reach), `launch-options`, `launch-errors`, `launcher-watchers` (what runs only while the window is in front: the running poller, the install recheck, the evdev watcher), `rom-file-check` (does the game file exist — a `test -e` process with a timeout, so a sleeping NAS cannot freeze main), `launcher-close` (closing a running launcher on confirmation), `force-close` (PS + Select), `running`, `running-poll`, `session-handoff` (the running session handed to the next run after a crash, [launching.md](launching.md#a-crash-during-a-game)), `do-not-disturb` |
| `lib/window/` | the kiosk window and its services: `window-services` (main.js section 4 in one call: the window + guard / mover / reveal / crash guard / start check / watchdog), `main-window` (the kiosk window + hardening), `foreground-guard`, `renderer-watchdog` (the hang watchdog on the renderer's heartbeat), `window-to-output` (moving the launcher to an output), `window-activate` (bringing another app's window to the front) |
| `lib/output/` | display / audio / TV (`displays` + its DE backends `displays-kde`/`displays-gnome` (+ its pure `mutter-config`) + the `kscreen-doctor -j` parser `monitor-parse`, `audio` + its `pactl` parsers / volume step `audio-parse`, `cec`, `tv-mode`, `startup-outputs`, `monitor-switch` (the startup monitor's switch + the "Keep this display?" countdown), `startup-sink-follow` (the startup sink follows a final monitor switch) + `monitor-edid` (a connector's EDID monitor name)) |
| `lib/recent/` | usage + "recently played" + cover fill-in (`usage`, `derived-recent-cache` (the read-time "recently played" lists: TTL + background refresh), `usage-stats` (its read-only views), `favorite-games`, `recent-games`, `recent-games-merge`, `recent-covers`, `session-refresh`, `games-first-seen`) |
| `lib/games/` | the Games panel list merge + warm-up + cache clearing + details + view preferences (`game-loaders` (`GAME_LOADERS`, the single source table, + the warmup it runs), `games-list`, `games-warmup`, `games-cache`, `game-details` (+ `art-origin`: where its pictures come from), `game-info-service` (builds the details / metadata / facets services for `game-details-ipc`), `game-data-services` (builds the game-data layer for `main.js`: worker scans, emulator descriptors, usage, cover downloads, recent covers / merge), `games-prefs` [source filter, grid/list, sort, hidden games — re-exported by `lib/prefs.js`]), `game-collections` (own collections), `retroarch-lists` (the RetroArch list IPC bodies with the duplicate/version merge), `emulator-lists` (the registry emulators' list + lazy network cover IPC bodies, `source`-whitelisted), `retroarch-cover-bulk` (the launcher menu's "Download missing covers" job); `facets/` — the Games panel filter's data (`game-facets`, `facet-rules`, `played-games`) |
| `lib/games/metadata/` | the details' metadata providers (`game-metadata` table, `steam-`, `heroic-`, `gametdb-`, `nlib-`, `recomp-`, `retroarch-metadata` (+ `retroarch-meta-index`: the playlist × `.rdb` join of the scan worker), `rdb-serial-metadata` — PS2 / PSP by serial, `metadata-index-store` — the worker-built index the last three share, `remote-json-cache` — the per-game web answer of `nlib-` and `steam-`, `ps-gamedb-metadata` — DuckStation's gamedb) + the screenshots (`local-screenshots` lister, `emulator-screenshots`: where each emulator saves them, under what name) |
| `lib/scan/` | library scans in killable child processes, two lanes (`scan-lanes`, `scan-pool`, `scan-child`, `scan-worker`, `scan-sources`, `scan-meta-cache`) |
| `lib/sidecars/` | state files for shell scripts / the DE (`main-controller`, `autostart`, `tv-mode-enter`, `xdg-autostart`) + the start-up resync (`sidecar-sync`) |
| `lib/bluetooth/` | BT device management + the BT-trigger signal parser + the user-given device names (`bluetooth`, `bt-trigger-parse`, `bt-device-names`); the `bluetoothctl` / `upower -d` text parsers (`bt-info-parse`); the device list in one BlueZ D-Bus call (`bluez-objects`) + a pad's battery from the kernel power supply (`sysfs-battery`); pairing (`bt-pair-session` — the process; `bt-pair-steps` — its pure event → action decisions; `bt-agent-parse`) |
| `lib/evdev/` | the main-side controller watcher on `/dev/input` (`evdev-pads`: the PS-combo pad's MAC, the PS + Select hold, hotplug) + its pure decoding / pad state (`evdev-pad-state`) |
| `lib/apps/` | installed applications for the "＋ Add launcher" wizard (`desktop-entries`, `installed-apps`, `app-icons`) |
| `lib/network/` | the Wi-Fi picker's `nmcli` (`wifi` — the calls; `wifi-parse` — the pure output parsers, the password redaction, the validators) — ≠ `lib/net.js` (the downloader) |
| `lib/proc/` | the process table from `/proc`: `proc-stat` (one stat line: comm, state, ppid, CPU ticks, start time; same-process check) + `proc-table` (the one walk; [infrastructure.md](infrastructure.md#reading-proc)) |
| `lib/update/` | self-update + "What's new" + dependency report (`self-update`, `git-run` — its never-prompting git calls —, `changelog`, `dep-health`) + the added launchers' background updates (`app-updates`, `rpcs3-update`) + the drift of `install.sh`'s copies outside the repo (`installed-copies-drift` = the table + the pure comparison, `installed-copies-check` = the reads; [install-update.md](install-update.md#installed-copies-the-drift-check)) |
| `lib/downloads/` | the top bar's download chips, main side: `download-activity` (one group per launcher: the explicit install / update jobs + the observed `net.js` downloads, show delay / settle / done timing), `download-owner` (whose download it is, from its target path); handlers in `lib/ipc/downloads-ipc.js` ([infrastructure.md](infrastructure.md#download-activity)) |
| `lib/bug-report/` | the bug report package: assembly, config allow-list (**a new key is left out until it has a row**), redaction, zip writer ([infrastructure.md](infrastructure.md#bug-report-package)) |
| `lib/saves/` | game save discovery + backup (`save-sources`, `recomplauncher-saves`, `save-backup`; handlers in `lib/ipc/saves-ipc.js`) |
| `lib/mangohud/` | the MangoHud overlay: `mangohud-layout` (pure tables → `MANGOHUD_CONFIG`), `mangohud-store`, `mangohud-host`, `mangohud-icon` ([mangohud.md](mangohud.md)) |
| `lib/proton/` | Proton switches: `proton-switches` (the pure `PROTON_SWITCHES` table), `proton-store`, `proton-game-state` (a game's client, runner and resolved rows), `proton-value-options`, `heroic-`/`steam-proton-config` (the client's own runner + env, read only), `proton-logo` ([proton.md](proton.md)) |
| `lib/steam-env/` | a Steam game's env through its launch-option wrapper: `steam-env-files`, `steam-launch-option` ([proton.md](proton.md#steam-games)) |
| `lib/frame-gen/` | frame generation (lsfg-vk 2.x): `lsfg-vk`, `lsfg-flatpak`, `lsfg-install`, `frame-gen-store`, `frame-gen-rules` (the pure rules: readiness, display, PC-game FPS cap), `emulator-vulkan`, `zink-fps-limit` ([frame-gen.md](frame-gen.md)) |
| `lib/emu-setup/` | the emulator setup: the game folder in the ES-DE layout (`emu-systems`, `rom-root`), RetroArch's own scan (`retroarch-scan`), BIOS / key recognition + copy (`bios-catalog`, `bios-targets`, `bios-import`), starting configs (`emu-seed-templates`, `emu-seeds`), the checklist (`emu-setup-status`); handlers in `lib/ipc/emu-setup-ipc.js` ([emu-setup.md](emu-setup.md)) |

| `lib/emu-config/` | an emulator's OWN config file as text, shared by every domain that reads one (launchers, saves, metadata, emu-setup, frame-gen, update): `ini-text.js` (a `[Section]`'s entries / one INI value, a sectionless cfg value, an INI from a table), `config-dir.js` (a folder value → a path: `default`, `~`, RetroArch's `:`, relative), `emulator-config-edit.js` (one value set in place, four formats). **A new INI / cfg reader goes here, not a new section loop in a library** |

The renderer's folder map and its module rules are in [renderer/overview.md](renderer/overview.md#file-layout-and-modules).

## Typing without a build step

Every `lib/*.js` starts with `// @ts-check`; `jsconfig.json` has `checkJs`, `strict: false`, `types: ["node"]` (no DOM for `lib/`),
`resolveJsonModule`. `lib/types.js` carries **only JSDoc `@typedef`s** (`Launcher`, `DisplayConfig`, `DesktopProfile`,
`FeedbackPrefs`, `MainController`, `TvModePrefs`, `UsageEntry`, `RecentGameEntry`, `Monitor`, `AudioSink`, `Logger`) and exports `{}` at
run time. Reference with `/** @param {import('./types.js').Launcher[]} x */`. **`npm run typecheck`** = `tsc -p jsconfig.json &&
tsc -p jsconfig.renderer.json` — **TypeScript 7**, the native (Go) `tsc`: both projects in ~0.8 s, 5.9 needed ~5 s (no transpile; `npm start` is untouched; `test/contracts/typecheck.test.js` runs it inside
`npm test`, `t.skip()` if `typescript` is not installed — a fresh clone before `npm install`). `preload.js`, `main.js` and
`bootstrap.js` are included (Electron ships its own `electron.d.ts`), and `shared/**` (`module: nodenext` — the setting under
which TypeScript allows a CommonJS file to `require()` an ES module). The preload's `window.launcher` API is an `api` constant. **The renderer is a separate project:**
`jsconfig.renderer.json` (`lib: dom`, `module: preserve` — `nodenext` would treat the CommonJS package's `.js` as CommonJS) +
`renderer/globals.d.ts` (`window.launcher` = `LauncherApi`, copied from the preload's `api` with a **mapped type** — an
object literal defined in JS has an "open" type [JSLiteral] on which a mistyped method would not be an error). **Both projects have
`noUnusedLocals: true`**; `.editorconfig`: 4 spaces, LF. A new error gets a real fix (a JSDoc type / `/** @type {HTMLElement} */
(…)` cast) — **never `@ts-ignore`**. **TypeScript 7 in JS:** a bare JSDoc `{object}` / `{Object}` is a real `object` (5.x read it
as `any`), so reading a property of it is an error — type a dependency by its module (`typeof import('../flatpak/flatpak-cli.js')`, `Pick<typeof
import('./running.js'), 'detectRunningLaunchers'>`) or a `lib/types.js` typedef, a pass-through list with `@template`; a JSON
catalog stays `any[]`. A `new Promise` resolved with no value needs `/** @param {(value?: void) => void} resolve */`. The
editor's own TypeScript (VS Code's bundled one) may still be 5.x — `npm run typecheck` is the gate.

## Data and assets

- `data/launcher-catalog.json` (the launchable catalog — see [config-keys.md](config-keys.md#launchers)), `require`d by main.
- `assets/icons/<id>.(png|svg)` — launcher icons **local and versioned** (no remote URLs: the kiosk works offline); a
  `data/launcher-catalog.json` / `customLaunchers` `icon` is a relative path. `assets/fonts/` (the sidebar's local fonts, OFL),
  `assets/logo/`.
- `styles/NN-*.css` — the shared renderer CSS in numbered files: `01-base` tokens/modes · `02-home` clock, controller badge,
  warm-up · `03-status` toast/loader · `04-panels` Settings + common panel elements · `05-keyboard` · `06-games-panel` ·
  `07-screen-overlays` TV exit/volume/screensaver/error · `08-boot-splash` · `09-mangohud-preview` · `10-device-rows` the BT / Wi-Fi rows
  and the BT pairing question · `11-emu-setup` · `12-loading-states` the icon loader + the empty state · `13-game-details` · `14-standalone-popups` the installer + "What's new" ·
  `15-setup-wizard` the wizard's logo, button-layout grid and check list · `16-cover-badges` the marks on a game cover (feature badges, ★, NEW, hidden); then `styles/sidebar/NN-*.css` (the layout's own look,
  re-tokenizing the shared surfaces); plain `<link>`s in `index.html` **in numeric order** (the number is the
  cascade position; `test/contracts/css-links.test.js` guards it; a new file = the right number + one `<link>`); a relative
  `url()` from `styles/` is `../assets/...`. Separate files rather than an inline `<style>` — a static file load, not a bundler.
- `share/launchers-launcher.desktop` — the desktop-entry template (`@REPO@` token).

## Where to read next

[README.md](README.md) is the index. The per-domain pages: [infrastructure.md](infrastructure.md),
[config-keys.md](config-keys.md), [launching.md](launching.md), [games-panel.md](games-panel.md), [launchers/](launchers/README.md),
[output-tv.md](output-tv.md), [devices.md](devices.md), [platforms.md](platforms.md), [install-update.md](install-update.md),
[renderer/](renderer/overview.md), [testing.md](testing.md).
