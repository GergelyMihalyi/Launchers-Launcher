# Config keys (`~/.config/launchers-launcher/config.json`)

Schema, defaults, behaviour and gotchas of every key. How the store itself works (atomic writes,
`KEY_TYPES`, migrations, backups, transfer) is in [infrastructure.md](infrastructure.md#config-store).

**Rules for a new key:** add it to `KEY_TYPES` in `lib/config/config-key-types.js`; never change an existing key's
type (a new shape = a new name); if the renderer reads / writes it, add one row to `PREFS` in `lib/prefs.js` (+ the preload's
`PrefKey`) — it then travels over the generic `get-pref` / `set-pref` / `pref-changed` channel, no new channel
([infrastructure.md](infrastructure.md#preferences)); add it to `PORTABLE_KEYS` only if it is machine-independent and carries no
command or path. The main process **only stores** preference values — the effect (scale, sound…) is applied in the renderer or
the relevant service. A key REMOVED with a feature is just left out of `KEY_TYPES` (it stays inert in the file): the classic
layout's `theme`, `background`, `uiLayout`, `recentGamesUi` (2026-12-02, [history.md](history.md)).

## Per-game settings

Every per-game setting is a `{ <game key>: value }` object key (the key: `shared/game-key.js` — `<source>-game-<id>`,
`retroarch-rom:<path>`), read and written through ONE helper, **`createPerGameMap(config, key, { normalize, isDefault })` in
`lib/config/per-game-map.js`**: an invalid entry is dropped on read and refused on write, a key is at most `MAX_GAME_KEY` (4096 —
a RetroArch ROM key carries the path) characters, at most `MAX_GAMES` (2000) games, and **the default is no entry** (`null` or a
default value removes it). A "default / on / off" choice stores `true` / `false` (`shared/tri-state.js`, the same vocabulary in the
renderer's ✕ cycle); a field-wise value (`protonGames`, `protonGameValues`) is `fieldsValue(ids, valid)` — no field left = no entry.
**A new per-game key = one `PER_GAME_KEYS` row** (`retroarchRom: true` if a RetroArch ROM may carry it — `lib/games/retroarch-lists.js`
keeps the variant copy carrying one) + its `KEY_TYPES` row + the store's `createPerGameMap` call (`test/config/per-game-map.test.js`
checks both); the bug report counts every row automatically. Today: `gameLaunchOptions`, `frameGenGames`, `frameGenFpsCap`,
`frameGenFlowScale`, `mangohudGames`, `protonGames`, `protonGameValues` (the rows below).

## Look and language

| Key | Type | Notes |
|---|---|---|
| `language` | string | `hu` (default) / `en`. Every user-visible string goes through `tr()` and must exist in **both** tables. Applies live (no restart). The setup wizard persists it too. |
| `uiScale` | string | `small` / `normal` (default) / `large` → `--ui-scale` 0.88 / 1 / 1.15 multiplying the root `rem`. |
| `keyboardLayout` | string | `abc` (default — alphabetical, the only layout before the choice) / `qwerty` / `qwertz` → the on-screen keyboard's letter rows (`renderer/keyboard/keyboard-grid.js` `KB_LAYOUTS`). Asked by the setup wizard's Keyboard step, also Settings → Controllers → Keyboard layout; portable. See [renderer/input.md](renderer/input.md#on-screen-keyboard). |
| `colorScheme` | string | `mint` (default) / `ocean` / `amber` / `oled` / `light` → `<html data-color-scheme>` re-sets the CSS tokens (`styles/sidebar/06-sidebar-color-schemes.css`; mint = the base tokens, no attribute). Renderer-side effect only; portable. See [renderer/sidebar.md](renderer/sidebar.md#color-schemes). |
| `gameStripBottom` | boolean | Default false. `true` = the home screen's game strips (Games, Favorites, the game collections) sit at the bottom with only the selected game's art above them, and □ opens the game's own page instead of the details popup (Settings → Appearance → *Game strip at the bottom*). Renderer-side effect only; portable. See [renderer/sidebar.md](renderer/sidebar.md#game-strip-at-the-bottom-and-the-game-page). |
| `feedback` | object | `sound`, `rumble`, `motion` (default on, `!== false`), `contrast`, `slowRepeat`, `screenReader` (default off, `=== true`). New switch = one line in `FEEDBACK_DEFAULTS` + one in the renderer's `FEEDBACK_ROWS`; the renderer normalises with `normalizeFeedback(raw)` — do not destructure the push payload by field. `screenReader` also enables `force-renderer-accessibility` from the next start. |
| `screenDim` / `nightMode` | number | Software dim 0/20/40/60 % and warm filter 0/1/2 as overlay layers over the launcher UI only (no DDC; the game and the monitor brightness are unaffected). |
| `idleTimeout`, `volumeStep`, `volumeMax`, `tvExitHold`, `autoSuspend`, `idleDisconnect` | number | Whitelisted selector values (`enumPref`; unknown → the default, which equals the previously hard-coded value). `idleTimeout` 0/3/5/10/30 min (0 = screensaver off); `volumeStep` 2/5/10 %; `volumeMax` 100/85/70/50 % — enforced **in the main process** by `stepVolume` (never pulls an already-higher volume down; TV/CEC volume unaffected); `tvExitHold` 3/5/8/10 s — **deliberately no "off"** (○ hold is the only controller exit from TV mode; PS+○ closes the launcher); `autoSuspend` 0/30/60/120 min and `idleDisconnect` 0/10/20/30 min are measured by `renderer/home/idle-power.js` only while the launcher is focused. New numeric selector = `enumPref` + a `PREFS` row + `KEY_TYPES: 'number'` + one `createPrefSelectSubview({ id, pref, … })` call (`renderer/settings/settings-simple-prefs.js`) + a `SETTINGS_MENU` row. |

## Launchers

| Key | Type | Notes |
|---|---|---|
| `customLaunchers` | array | **The active launchers** (all `custom: true`, all removable — there is no built-in launcher since model v2). Added by `add-launcher`; a full-object payload first passes `checkLauncherPayload` (see below). `remove-launcher` also removes the id from `launcherOrder`, and deletes the launcher's custom ROM source and imported icon. |
| `launcherOrder` | array | Display order (ids). Unknown ids dropped; launchers not listed go last in native order. After a reorder the grids redraw. |
| `launcherAccents` | object | `{ id: '#rrggbb' }` override of a launcher's accent; invalid hex ignored. |
| `launcherCategories` | object | `{ id: category }` — the launcher's section in the sidebar layout: `launcher` / `emulator` / `media` or a `customSections` id. **Only a choice differing from the default is stored**: the default is the catalog entry's `category` (matched by id, flatpak appid or native binary — `defaultCategoryOf`), else `launcher` — so an existing install needed no migration. An unknown / deleted section falls back to the default (`applyCategories`); main puts the effective `category` on every launcher of the payload. Card menu → Category ▸, the add wizard's Category row. Portable. |
| `customSections` | array | `[{ id: 'section-<x>', name, icon }]` — user-made sidebar sections (max `SECTIONS_MAX`, name ≤ 40, `icon` from `SECTION_ICONS` = the renderer's `SB_SECTION_ICONS`). Deleting one drops its `launcherCategories` entries (the launchers go back to their default). IPC: `get-custom-sections` / `save-custom-section` / `remove-custom-section` + the `custom-sections-changed` push. Portable. |
| `launcherPaths` | object | `{ <catalog-id>: <absolute executable> }` — a manually located native launcher (AppImage/tarball outside `PATH`). It is the **first candidate** of `nativeCmdsOf`, so detection, variant detection and the payload gate all handle it. Only absolute paths; the file must exist, be a plain executable and not an interpreter. `find-launcher-executables` suggests candidates (name / AppImage id, one level deep). An AppImage in the usual folders (`~/Applications`, `~/AppImages`, `~/.local/bin`) needs no entry: `appimage-scan.js` adds it as the LAST candidate ([launchers/README.md](launchers/README.md#native-vs-flatpak-variant)). |
| `customGameSources` | array | `[{ launcherId, dirs, exts, argsTemplate }]` — a ROM folder for an added launcher that has no library module (see [launchers/README.md](launchers/README.md#custom-rom-folders)). |
| `setupDone`, `configVersion` | boolean/number | "Setup wizard finished", schema version (`lib/config/config-migrations.js`). The retired markers `_launcherModelV2` / `disabledBuiltins` (the v1 → v2 launcher model) and `_migratedFrom` (the old root JSON files) may still sit in an old config: unknown keys, kept untouched, read by nothing. |

**Catalog** (`data/launcher-catalog.json`): the versioned list of launchers a user can add. Fields:
`id`, `name`, `hint`, `icon`, `cmd`, `args`, `accent`, optional `flathubId` (for in-app
`flatpak install`) and `common: true` (steam/heroic/retroarch — first in lists, pre-ticked in the
wizard). **Every entry has `nativeCmd`** (a string or a candidate list for distro-specific binary
names, e.g. `["pcsx2-qt","pcsx2"]`; first one on `PATH` wins; optional `nativeArgs`), or
`"flatpakOnly": "<reason>"` when no native release exists (`test/contracts/data.test.js`). Optional `renamedFrom`: the
entry's old, end-of-life Flathub app IDs — an added launcher still carrying one is rewritten at startup
(`applyFlatpakRenames`, [launchers/README.md](launchers/README.md)). A
catalog entry is not launchable by itself — `add-launcher` copies a full object into
`customLaunchers`. `list-launcher-catalog` runs a best-effort install detection per entry
(`flatpak info`, otherwise `which`; 5 s) and reports `installed: true|false|null`, or
`'native'|'flatpak'|'both'|false` for dual entries. Icons are local (`assets/icons/<id>.(png|svg)`,
relative paths) — a kiosk must work offline; a missing file falls back to an inline SVG.

`lib/launcher-list/launcher-list.js` owns the launcher-list config handling: `customLaunchers`, `launcherOrder`, accent overrides, the v2
migration and `detectLauncherInstall`.

**`checkLauncherPayload`** (in `lib/launcher-list/launcher-safety.js`, re-exported by the `launcher-list.js` facade) is the security gate of `add-launcher` (the renderer must not be able to
register an arbitrary command): `flatpak run <appid>` (no flatpak option between `run` and the id),
a catalog `nativeCmd` without arguments, or a custom command that is a plain name / absolute path,
**not** a shell, interpreter or wrapper (`bash`, `python3`, `env`, `sudo` …), a tool that runs a command from its arguments
(`find -exec`, `tar --checkpoint-action`, `git -c`, `gdb -ex`, `strace`, `xdg-open` …) or a terminal (`konsole -e`, `xterm -e` …;
added 2026-12-08), a wrapper that execs its arguments (`mangohud`, `gamemoderun`, `gamescope`, `systemd-cat`, `prlimit`, `time` …),
the ELF loader (`ld-linux-*.so.*` runs any binary by path), `flatpak` by path (it skipped the `flatpak run` form check) — 2026-12-09 —,
and that `which` can find; a manual executable path is checked by its symlink target too. The list is a soft gate — a blocklist cannot be complete. `id` matches `[A-Za-z0-9._-]{1,64}`; `icon` must be `assets/icons/*` or a `file://` URL into the
launcher's own icon folder (`~/.local/share/launchers-launcher/icons/`, filled by the main process
from an icon-theme/pixmaps root only, ≤ 2 MB). Extend this function for any new add-launcher
shape; never bypass it. A hand-edited `config.json` is deliberately not filtered.

**Variants:** the installed native/flatpak variant is derived from `cmd`. One variant present →
used (the startup `repairLauncherVariants()` rewrites a stale one); both → flatpak is recommended,
switchable with □ (`set-launcher-variant`). The variant determines the data root and the game launch
(`variantExecSpec`); saves look at both roots.

## Startup, TV and output

| Key | Type | Notes |
|---|---|---|
| `mainController` | object\|null | `{ mac, name, type }`; `null` = any controller. Mirrored to a sidecar; **the filtering itself happens in the trigger script's guard**. |
| `btDeviceNames` | object | `{ "<MAC>": "<name>" }` — user-given names of paired BT controllers / headphones (□ in their Settings view). Applied main-side over every device list (`lib/bluetooth/bt-device-names.js`); an empty name or the device's own name removes the entry. Machine-specific (not portable). |
| `controllerAutostart` | boolean | Default true. `false` makes the trigger script skip launching on a controller connect (guard step 0, before debounce); the icon still starts the launcher. Never touches the systemd units. |
| `alwaysOnTop` | boolean | Default true: the foreground guard retakes focus on blur except during a launch sequence; `false` makes `guard()` a no-op. In-process only, no sidecar (no shell consumer). |
| `startWithSystem` | boolean | **Default false** (opt-in, unlike the two above): XDG autostart entry so the window opens at login. Independent of `controllerAutostart`. No sudo, no systemd/install change. Reconciled at startup (a manually deleted file is restored/removed to match). |
| `tvMode` | object | `{ closeFlatpak, closeNative, preCommands }` run on TV-mode entry by `bin/tv-mode-enter.sh`: `flatpak kill` (only if `flatpak ps` shows it running), `pkill -TERM -x <name>` (**exact** match), `bash -lc '<cmd>'`. **There is deliberately no `pkill -f`** — a pattern like `vscode` once killed a system-wide VS Code. Machine-specific, empty by default. UI (Settings → TV mode → Apps to close on controller start): `closeFlatpak` as checkboxes (running + selected), `closeNative` typed on the on-screen keyboard (an exact process name, cut to 15 characters; patterns and session-critical names refused — `nativeProcessName`), `preCommands` shown and removable only — a shell command is added by hand. See [output-tv.md](output-tv.md#closing-programs-on-entry). |
| `display` | object | See below. |
| `appAutoUpdate` | boolean | Default true: the added launchers/emulators are updated in the background ([install-update.md](install-update.md#background-launcher-updates)). Portable. |
| `appUpdates` | object | `{ lastRunAt, items: [{ id, name, status, from?, to?, reason? }] }` — the last completed background launcher update (the 12 h interval counts from `lastRunAt`). |
| `doNotDisturb` | boolean | Default true: notifications are muted during a launch sequence (`lib/launch/do-not-disturb.js`); `false` also stops a live inhibit. |
| `forceCloseCombo` | boolean | Default true: holding PS + Select for 2 s force closes the app launched from the launcher (not Steam) — [launching.md](launching.md#force-close-combo-ps--select). `false`: the combo does nothing, and the evdev watcher stops while a game is in front (the launcher behind it or hidden). Portable (`config-transfer`). |
| `disconnectOnExit` | boolean | Default true: every user quit of the launcher (○ held, PS + ○, the system menu's Quit) first disconnects the connected BT controllers (`lib/bluetooth/quit-disconnect.js`, bounded by `QUIT_GAMEPAD_TIMEOUT_MS`); `false`: they stay connected — the TV-mode exit too (it always disconnected before 2026-12-10). Not on a relaunch / crash. Settings → Controllers → *Turn off controllers when the launcher closes*. Portable (`config-transfer`). [devices.md](devices.md#controllers-off-when-the-launcher-quits) |
| `gpuFallback` | object\|null | See [infrastructure.md](infrastructure.md#stability-safe-mode-fatal-errors-gpu-fallback). |
| `pendingUpdateRollback`, `pendingChangelog` | object\|null, string | Self-update markers ([install-update.md](install-update.md)). |

### `display`

Two independent profiles plus flags.

- **Startup / TV profile** `{ monitor, sink }` (Settings → TV mode → Startup display and
  sound). Applied at `app.whenReady` → `applyStartupOutputs()` **before the (hidden, already loading) window is shown**
  (capped by `STARTUP_OUTPUTS_MAX_WAIT_MS`, 7 s; [output-tv.md](output-tv.md#the-window-during-the-startup-switch)): if the window
  loses its output *while* opening it never appears (seen on Electron 44 — one monitor turned off and no picture; a startup race, while a
  runtime switch is fine because KWin moves the window). The chosen monitor becomes the only enabled
  output (others disabled unless `keepOtherMonitors`), the chosen sink the default device. **Both
  are guarded**: a monitor that is not connected or a sink that is not in `pactl list sinks`
  (hand-edited config) is a logged no-op, not a crash. `set-startup-monitor` / `set-startup-sink`
  apply immediately; `set-startup-monitor` also calls `maybePowerOnTv()` (fire-and-forget) so picking
  the TV wakes it exactly like at boot. A final monitor switch may rewrite an HDMI/DP `sink` of another monitor to the new monitor's
  own ([output-tv.md](output-tv.md#the-startup-sink-follows-the-startup-monitor)).
- **Behaviour flags** (Monitors and TV (CEC) sub-view, `set-output-behavior`): `keepOtherMonitors`
  (true = do not disable the rest), `cecPowerOn` (default true, only `false` stored → skip CEC
  power-on). `normalizeDisplayConfig` keeps flags only at non-default values and `writeDisplayConfig`
  re-normalises on write.
- **Desktop profile** `desktop: { monitors[], sink, disableOthers, pinned }` — used on TV-mode
  *exit*; see [output-tv.md](output-tv.md). No UI: it is rewritten at every start by
  `captureDesktopSnapshot()` (with the startup monitor as the only active one, only its `sink`).
  `pinned: true` (hand-edited) stops the rewrite.
- **Hand-edited TV flags:** `tvIsStartupMonitor` (force CEC power-on, e.g. AVR passthrough),
  `cecTarget` (1..15, default 0 = TV, 5 = audio system), `standbyOnExit`. All are silent no-ops on
  a machine without CEC.

## Games

| Key | Type | Notes |
|---|---|---|
| `usage` | object | `{ <id>: { count, lastLaunchedAt, totalMs?, lastSessionMs?, name?, path? } }` for launcher apps and game cards. The id is the `spawnGame` `appId`: a static launcher id for `launch-app`; `<source>-game-<id>` for games (`steam-game-<appid>`, `heroic-game-<appName>`, `pcsx2-game-<serial>` …); `name` = the game's shown name from the launch payload (spawnGame's `extra.name`, since 2026-12-06 — Settings → Playtime names an emulator / Lutris / custom game by it); **one shared `retroarch-game` literal for every RetroArch launch** (not per ROM). Its `path` = the ROM of the latest launch (since 2026-12-08): the floor of that ROM's history entry in the "Continue" list ([launchers/retroarch.md](launchers/retroarch.md#recently-played)). Recorded only on a successful spawn / switch (not on a spawn error). Shown as a passive badge — **no automatic re-ordering** (a predictable card position matters on a kiosk): `★ FAVORITE` needs `count ≥ 2` and an unambiguous maximum. Decorated into `get-launchers` / `launchers-changed` (no separate usage IPC). |
| `recentGames` | object | Launch-time recent lists for **Heroic, Ryujinx, Cemu, Dolphin, melonDS**: `{ <launcherId>: [{ key, name, cover, kind, params, lastLaunchedAt }] }`. Sources in `DERIVED_RECENT_LAUNCHER_IDS` (steam, retroarch, pcsx2, rpcs3, ppsspp, duckstation) are **not** stored here: their recent list is derived at read time from the launcher's own data (30 s TTL cache in `usage.js`). Lutris is neither: its list comes from `lutris`'s own `lastplayed` (an async CLI), merged in live by `combinedRecentGames` (the former `recentGames.lutris` mirror is dropped by the `drop-lutris-recent-mirror` migration). Local-decoded covers (Cemu, melonDS) arrive ready; network-cover sources (Ryujinx, Dolphin) are fetched fire-and-forget after the write and the cover is written back. **Every `findRecentlyPlayed()` must return `lastLaunchedAt` as an ISO string** — a raw ms number becomes `NaN` in `Date.parse` inside `mergeRecentGameLists`, so the entry sinks to the end of the merged "Continue" list and is dropped when the list is full (seen on DuckStation; guarded by `Number.isNaN(Date.parse(...))` assertions in the four `*-library` tests). |
| `favoriteGames` | array | Pinned games `[{ key, name, cover, kind, params }]`, max 24, in the shown order — a new pin goes to the front, the user reorders them on the sidebar's Favorites strip (held □, [renderer/sidebar.md](renderer/sidebar.md#favorites-order); `lib/recent/favorite-games.js`). Same `key` scheme as `recentGames`. RetroArch ROM favorites are pinned with `cover: null` and their cover is resolved live from disk on every read (`withResolvedAllCovers`), never written back — a cheap `existsSync` list that self-heals. A settings import merges into it (`mergeFavoriteGames`, [infrastructure.md](infrastructure.md#config-store)). |
| `gameCollections` | array | The user's game collections `[{ id: "collection-<base36>", name, icon, games: [favorite-shaped entry] }]` — max 12 collections × 50 games, each list newest first, the icon one of the sidebar sections' `SECTION_ICONS`. Covers like `favoriteGames` (resolved on every read, never written back). Portable (`config-transfer`; an import merges — `mergeCollections`), only counted in a bug report. See [games-panel.md](games-panel.md#game-collections). |
| `hiddenGames` | array | Hidden games' favorite-keys (≤ 5000, deduplicated). Hide from the details view; reveal with the filter popup ("Show hidden games", per run). Filtering is renderer-side (MIND, single source, RetroArch drill-down) and does not affect ★ FAVORITE. **A memoised view keys on the Set identity — always create a new Set when changing it.** |
| `gamesHiddenSources` | array | Sources excluded from the aggregated ALL view **only**; the source's own chip and the card quick-menu still reach it. |
| `gamesViewMode` | object | `{ <source|all>: grid|list }`, only deviations stored; default `all` → list, others → grid. The RetroArch root system summary is not switchable; `retro` controls the full ROM list inside a system. |
| `gamesSortMode` | object | `{ <source|all>: name|recent|playtime|added }`, R3 cycles it. Data comes from `usage` (games launched **through the launcher only**); sortable games first, the rest and the RetroArch ROM set by name. Favorites, the game collections and RetroArch are not sortable. |
| `gamesFirstSeen`, `gamesFirstSeenBase` | object, number | "First seen" bookkeeping for the NEW badge and "recently added" sort (`lib/recent/games-first-seen.js`, ≤ 5000 keys — more only while the Games panel's own list is longer). |
| `gameLaunchOptions` | object | `{ <game-key>: "NAME=value --arg" }`; see [launching.md](launching.md#per-game-launch-options). |
| `frameGenGames`, `frameGenPerformance` | object, boolean | Per-game frame generation multiplier `{ <game-key>: 2\|3\|4 }` (same key as `gameLaunchOptions`; off = no entry) and the global lsfg-vk light mode; see [frame-gen.md](frame-gen.md). |
| `frameGenFpsCap` | object | `{ <game-key>: false }` — a PC (Heroic) game's base-FPS cap switched off (on by default, only "off" is stored; not portable, like `frameGenGames`); see [frame-gen.md](frame-gen.md#pc-games-heroic). |
| `frameGenFlowScale` | object | `{ <game-key>: 0.75\|0.5\|0.25 }` — the lsfg-vk flow scale of a game (100% = default, not stored; not portable, like `frameGenGames`); see [frame-gen.md](frame-gen.md#what-it-does). |
| `mangohud`, `mangohudGames` | object, object | The MangoHud overlay's global settings `{ enabled, preset, position, size, background, elements }` (each field validated on its own, an invalid one gets its default) and the per-game override `{ <game-key>: true\|false }` (same key as `gameLaunchOptions`; no entry = the global default); both portable; see [mangohud.md](mangohud.md). |
| `protonDefaults`, `protonGames` | object, object | The Proton switches of Heroic games: the global defaults `{ <switch id>: boolean }` (all off unless set; a field-level merge over the `get-pref`/`set-pref` channel) and the per-game override `{ "heroic-game-<appName>": { <switch id>: boolean } }` (no field = the default); both portable; see [proton.md](proton.md). |
| `protonGameValues` | object | The Proton value rows of a game (`{ <game key>: { waylandMonitor?: <connector>, fsr4Version?: <version> } }`; no field = automatic; per game only). Not portable — a connector and the FSR4 version that suits the GPU are machine-specific; see [proton.md](proton.md#value-rows). |
| `playtimeReminder`, `playtimeToday` | number, object | Reminder threshold in hours (0 = off) and today's total `{ date, ms }`; it notifies on return, never blocks. |
| `launcherStayOpen` | object | `{ <launcher id>: boolean }` for the launchers games are played through that may outlive the game (`OUTLIVES_GAME_IDS`, today `recomplauncher`); `false` / missing (default) = the launcher is closed 10 s after its game, `true` = it stays. `boolFlagsPref` (unknown ids / non-booleans dropped). Toggled in the launcher menu. Portable. [launching.md](launching.md#closing-the-launcher-after-the-game) |
| `retroOneVariant` | boolean | Default true. The region / revision / beta variants of a RetroArch title show as ONE Games-panel entry (USA first; the rest in the details view's "Versions" row); `false` = every variant on its own. The copies of the same ROM are merged either way. Part of the summary-count cache key (`findSystemCounts(root, { grouped })`). Toggled in the RetroArch card menu. [launchers/retroarch.md](launchers/retroarch.md#duplicates-and-variants) |
| `coverDownload` | boolean | Default true. `false` makes the network-cover `ensure*` wrappers return immediately — no attempt at all (not a "download failed" log line). Does not affect Cemu/RPCS3/PPSSPP/melonDS (decoded locally). Already downloaded covers are untouched because `ensure*` only ever fetches missing ones. |
| `melondsRomDirs` | array | Manual melonDS ROM folders (+ flatpak override); set in the melonDS launcher menu → ROM folders…. |
| `flatpakGrants` | array | `[{ appId, path, at }]` filesystem grants made by the launcher; revocable. |
| `romRoot` | string | The common game folder (ES-DE / EmuDeck layout, `<romRoot>/<system>/`); the emulators read its system folders besides their own lists. Set in the setup wizard or Settings → Games → Emulator setup; not portable (a machine path). See [emu-setup.md](emu-setup.md#the-game-folder). |
| `biosDir` | string | The chosen BIOS folder; `''` = `<romRoot>/bios` (or the EmuDeck / RetroDECK sibling `<…>/bios`). Not portable. See [emu-setup.md](emu-setup.md#bios-and-keys). |
| `emuSeeds` | object | `{ <emulator id>: { at, file } }` — the starting configs the launcher wrote (only into a config that did not exist); the checklist's "set up by the launcher". See [emu-setup.md](emu-setup.md#starting-configs). |
| `saveBackup` | object | `{ dir, auto }`; `dir` an existing absolute folder (default `~/launchers-launcher-saves`), `auto` = `off` (default) / `afterGame` / `daily`. |
| `seenTips` | array | First-use tips already shown. |
