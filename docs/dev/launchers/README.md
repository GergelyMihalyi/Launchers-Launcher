# Launchers and emulators — shared rules

One file per launcher/emulator in this folder; this page holds what they have in common.

| File | Kind |
|---|---|
| [steam.md](steam.md), [heroic.md](heroic.md), [lutris.md](lutris.md) | store clients (merged in the root list) |
| [retroarch.md](retroarch.md) | playlist-based, per-system drill-down |
| [ryujinx.md](ryujinx.md), [cemu.md](cemu.md), [rpcs3.md](rpcs3.md) | Switch / Wii U / PS3 |
| [pcsx2.md](pcsx2.md), [duckstation.md](duckstation.md), [ppsspp.md](ppsspp.md) | PS2 / PS1 / PSP |
| [dolphin.md](dolphin.md), [melonds.md](melonds.md) | GameCube+Wii / Nintendo DS |
| [recomplauncher.md](recomplauncher.md) | not an emulator: RecompLauncher's native PC recomps (a registry source, id launch) |

## Contents

- [Module layout](#module-layout)
- [Adding an emulator](#adding-an-emulator)
- [Custom ROM folders](#custom-rom-folders)
- [The installed-apps list of the Add-launcher wizard](#the-installed-apps-list-of-the-add-launcher-wizard)
- [In-app install](#in-app-install)
- [Native vs flatpak variant](#native-vs-flatpak-variant)
- [Install state of the added launchers](#install-state-of-the-added-launchers)
- [ROM storage](#rom-storage-local-nfs-samba)
- [Flatpak access to ROM folders](#flatpak-access-to-rom-folders)
- [Shared helpers](#shared-helpers-liblaunchersshared)
- [Multi-disc games](#multi-disc-games)
- [Save backup](#save-backup)
- [Cross-cutting lessons](#cross-cutting-lessons)

## Module layout

`lib/launchers/<id>-library.js` holds one scanner per launcher (tests in `test/launchers/`).
The **data** part of an emulator source lives in the repo-root **`shared/launcher-registry.js`**
(`EMULATOR_REGISTRY`, shared by main and renderer — an ES module: main `require()`s it, the renderer imports it). Per row: `id`, `name`, `chip`,
`idField`, `subheadKey`, `launchParams`, optional `networkCover`, `derivedRecent`, `nativeRecent`. From it derive: the
renderer's `EMULATOR_SOURCES` and `SOURCE_FILTER_LABELS`, the card quick-menu tables, main's
`GAMES_SOURCE_IDS` (`lib/prefs.js`), `DERIVED_RECENT_LAUNCHER_IDS` / `READ_TIME_RECENT_IDS` (`lib/recent/derived-recent-cache.js`) and the
data part of `NETWORK_COVER_SOURCES`. The function-heavy main-side wiring is **one file per emulator in
`lib/launchers/emulator-sources/`** (the "descriptor"): `ryujinx-source.js`, `pcsx2-source.js`, `cemu-source.js`,
`rpcs3-source.js`, `ppsspp-source.js`, `dolphin-source.js`, `melonds-source.js`, `duckstation-source.js`,
`recomplauncher-source.js` — each exports `createSource(lib, kit)` → `EmulatorSourceSpec`, found by the registry id. A spec holds only what is
specific to the emulator: `platform`, `scan` (the worker scan's roots) or `loader` (`kit.cachedLoader`), `launch`, `ensureCovers`,
`resolveCover`, `nativePlay`, `recent`, `metadata`, `screenshots`, `onStartup`. The composer, **`emulator-sources.js`**, derives the
rest from the registry row so no spec repeats it: `loader` + `romDirArgs` from `scan` (the worker scan and the ROM visibility check
get the same roots), `cover { hasParams, ensure, resolve, configKey }` from `networkCover.keyField` + `derivedRecent` (`configKey` =
launch-time-recorded list → the main process fills the cover at once), `recent { fetch, background }` (+ the missing covers'
download for a `networkCover` source), `invalidateModuleCache` (a `derivedRecent` source's loader), the `label` of `nativePlay`,
`label`, `library`. The `kit` a spec gets: `scan()`, `scanRecent()` (the scanned rows' own `lastPlayedAt` → the recent list,
launched with the registry's `launchParams` — `scanRecentFor(id, rows)`), `rootDirs()`, `cachedLoader(configRoot)`,
`fromPlaytimeMap(map, id)`, `config`, `MAX_RECENT`, `activeRpcs3ConfigRoot`. `main.js` has no per-emulator branch and never requires the library modules one
by one — new behaviour = a new spec field (or a registry flag the composer reads). `lib/games/game-data-services.js` (for `main.js`) calls `createEmulatorSources({ config, workerScans, activeRpcs3ConfigRoot, coverFetcher })` once (the
last two are lazy getters — the descriptor ↔ recent-covers cycle), and `games-ipc`, `usage` and `recent-covers` build from the result.

The flatpak app-id is the library's `<ID>_FLATPAK_ID` constant (= the catalog `flathubId`); import it
elsewhere (`save-sources`, `launch-ipc`, …) instead of writing it out (`test/contracts/flatpak-ids.test.js`);
a fork switch (e.g. a Ryujinx fork) = the constant + the catalog.

Every `findRecentlyPlayed()` returns `lastLaunchedAt` as an **ISO string** (`buildRecentEntries` /
`msToLaunchedAt`) — see [config-keys.md](../config-keys.md#games).

## Adding an emulator

**Start with the generator:** `npm run new-emulator -- <id> --name "<Name>" --flatpak <app.id> --ext .a,.b
[--dry-run]` (`tools/new-emulator/new-emulator.js`; the new files' templates: `emulator-templates.js` beside it). It creates the library + test skeleton and the descriptor file
`lib/launchers/emulator-sources/<id>-source.js` (`platform`, `scan`, `launch` with `<id>GameArgs`), inserts the registry row,
the warm-up id and the i18n keys, and prints what is left. Its anchors are guarded by `test/tools/new-emulator.test.js` against today's target
files — **if you restructure a target file and that test fails, fix the generator's anchor too.**

The manual list (`test/contracts/launcher-tables.test.js` catches most omissions):

1. The library module + test: scan, covers, recent. A new cover cache folder (`coverCacheDir('<id>')`) = one `CACHE_ORIGINS` row in
   `lib/games/art-origin.js` (downloaded from which service, or read out of the game) — the details view names it
   ([games-panel.md](../games-panel.md#where-a-picture-comes-from)).
2. One registry row.
3. One descriptor file, `lib/launchers/emulator-sources/<id>-source.js`. **A scanner that walks a ROM folder declares
   `scan: { root, roots?, dirs? }`** + one line in `lib/scan/scan-sources.js`; the main process computes the roots and passes
   them as arguments (the worker's `xdg.js` does not know the selected variant; on NFS it would freeze the main process).
   The scan's arguments are `[root(), ...roots(), dirs()]` (`dirs` default: the game folder's system folders); the library
   exports `readGameDirs(configRoot, extraDirs)` and the composer's `romDirArgs()` is `[root(), dirs()]` — the SAME roots (the ROM
   visibility check, `lib/launchers/rom-access.js`; only a library with `readGameDirs` gets it — RPCS3 is scanned but walks no ROM
   folder). `loader: kit.cachedLoader(configRoot)` (the module's own `findInstalledGamesCached`) only for a source that reads nothing
   but its own local files (RecompLauncher); anything that opens a file under the game folder is a worker scan (RPCS3: `PARAM.SFO`).
   `GAME_WARMUP_ORDER` gets the id. The game folder: the id into the `emulators` of its system(s) in
   `lib/emu-setup/emu-systems.js` + `EMU_SETUP_LAUNCHER_IDS` (renderer). `npm run new-emulator` writes all of this
   except the game-folder rows, and its test builds the descriptor from the generated tree.
4. **No new IPC channel** — list / cover / launch go through the shared `{ source }` channels.
5. Launch: for a path-based emulator the descriptor's `launch` field + the library's `<x>GameArgs`
   (flatpak-shaped `run <appid> …`; the native variant is handled by `variantExecSpec`; i18n
   `err.<x>MissingPath`); `launch-ipc.js` is not touched. A source launched by an ID the program resolves
   itself (RPCS3 title ID, RecompLauncher recomp id) = registry `idLaunch: true` + the descriptor's id form
   `launch: { idParam, maxLen, valid?, spec(addedLauncher, id), missingReason, errorKey }` — still no handler;
   such a source gets no per-game launch options, and the env-only features (frame generation, MangoHud) only with registry
   `freshEnv` (the program passes its env on to the game). A `freshEnv` source's `launch.envBlocked?(id)` returns a reason code
   ('' = none) to launch a game WITHOUT that env (RecompLauncher: 'setup' — `envBlockedFor` gives it to `get-frame-gen` too).
6. Recent: derived → `derivedRecent: true` + the descriptor's `recent` (+ `invalidateModuleCache`, the list is built on the
   cached scan rows); launch-time-recorded → nothing (a registry row that is not `derivedRecent` is recorded from
   `launchParams`); launch-time-recorded **and** the emulator's own bookkeeping (some games it cannot name — e.g. Ryujinx's
   `p:` rows) → `nativeRecent: true` + the descriptor's `recent`, merged at read time. The emulator's own playtime for the
   details view → the descriptor's `nativePlay(params)` → `{ playtimeMs, lastPlayedAt (ms|null), label }`. Save locations →
   `lib/saves/save-sources.js` `SAVE_SOURCE_DEFS`. Frame generation: a `VULKAN_TARGETS` row in `lib/frame-gen/emulator-vulkan.js`
   (its renderer key, or `{ unsupported: true }`).
7. i18n `games.<x>Subhead` (hu + en), a `data/launcher-catalog.json` entry (with `"category": "emulator"` — every catalog entry has a
   `category`: `launcher` / `emulator` / `media`, `test/contracts/data.test.js`), `assets/icons/<x>.png`.
8. **Native ↔ flatpak variant** (mandatory): the catalog's `nativeCmd` (string or candidate list), or
   `"flatpakOnly": "<reason>"`; the library root through `appConfigRoot` / `appDataRoot` / `appCacheRoot`;
   the save locations with `bothRoots`.
9. A ROM-folder emulator also needs `romDirArgs` in the descriptor (`launcher-tables` test).
10. The descriptor's `platform` (the Games panel's platform filter): an id of `shared/facet-vocabulary.js` `GAME_PLATFORMS`, or
    `(row) => id` when one emulator runs several (Dolphin: GameCube / Wii); `null` = none (`launcher-tables` test;
    [../games-panel.md](../games-panel.md#filters-platform-genre-players-not-played-yet)).
11. Optional: the details' metadata — the descriptor's `metadata` field: `{ gametdb: { db, query, rowKey, rowTdbId, paramKey } }`
    (a GameTDB platform), `{ nlib: { titleId, rowTitleId } }`, `{ recomp: … }`, `{ rdb: { system, serial, rowSerial } }` (RetroArch's
    database by disc serial) or `{ psGameDb: { file, serial, rowSerial } }` (DuckStation's gamedb)
    ([../games-panel.md](../games-panel.md#details-view));
    `lib/games/metadata/game-metadata.js` needs no change.
12. Optional: the emulator's OWN screenshots — the descriptor's `screenshots(params, name)` → the folders (+ a file-name test) it saves
    them in, from a `<x>ShotDirs` of `lib/games/metadata/emulator-screenshots.js`. Read the naming from the emulator's source (the game
    must be in the folder or file name — Cemu's `Screenshot_<date>.png` is not); never a downloaded picture
    ([../games-panel.md](../games-panel.md#details-view)).

Catalog notes: the `category` field is the default section of the sidebar layout ([../renderer/sidebar.md](../renderer/sidebar.md)); the
media entries (Kodi, VLC, Spotify, Jellyfin Desktop, Plex HTPC — Plex is `flatpakOnly`) and Moonlight (`launcher`: game streaming) exist for it. **Flathub renames:** Jellyfin's `com.github.iwalton3.jellyfin-media-player` is end-of-life, renamed to `org.jellyfin.JellyfinDesktop` (2026-12-02) — `flatpak install <old id>` *succeeds* but silently installs the new id (EOL rebase), so a launcher with the old id failed with "not installed". The catalog entry keeps the old id in `renamedFrom`, and the startup self-repair (`repairLauncherVariants` → `applyFlatpakRenames`) rewrites any added launcher still carrying it. On a rename: new id in `args`/`flathubId`, the old one into `renamedFrom` (`flatpak remote-info --user flathub <id>` shows `End-of-life-rebase`). The Ryujinx entry uses the Ryubing fork `io.github.ryubing.Ryujinx` (the original `org.ryujinx.Ryujinx` is gone from Flathub); catalog icons are the
`dl.flathub.org` appstream icons stored under `assets/icons/`; **ES-DE is not in the catalog** — it is not on Flathub (distributed from its own repo), so no stable flatpak
id and icon; it can be added by hand with the launcher-add wizard. Prism Launcher and Bottles are in as flatpak launcher cards only. **`flathubPending`** (a reason string) marks an entry whose
flatpak id is known but not on Flathub yet (RecompLauncher, 2026-12): the Launchers subview then opens the manual-path flow for a
not-installed row instead of the Flathub installer — delete the field when the app lands on Flathub.

Before changing a library module's flags or formats, read its file here; do not launch an emulator CLI
with an unknown flag to "see what happens" (Ryujinx starts its GUI).

## Custom ROM folders

For a program that is not in the registry (e.g. a downloaded AppImage emulator) the user assigns a folder,
extensions and a `{rom}` argument template to a launcher in its □ menu → "Assign games (ROM folder)…"
(`renderer/settings/launchers/settings-launcher-roms.js`: folders → system template / custom extensions → arguments),
stored in `customGameSources`. `lib/launchers/custom-roms-library.js`: `normalizeCustomGameSource`
(absolute, deduplicated folders ≤ 10; lowercase `.ext` ≤ 30; a template without `{rom}` gets `{rom}`; one
per launcher), an **async** walk (depth 4, ≤ 20 000 files, hidden folders skipped; name =
`cleanFilenameLabel`, id = `pathHashId(path, launcherId)`), `buildCustomGameArgs(template, rom)` (`{rom}` is
**one argv element**, replaced even when embedded), `isRomInSource` (the launch gate: the path must be under a
source folder with a matching extension — pure, no `stat`; the launch then asks `romFileStatus(path, { regularFile: true })`
out of process, so a ROM on a sleeping NAS cannot freeze main and a folder named like a ROM is "missing"), `customGameMeta` (recent under the launcher's card,
`kind: 'custom'`). In the panel it is the `custom` source (chip MISC, badge = the launcher's name; the last,
`custom: true` row of the renderer's `EMULATOR_SOURCES`); the card menu gets "Open games"
(`customGameLauncherIds`). IPC: `get-custom-game-sources`, `set-custom-game-source` (needs the launcher to
exist), `list-custom-games`; launched over `launch-game { kind: 'custom', launcherId, path }`. No covers (the manual override works). `remove-launcher`
also deletes the source. **Quick support = this; full support (covers, playtime) = its own library module.**

## The installed-apps list of the Add-launcher wizard

`list-installed-apps` feeds the "＋ Add launcher" wizard with the programs on the machine, with icons:

- `lib/apps/desktop-entries.js` — discovery of **native** XDG `.desktop` applications (`Exec=` split per the Desktop Entry
  Specification, the `%f/%u/…` field codes dropped; `NoDisplay`/`Hidden`/`Terminal`/non-Application entries and `flatpak run`
  commands are skipped — flatpak apps come from `flatpak list`).
- `lib/apps/app-icons.js` — icon resolution (a `.desktop` `Icon=` name or flatpak appid → the best PNG/SVG in the theme roots:
  hicolor + common themes + `pixmaps`; the index is cached for 5 minutes) and **importing** the chosen icon into the launcher's
  own folder `~/.local/share/launchers-launcher/icons/<id>.<ext>`, so a package update cannot break the card.
- `lib/apps/installed-apps.js` — the **pure** merge of the two lists (flatpak + native, by name) into wizard rows; only native
  rows that `checkLauncherPayload` would accept make the list, `known` marks a program that is already added or in the catalog.

A launcher's `icon` can therefore be a `file://` URL into that folder. The main process copies `add-launcher`'s `iconFile` **only
from an icon-theme/pixmaps root**, and deletes the copy when the launcher is removed. The renderer's `<img src>` handles the URL
as it is — **do not wrap it in `fileUrl()`**.

## In-app install

`lib/launcher-list/flatpak-installer.js` (`createFlatpakInstaller({ flatpak, log })`) is the ONE way the launcher installs from Flathub:
`flatpak remote-add --user --if-not-exists flathub …` first (on Fedora flathub is often only a system remote, and a `--user`
install would fail without it), then **one `flatpak install --user -y flathub <id>` per app, in order** (`LC_ALL=C`; the error line =
`flatpakErrorLine`). One install at a time (`isBusy()`, checked synchronously). The batch's bookkeeping — installed / failed, the
result, failing the not-yet-run apps (remote failed, a batch-stopping error, an exception) and the rising overall % — is the pure
`lib/launcher-list/flatpak-install-batch.js`.

- **`-y`, not `--noninteractive`** (read in flatpak 1.18.4's source, 2026-12-06): `--noninteractive` uses flatpak's *quiet* transaction,
  which prints one `Installing <ref>` line per operation and **no percentage at all** — the progress bar sat at 0 until the end. With
  `-y` and a piped stdout the CLI transaction prints a plain progress line several times a second (`Installing 2/3… ████  45%  1.2 MB/s`);
  its prompts are skipped by `-y`, and with no tty they answer "no" instead of waiting, so nothing can block on input.
- **Progress:** `installLinePct(line)` per output line — whole lines only (`runFlatpak` keeps each stream's unfinished tail,
  `\r` ends a line too: a line split across two chunks lost its op counter, its raw % read as the whole app's); with an op counter (the app + its runtime + extensions) the app's % is
  `((n-1)·100 + pct) / m`, without it the line's own %; the batch's overall % = `(i·100 + app%) / apps`, only rising.
- **Limits** (`lib/timings.js`): stopped only when flatpak prints nothing for `FLATPAK_APP_INSTALL_IDLE_MS` (5 min, `runFlatpak`'s
  `idleMs` → `stalled`), at the latest after `FLATPAK_APP_INSTALL_MAX_MS` (2 h) — a slow but progressing download is never cut off.
- **Why it failed** (`lib/launcher-list/flatpak-install-errors.js` `classifyInstallError`, one `INSTALL_ERROR_RULES` row per reason,
  matched against flatpak's error line): `err.installNetwork` (resolve / connect / timeout / summary / 5xx / TLS — **retried once**,
  `FLATPAK_INSTALL_RETRY_DELAY_MS` later), `err.installNoSpace`, `err.installNotFound` (`Nothing matches …`), our own `err.installStalled`
  / `err.installTimeout`, anything else `err.installFailed { error }` (flatpak's line as it is). A network / disk-space failure **stops
  the batch** (the remaining apps get the same reason without a try); any other failure moves on to the next app. A failing
  `remote-add` fails every app with its reason.
- **Why one app per run:** flatpak's install transaction stops at its first failing operation (the earlier ones stay installed), and an
  unknown ref (`Nothing matches`) fails the whole command before anything is installed — one transaction for the whole batch let one bad
  emulator take the others with it, and its single error line did not say which one.
- **Result:** `{ ok, installed: [appId], failed: [{ appId, errorKey, params?, error }], errorKey?, params?, error? }` (the top-level reason
  = the first failure's).
- **Per app** (`install(appIds, onProgress, onApp)`): `onApp(appId, { pct })` with the app's own rising %, then `{ ok }` once —
  `flatpak-install-ipc.js` turns it into the app's top-bar download chip ([infrastructure.md](../infrastructure.md#download-activity)).

Two callers (`lib/ipc/flatpak-install-ipc.js`), both pushing `flatpak-install-progress` / `flatpak-install-done` (a failure with
`errorKey` + `params`; `error` = the English text for the log):

- `install-flatpak { id }` — `#launcherInstallOverlay` (`renderer/launcher-install.js`), opened from a not-installed catalog row of
  Settings → Launchers AND from a missing launcher's launcher menu (*Install from Flathub…*, [below](#install-state-of-the-added-launchers);
  `openLauncherInstall(entry, ownerStates, ownerKeys)` — the home screen passes `buttonStates` + `HOME_EDGE_KEYS`, synced on close).
  Success → the launcher is **added**; an **already added** one is not added twice: `afterFlatpakInstall` (`lib/ipc/ipc-groups.js`) runs
  the variant self-repair (a native variant whose program is gone → the installed flatpak) and then a forced install recheck. While the
  overlay is open, `renderer/ipc/home-pushes.js` skips the generic `launchers-changed` toast (the overlay toasts the result). Pushes
  carry `id`. A failure shows the reason in words (flatpak's own line under it) with **Try again** / **Close** rows.
- `install-flatpaks { ids }` — the setup wizard's "Done" step (`renderer/setup-wizard/wizard-done.js`): the chosen, not installed
  catalog launchers with a `flathubId`; it **does not add** them (`finish-setup` does). Pushes carry `ids`, the done one also `installed`
  / `failed` (catalog ids) — each renderer side ignores the other's. See [emu-setup.md](../emu-setup.md#batch-install-in-the-wizard).

## Native vs flatpak variant

Code: `lib/launcher-list/launcher-variants.js` (variant detection / switch / repair plan, the `launcherPaths` manual path, Flathub
renames, install detection); the manual executable check (`checkLauncherExecutable`, `findLauncherExecutables`) is with the other
safety gates in `launcher-safety.js`; the AppImage folders in `appimage-scan.js`.

Every catalog launcher has a native and a flatpak variant (or `flatpakOnly`). The motivation: the machine
had only the flatpak Steam, while the catalog entry was native-only, so the card ran `steam` → `ENOENT`,
the add-launcher flow saw "not installed", and the wizard offered to flatpak-install an app that was already
there. Rules ([config-keys.md](../config-keys.md#launchers) has the surface):

- The catalog entry's `cmd` is the flatpak form; `nativeCmd` (string or candidates, first on `PATH`) and
  `nativeArgs` describe the native one. `launcherVariantOf(launcher, entry)` reads the added variant from
  `cmd` (a hand-edited launcher → `null`). One variant installed → used (startup `repairLauncherVariants()`
  rewrites a stale one); both → flatpak recommended, switchable with □ in Settings → Launchers or the wizard.
- **The variant decides the data root and the launch**: libraries use `appConfigRoot`/`appDataRoot`/
  `appCacheRoot` (the `main.js` `loadLaunchers()` fills them via `setAppVariants`; a switch reloads the lists); launching uses
  `variantExecSpec`; saves look in both roots.
- If automatic search misses a program (AppImage / tarball outside `PATH`) the user can point at it:
  `launcherPaths` (see config keys). **A browser-downloaded AppImage has no executable bit** (and the kiosk has no terminal):
  `findLauncherExecutables` also offers a `*.AppImage` that is not executable yet if it is a regular file of the user with the
  AppImage header (ELF + `AI\x01|\x02` at offset 8 — `isPendingAppImage`), and `makeAppImageExecutable` gives it `u+x` only once it is
  PICKED (`set-launcher-path`, and the add-launcher wizard's custom command). Listing never changes a file. **The walk is sync `fs`
  in main, so `find-launcher-executables` first lists the folder out of process** (`lib/dir-list-probe.js`, 2026-12-09): a folder
  on the sleeping NAS whose picker listing timed out could still be chosen, and its walk froze main. A Steam adding detail: `defaultSteamRoot()` falls back from
  `~/.steam/steam` to the flatpak data root.
- **An AppImage in the usual folders is found without a manual path** (`appimage-scan.js`, 2026-12-06): `~/Applications`
  (AppImageLauncher, EmuDeck), `~/AppImages` (Gear Lever) and `~/.local/bin`, top level only, **executable files only** (a downloaded
  one without `u+x` still needs the manual path, which makes it executable — detection never changes a file). It is the **LAST**
  `nativeCmdsOf` candidate (manual path → `PATH` names → AppImage), only for an entry with a `nativeCmd` (a `flatpakOnly` one stays
  single-variant), so adding, the payload gate and the data root handle it unchanged. **Name match by words:** the file name
  (without `.AppImage`, split at non-alphanumerics) must start with the words of the entry's id, name or a native command name, and
  every further word must be a version / build number, a commit hash or a platform / build tag (`TAG_PATTERNS`) —
  `Steam-ROM-Manager-2.5.29.AppImage` (EmuDeck puts it into `~/Applications`) is NOT Steam. Several versions: the highest number.
  The scan is cached (`nativeCmdsOf` is synchronous and frequent); `list-launcher-catalog` and the startup `repairLauncherVariants()`
  call `rescanAppImages()` first. Both detect in ONE round (`detectLauncherInstalls`, `launcher-variants.js`, 2026-12-09): one
  `flatpak list --app` answers every flatpak entry (the catalog has ~20 — a `flatpak info` each cost ~15 ms CPU), a native candidate is a
  PATH lookup (`resolveOnPath`, no `which` spawn); a list that is not known falls back to `flatpak info` per app. `launcherVariantOf` also takes an absolute path NAMED like the entry's AppImage as native
  (`isAppImageOf`), so a launcher whose AppImage was deleted is still repaired to the installed flatpak — **and to a newer AppImage
  that replaced it** (`Cemu-2.4` deleted, `Cemu-2.6` placed: `planVariantRepairs` → native → native, `{ cmd }`, applied with
  `writeSpec`; a manual path stays the user's choice; 2026-12-09 — before, the card kept the deleted path, and a found newer
  AppImage even blocked the flatpak fallback, as the detection said `both`). The catalog row's
  `foundAppImage` (≠ `manualPath`) tells the UI where it is. A portable AppImage's own data folder (`*.AppImage.home`, Ryujinx
  `portable/`) is not followed — the libraries read the usual native data root.

## Install state of the added launchers

`lib/launcher-list/launcher-install-state.js` (2026-12-08; user decisions: the tile's sub line + a faded icon, the fix rows first with
*Launch* kept under them, a recheck on every return to the launcher at most once a minute). Before it, a launcher whose program was
removed outside the launcher (`flatpak uninstall`, a native package removed, an AppImage deleted) only showed up at launch, as a toast
(`err.flatpakNotInstalled` / `err.cmdNotFound`).

- **What is checked:** the launcher's OWN `cmd`/`args` (`installProbeOf`) — what a launch spawns, so a catalog, a custom, a native, an
  AppImage and a manually set launcher all go the same way: for `flatpak run <id>` the app id is looked up in ONE `flatpak list --app`
  per check round (`createProbeRound`, `installedFlatpakAppIds` in `lib/flatpak/flatpak-cli.js` — the same command as the `flatpak-list` drift
  probe), otherwise a PATH lookup of the command / absolute path (`resolveOnPath`, `lib/command-path.js` — no `which` spawn since
  2026-12-09). Measured 2026-12-08: the 15 launchers of the machine in ~18 ms; the earlier `flatpak info <id>` per app cost ~15 ms CPU
  apiece (~170 ms per return from a game).
- **Three states:** `true` / `false` (not in the list / not on PATH) / `null` (`flatpak` itself is missing — `ENOENT` —, a timeout,
  another error, or a `flatpak list` output the parser cannot read). **Only a sure `false` marks a launcher:** a failed or drifted
  `flatpak list` answers `null` for every flatpak.
- **Cached per probe target** (`flatpak:<id>` / `cmd:<cmd>`): a variant switch or a new manual path is a new target, checked when the
  next payload is built (`decorate` starts the check of an unchecked target) — the launcher-list handlers need not remember it.
- **Carried by the launcher payload:** `launchersWithUsage()` (`lib/launcher-list/launcher-live-state.js`) → `decorate(list)` adds `missing: true`; a check that changes
  the set of missing launchers pushes `running-changed` (the tiles redraw, no toast). No own IPC channel.
- **When:** every target once (at the first payload); all of them in `launcherWatchers.onShown` (`lib/launch/launcher-watchers.js`: the window is shown again — also at
  startup) at most once per `LAUNCHER_INSTALL_RECHECK_MS` (60 s); one target after a failed launch (`onTargetFailed` of the launch
  controller: a spawn error or a quick exit — [launching.md](../launching.md#failed-launches)); all of them, forced, after an added
  launcher's flatpak is installed again ([In-app install](#in-app-install)).
- **UI:** the tile's sub line *Not installed* (`.sb-card.missing`: the `--warn` colour, a faded grey icon); ✕ on such a tile opens the
  launcher menu in the media / user sections too (where ✕ otherwise launches) — its `actions` page starts with the fix rows
  ([renderer/home.md](../renderer/home.md#launcher-menu)); Settings → Launchers shows *NOT INSTALLED* instead of *ADDED*.
- **Known limits:** a custom launcher outside the catalog has no fix row (installing it would need an app id from the renderer); the
  Games panel still lists a missing launcher's games (their launch gives the usual toast); a program removed while the window stays
  visible shows at the next return to the launcher or failed launch.

## ROM storage (local, NFS, Samba)

The launcher does not know where a folder comes from: ROM folders are read from each emulator's own settings
(`readGameDirs`) and walked with ordinary file calls; headers (ISO9660, NDS, zip, PARAM.SFO) are read with
small **positioned** reads, so any filesystem works. Extension matching is case-insensitive.

- Local disks (ext4, btrfs, NTFS, exFAT, FAT32) work and are faster than NFS. FAT32 cannot hold files > 4 GB
  (Wii / PS2 DVD9 / PS3 / Switch images often are bigger) — a filesystem limit; FAT/exFAT need the `utf8`
  mount option or accented names may break ("missing file" at launch).
- Samba: an fstab `cifs` mount behaves like NFS (the scan timeout and the killable scan child process protect
  against an unreachable server). A file-manager-mounted share (`/run/user/<uid>/gvfs/smb-share:…`) exists only after
  someone mounted it post-login (the list is silently empty before), is slower, and flatpak emulators need
  `--filesystem=xdg-run/gvfs` — prefer an fstab mount on a kiosk.
- Two bugs found and fixed in the shared walker (see [infrastructure.md](../infrastructure.md#paths-files-and-downloads)):
  **symlinks were skipped** (a `Dirent` symlink is neither file nor directory — a `~/roms/ps2 →
  /mnt/ntfs/PS2` setup gave an empty list) and **junk files counted as games** (macOS `._<name>` AppleDouble
  with the ROM's own extension, `$RECYCLE.BIN`, `System Volume Information`).
- Where the format has no real identifier (a `.chd`, a GC/Wii `.wad`, a PSP `.pbp` homebrew, custom sources) the id comes
  from the **path** (`pathHashId`): the same ROM at a new path gets a new id (the favorite becomes "missing
  file", launcher-measured playtime is not carried over). Real identifiers (serial, title id, gamecode, Game
  ID) are fine; an unchanged mount path avoids the issue.

## Flatpak access to ROM folders

A flatpak emulator sees only what its `filesystems` permission (plus the user's overrides) opens — a
`/mnt/roms` NFS folder is in the Games panel but the emulator reports "file not found".
`lib/launchers/rom-access.js`:

- **Data:** the descriptor's `romDirArgs()` (the arguments of the library's `readGameDirs`; PCSX2, Dolphin,
  Cemu, Ryujinx, PPSSPP, DuckStation, melonDS + `melondsRomDirs`). **The worker reads the folders**
  (`scan-sources.js` `romDirs` → `readRomDirs`: `readGameDirs` + `realpath` — existence checks on a hung NFS
  would freeze the main process).
- **Permission:** `flatpak info --show-permissions <app-id>` (`readFlatpakFilesystems`), only for the added
  **flatpak-variant** emulator; a failed query = no verdict.
- **Matching** (pure `flatpakSees` / `checkRomDirAccess`): `host` (excluding system folders and
  `$XDG_RUNTIME_DIR` — a file-manager `gvfs` share needs `xdg-run/gvfs`), `host-os`/`host-etc`, `home`,
  `~/…`, `xdg-run/…`, `xdg-config|data|cache/…`, `xdg-download` etc. (via `~/.config/user-dirs.dirs`),
  absolute paths; `:ro`/`:rw`/`:create`; `!` denial; **the most specific entry wins** (later on a tie).
  Always visible: the document portal and the app's own `~/.var/app/<app-id>`. **For a symlinked folder the
  *target* must be visible** (`home` shows `~/roms` but not the `/mnt/ntfs` target), unless an entry names the
  link itself.
- **Surface:** `get-rom-access` → Diagnostics "ROM folder access" and a non-focusable warning on top of the
  Games panel (loaded in the background; "NOT VISIBLE" badge); the TTL cache key is the list of flatpak
  targets. RetroArch, RPCS3 (`games.yml`) and custom sources are excluded.
- **Granting** (Settings → Launchers → "ROM folder permissions"): a two-step confirm per unseen folder runs
  `flatpak override --user --filesystem=<dir> <app-id>` (rw — the emulator may save next to the ROM), recorded
  in `flatpakGrants` and revocable with `--nofilesystem` (the user's own overrides are never touched). Gates:
  `grant-rom-access` runs only for an (app-id, dir) pair that a fresh `romAccess.check({ refresh })` says is
  unseen; `isSafeGrantDir` (absolute, normalised, no `:`/control chars — flatpak's `path[:mode]` syntax —,
  ≥ 2 deep, not a system folder / `$HOME` / `/run`); the app-id passes `flatpakAppId`. melonDS's ROM folders
  outside `$HOME` go through the same `grant` (picking the folder = the confirmation; `syncMelondsGrants` in
  `lib/ipc/game-sources-ipc.js`, [melonds.md](melonds.md)). A running emulator sees a grant only after a restart.

## Shared helpers (`lib/launchers/shared/`)

Do not rewrite these per launcher; each has a single test in `test/launchers/shared/`:

- `game-id.js` — `pathHashId(filePath, extra?)` = `p:` + 16 hex of SHA-1 (the fallback id), `cleanFilenameLabel(
  rawName, { stripExtension })` (`_`/`.` → space, collapse, trim; falls back to the raw name). Ryujinx's own
  `ryujinxGameLabel` deliberately does not use it (it also strips brackets/version/scene suffixes).
- `iso9660.js` — PVD + directory-record primitives over a `reader(offset, length)` abstraction (always called
  with a 2048-aligned offset), so every disc-image container below shares it: `findDirEntry(dirBuf, name)` (ignores
  `;N` version suffix and case), `readRootDirectory(reader)`, `readRootFile(reader, name, maxSize)` (the PS1/PS2
  `SYSTEM.CNF`).
- Disc images — `disc-image-reader.js`, `cso-reader.js` (+ `lz4-block.js`), `cue-sheet.js`: see
  [Disc images](#disc-images) below.
- `param-sfo.js` — `parseParamSfo` (PS3/PSP/Vita); `pbp-reader.js` — `extractPbpMeta(file, { icon })`, a `.pbp`
  package's embedded PARAM.SFO (+ ICON0.PNG), header + sections by positional reads (PPSSPP; DuckStation's PS1 eboots with
  `icon: false`); `ps-game-db.js` — `lookupGameName` / `lookupGameEntry` (`{ name, saveName }`, inside the serial's own
  block; the identical `GameIndex.yaml`/`gamedb.yaml` schema), `parseGameListDirs` (`[GameList]` `RecursivePaths`/`Paths`),
  `parsePlaytime` (`<serial> <seconds> <unix s>`) for PCSX2 + DuckStation; `png-encode.js` — `encodePng` (8-bit
  RGBA; Cemu TGA→PNG, melonDS icons).
- `cover-cache.js` — `coverCacheDir(id)` (`~/.local/share/launchers-launcher/covers/<id>`), `coverPath`,
  `resolveCachedCover` (self-healing, disk only, never network), `writeCoverAtomic`, and
  `ensureCoversForEntries(entries, { hasKey, destPath, buildUrl | fetch, logKey, logLabel, download, log })` — the
  shared ~25-line loop of the `ensure*Covers` functions (`hasKey`/`destPath`/`buildUrl` get the whole entry,
  because DuckStation/RetroArch need two fields; `fetch(entry, dest)` replaces the single `download(buildUrl(entry))`
  with the caller's own multi-step download). **An emulator library builds its covers on `createCoverStore(id, ext)`**:
  `path(key)` / `resolve(key)` (= its `<x>CoverPath` / `resolve<X>Cover`), `local(key, produce)` (a cover decoded from the game
  itself — written once, reused after; Cemu, PPSSPP, melonDS) and `downloader({ keyField, url | fetch, label, needsName? })` (=
  its `ensure<X>Covers`; Ryujinx, PCSX2, Dolphin, DuckStation). The cache folder name it gets also needs its `CACHE_ORIGINS` row.
- `game-id.js` — `pathHashId` (the `p:` substitute id), `cleanFilenameLabel` (the file-name fallback name — a library uses it
  directly, no `<x>GameLabel` alias; Ryujinx's and Cemu's have real extra logic) and `sortGamesByName` (the scanned list's order:
  one Hungarian numeric collator).
- `libretro-thumbs.js` — `fetchLibretroThumbnail`: one libretro thumbnail, the server then its GitHub mirror (+ the
  mirror's git symlinks followed, only a picture kept) — RetroArch's boxarts and DuckStation's covers
  ([retroarch.md](retroarch.md#thumbnail-sources)).
- `zip-reader` — a minimal zip reader (stored/deflate, no ZIP64): `listZipEntriesFromFile` (file **end** +
  Central Directory only), `readZipEntryPrefixes(zipPath, cdEntry, onPrefix)` (growing compressed prefixes
  with `Z_SYNC_FLUSH`; the callback's `true` stops). **Never read a whole zip from a file** — it froze the
  main process for minutes on NFS.
- `cover-miss-cache.js` and `cover-override.js`: see [games-panel.md](../games-panel.md#covers).
- `libretro-rdb.js` — `parseRdb(buf)`: RetroArch's content database file (`RARCHDB` + MessagePack records; binary fields as
  Buffer views, `rdbHex`/`rdbText`); a cut-off file keeps the decoded records. Used by the RetroArch details metadata
  ([retroarch.md](retroarch.md#details-metadata)).

### Disc images

PS1 (DuckStation), PS2 (PCSX2) and PSP (PPSSPP) images all hold an ISO9660 tree; the serial / PARAM.SFO is read
from it with a handful of positional reads, never the whole image. What differs is the container, and that is
shared: `withDiscImageReader(file, read)` (`disc-image-reader.js`) opens a file and hands `read` a logical
reader — a CSO / ZSO by its magic, anything else by its sector geometry — or returns `null` (not ISO9660, e.g. a
`.chd`). The GC/Wii containers are not ISO9660 and have their own readers ([dolphin.md](dolphin.md)).

#### Disc image geometry

The PVD is logical sector 16 and starts `\x01CD001`; the file position where it turns up gives the geometry
(`lead + L × sectorSize + dataOffset` for logical sector L). The candidates are the layouts PCSX2's
`InputIsoFile::Detect` and DuckStation probe: plain 2048 (`.iso`, most `.mdf`), raw 2352 Mode 2 Form 1 (data at
24: a PS1 `.bin`, a CD-based PS2 game) and Mode 1 (16), 2336 (Mode 2 without sync + header, data at 8), 2448 (raw +
96 bytes of subchannel — an Alcohol `.mdf`, data at 24 / 16), each also behind a Nero `.nrg`'s 150-sector lead-in
(PCSX2 counts it as 150 × 2048 bytes for every sector size; 150 × sectorSize is tried too). A probe is a 6-byte read;
a non-ISO file costs ~16 of them. In a raw geometry the 2048 data bytes of consecutive sectors are not contiguous,
so the reader goes sector by sector.

#### Compressed ISO (CSO / ZSO)

`cso-reader.js` decodes only the blocks a read touches and reads only their two index entries (a dual-layer PS2
DVD has ~4 M blocks at 2 KiB; reading the whole index was the PPSSPP module's old way and also made the scan
slower). Header: magic, header_size, total_bytes u64, block_size, version, index_shift; the index entry's low 31
bits `<< index_shift` = the offset, the next entry gives the stored size. The variants follow PPSSPP's and
PCSX2's readers and maxcso's `README_CSO.md`:

| Format | Index bit 31 | Codec | Index at |
|---|---|---|---|
| CISO v0/v1 (`.cso`) | stored uncompressed | raw deflate (`inflateRawSync`) | 24 |
| CISO v2 (maxcso `--format=cso2`) | LZ4 (clear = deflate); **uncompressed = stored size ≥ block_size** | deflate / LZ4 | header_size |
| ZISO v0/v1 (`.zso`) | stored uncompressed | LZ4 block (`lz4-block.js`) | 24 |

The LZ4 decoder stops at the block size like PCSX2's `LZ4_decompress_safe_partial` (an aligned file pads after a
block); trailing padding after a deflate stream is ignored by zlib. No real CSO v2 / ZSO file was at hand — the tests
build them (`test/helpers/fixtures.js` `buildFakeCso`, a small LZ4 encoder); the 38 real PSP `.cso` files (v1) read
the same as before (2026-12-05).

#### Cue sheets

`resolveCueDataFile(cue)` (`cue-sheet.js`) gives the data file of a `.cue`'s **first** `FILE` line (quoted or
not), relative to the sheet. Real collections often point it nowhere — on the user's DuckStation library 7 of 19
sheets (2026-12-05): a renamed bin (`Image.bin`, `… (v1.0).bin`), an upper-case name on a case-sensitive file
system, the ripper's `C:\PROGRAM FILES\…\TEKKEN 3.BIN`. So, in order: the exact path; the same file name in any
case in the sheet's folder; a `.bin` named like the `.cue` — **DuckStation's own fallback for the first file**, so
such a disc also plays there (its `gamelist.cache` had exactly these serials). PCSX2 uses the same resolver. A sheet
over 64 KiB is not read (a mis-named big file).

**Duplicates merge:** an identified disc's id is its serial, and the scan keeps one row per id (the first in walk
order) — a game kept both as `.cue` and `.PBP` (or `.img`) is one row since the `.cue` resolves. A favourite
pinned under the old path-hash id still launches (it stores its own `params`), only the ★ badge of the grid row no
longer matches it.

## Multi-disc games

DuckStation and PCSX2 show a multi-disc game as **one row** (2026-12-06, F8) — `lib/launchers/shared/multi-disc.js` merges the scanned disc
rows after the scan (pure; the library modules read the files):

- **An `.m3u` playlist** (DuckStation only — PCSX2 reads none, its binary has no `m3u`): the scan walks `.m3u` too and parses it
  (`parseM3u`: one disc per line relative to the playlist, `#` lines skipped, a Windows `\` as `/`, at most 64 KiB). The playlist's
  discs are scanned even outside the walk (a hidden / deeper subfolder is the usual layout) and **disappear as rows**; the playlist is the
  row and its launch path, so DuckStation's own *Change Disc* lists the discs. A playlist none of whose discs could be read is a row by
  its file name.
- **The discs of one game in one folder** without a playlist: DuckStation's **`resources/discsets.yaml`** (next to `gamedb.yaml`;
  `- name:` / `saveName:` / `serials:` per set, `lib/launchers/duckstation-discsets.js`) says which serials belong together — the
  user's `Metal Gear Solid disc 1.cue` / `disc 2.cue` merge by their serials although the names have no brackets; outside a known
  set (and on PCSX2) the **file name** decides: the same name up to a disc tag (`discTag`: "(Disc 2)", "(Disc 2 of 3)", "[Disk 1]",
  "CD2", " disc 1" — not the "cd" of "ABCD 2", not "Discworld", not the year of "Demo Disc 2003"). One disc of a set alone stays an
  untouched row. DuckStation's own *Change Disc* offers the other discs of a set from its game list (`GetDiscSetMembers` — no playlist
  needed); on PCSX2 it is its game-list picker.
- **The merged row** keeps the **first disc's** `id` / `serial` / cover / `coverName`, so a favourite, a hidden game, the cover and the
  details do not move; its title is the set's name (else the first disc's without its tag), `lastPlayedAt` the latest of the discs, and
  `discs` the count. Without a playlist it **launches the most recently played disc** (by the emulator's own `playtime.dat`, the
  disc's serial), never played → disc 1. DuckStation's details sum the playtime of every serial of the set
  (`duckstationDiscSerials` → the descriptor's `nativePlay`; PCSX2 shows disc 1's — it has no set database). DuckStation names a
  screenshot after the RUNNING disc's title, so its screenshot match accepts an optional `(Disc N)` after the row's title.

## Save backup

`lib/saves/save-sources.js` — `SAVE_SOURCE_DEFS` (per emulator, verified on the machine) +
`detectSaveSources({ melondsRomDirs })` → `[{ id, name, bytes, paths }]`, only paths that **exist**; it
follows config overrides: RetroArch `savefile_directory`/`savestate_directory` (`~` expanded, `default` →
`saves/`, `states/`), PCSX2 `[Folders] MemoryCards`/`Savestates`, DuckStation `[MemoryCards] Directory` +
`[Folders] SaveStates` (relative values against the config root), Cemu `<mlc_path>` → `usr/save` (not the GB-size
mlc01), Ryujinx `bis/user/save` + `saveMeta` + `system/Profiles.json` (**`prod.keys`/`title.keys` deliberately
excluded**), RPCS3 native and flatpak `dev_hdd0/home` + `savestates`, melonDS `SaveFilePath`/`SavestatePath` if set,
otherwise the `.sav` files beside the ROMs (its own folder + `melondsRomDirs`, 3 levels), RecompLauncher per installed
recomp the places its `recomplauncher.json` / the player names (`lib/saves/recomplauncher-saves.js`,
[recomplauncher.md](recomplauncher.md)). The emulators' own folders are read with async I/O; **the melonDS ROM folders never in
main** — `findRomSaves` (`lib/saves/rom-saves.js`, the scan child's `melondsRomSaves`, both roots in ONE walk) finds and sizes the
`.sav` files (until 2026-12-09 a sync `stat` + an async walk ran on the NFS game folder after every game). No answer → melonDS's
ROM-side saves are left out of that backup, logged. A new emulator = one row there too.

`lib/saves/save-backup.js` — `createSaveBackup({ destDir, sources, compressor })`: `tar -c --zstd` (if `zstd`
exists; else `-z`) into a `.partial`, `-C /` with `/`-relative paths (restore: `tar -xf <file> -C /`), plus a
`launchers-launcher-saves.json` manifest (date, version, the restore command, sources); success → rename to
`launchers-launcher-saves-<date>.tar.zst`, then `pruneSaveBackups` keeps the last 5 **and the newest one of each of the last 7
calendar days** (`backupsToPrune`, 2026-12-08: with the automatic backup after every game the last 5 were one evening, so a save
broken two days earlier had no good copy left; foreign files untouched); it also removes a `.partial` older than
`SAVE_BACKUP_TIMEOUT_MS` — one a cut run (power loss, a killed launcher) left behind, which nothing else ever removed. GNU
tar exit 1 ("file changed as we read it") is not an error. Timeout `SAVE_BACKUP_TIMEOUT_MS`. Measured: 9 sources,
~75 MB → 6.8 MB zstd, ~0.2 s. IPC (`lib/ipc/saves-ipc.js`): `get-save-backup-state`, `set-save-backup-dir`,
`run-save-backup` (one at a time) → `save-backup-done`.

**Automatic backup:** `saveBackup.auto` = `off`/`afterGame`/`daily`: `afterGame` after a game session ends
(30 s delay) at most hourly; `daily` at startup (2 min delay) and after a game, at most daily; the newest
archive's `mtime` is the yardstick; a running backup / a running game / no source → silently skipped; no toast on
auto success. **The backup folder is listed ONE call at a time** (`listBackups`, single-flight + one automatic attempt in flight,
2026-12-09): a target folder on the `hard` NFS with the NAS asleep holds a libuv pool thread per call, and every game end / view
opening used to add one (four stop every async fs call and DNS lookup in main). The listing itself is still in main — a probe in a
child (`rom-root-probe.js`-style) would free even that one thread.

**Restore:** ✕ on a previous backup → its contents (the manifest via `tar -xOf`) → one source or "All saves",
two-step confirm (`restore-save-backup` + `save-restore-done`). Protections: the archive name must match
`BACKUP_NAME_RE`; never together with a backup or a launch (`isGameActive`); **a backup of the *current* state
first** (`keep: ∞`, so the archive being restored is not pruned — if that fails there is no restore); only
manifest-listed paths are written (`safeRestoreMembers`), as the names `tar` stored them (`path.resolve` — a `saves/` with a
trailing slash used to be dropped silently, 2026-12-09; the manifest now stores the resolved name too): under `$HOME`, or a `.sav`
under a melonDS ROM-save root (`melondsRomDirs` + the folders of the ROM-side `.sav` files the current detection found — melonDS
keeps its saves next to the ROMs, usually on a NAS: before, every archive held them and no restore could write them),
`tar -xf … --no-same-owner -C /`. A refused path makes the result partial (`skipped` → the `toast.saveRestorePartial` warning, not
"SAVES RESTORED"). The emulator must be closed (the launcher only knows its own launches).

## Cross-cutting lessons

- **Never read a whole file during a scan** (a header suffices): melonDS zips on NFS froze the launcher; the
  fix (positioned reads, growing prefix) took 60+ s to 1.6 s. A persisted per-file `mtime+size` metadata cache
  ([infrastructure.md](../infrastructure.md#scan-child-processes)) took repeat scans to ~7 ms.
- **Derive titles/ids from real data, not substring luck**: the DuckStation `SYSTEM.CNF` can lie hundreds of
  MB from the start of the disc — traverse ISO9660 properly.
- **A launched emulator must exit when the game ends** or the launcher never regains control (DuckStation
  needs `-batch`; the RPCS3 `--no-gui` lesson is the opposite — it suppressed the controller-friendly Big
  Picture Mode).
- **Type-checking gotcha (`@ts-check`):** an evolving `let x = {}` that is conditionally reassigned stays
  typed `{}` on paths where the reassignment did not run, so an explicit `@returns {Meta|null}` raises TS2322.
  Fix with a `/** @type {…} */` annotation (index-signature type) at the declaration, never `@ts-ignore`.
