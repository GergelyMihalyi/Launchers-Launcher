# Emulator setup

The shortest path from a fresh launcher to emulators that are installed, see the user's games and start with a controller: one game
folder for every emulator, the BIOS files copied where each emulator looks, a starting config for a fresh emulator, RetroArch's lists
built by RetroArch itself, and a checklist of what is still missing.

User decisions (2026-12-06): **no "retro bundle"** — the user picks the emulators (the wizard's ☑ per launcher), the chosen but not
installed ones are installed in one go; a starting config is written **only into a config that does not exist yet** (the user's own is
never touched); the game folder uses the **ES-DE / EmuDeck folder names**; the launcher **copies** the BIOS files, from a BIOS folder the
user can move; entry points: a **wizard step and Settings → Games → Emulator setup**; RetroArch cores come from **RetroArch's own Online
Updater** (the launcher downloads no core).

## Contents

- [Module map](#module-map)
- [The game folder](#the-game-folder)
- [RetroArch](#retroarch)
- [BIOS and keys](#bios-and-keys)
- [Starting configs](#starting-configs)
- [Checklist](#checklist)
- [Batch install in the wizard](#batch-install-in-the-wizard)
- [Known limits](#known-limits)

## Module map

| File | Role |
|---|---|
| `lib/emu-setup/emu-systems.js` | the system table: ES-DE folder → standalone emulators + RetroArch's (libretro) system name |
| `lib/emu-setup/rom-root.js` | the game folder's pure rules: suggestion, validity, BIOS folder, the missing layout, the flatpak permission plan |
| `lib/emu-setup/rom-root-probe.js` | the game folder looked at and made OUT of the main process (one `sh` / `mkdir -p` with a timeout) — [below](#the-game-folder) |
| `lib/emu-setup/retroarch-scan.js` | which game-folder systems RetroArch scans, and the scan (`retroarch --scan=<dir>`, one run at a time) |
| `lib/emu-setup/bios-catalog.js` | recognizing a file: MD5 + size against `data/bios-catalog.json`, a PS2 BIOS by its ROMVER, a key file by name |
| `lib/emu-setup/bios-targets.js` | where each emulator expects its BIOS / keys (one table row per emulator) and under which names |
| `lib/emu-setup/bios-folder-scan.js` | walking a BIOS folder + hashing its candidates — sync, ONLY in the scan child (`biosFolder`, the `rom` lane) |
| `lib/emu-setup/bios-import.js` | planning and making the copies (existence, folders and `cp -n` out of process), the per-emulator BIOS status |
| `lib/emu-config/ini-text.js` | the INI / cfg reads and the INI writer (shared with the other domains, [architecture.md](architecture.md#lib-folder-map)) |
| `lib/emu-setup/emu-seed-templates.js` | the starting configs (DuckStation, PCSX2) as INI tables |
| `lib/emu-setup/emu-seeds.js` | writing a starting config before an emulator's first launch, only where none exists (`EMU_SEEDS` table) |
| `lib/emu-setup/emu-setup-status.js` | the checklist rows from the gathered facts (pure) |
| `lib/ipc/emu-setup-ipc.js` | the IPC + the composition: game folder, BIOS folder, checklist, `prepareEmulator` for the launch handlers |
| `lib/launcher-list/flatpak-installer.js` | one `flatpak install` transaction for one or more apps ([launchers/README.md](launchers/README.md#in-app-install)) |
| `tools/build-bios-catalog.js` | rebuilds `data/bios-catalog.json` from libretro's `System.dat` (only hashes and names go into the repo) |

Renderer: the wizard's game folder step (`renderer/setup-wizard/wizard-games-folder.js`) and its "Done" step with the batch install
(`wizard-done.js`), the Settings view (`renderer/settings/games/settings-emu-setup.js`), the launcher menu's "Emulator setup…" row
(`renderer/home/card-menu.js`).

IPC (`lib/ipc/emu-setup-ipc.js`, registered in `registerGamesDomainIpc`): `get-emu-setup`, `set-rom-root`, `refresh-emu-setup`,
`set-bios-dir`, `import-bios`, `scan-retroarch` (all `invoke`), the push `emu-setup-changed` (`{ retroarchScan }` when RetroArch's
background scan ends). The batch install is `install-flatpaks` of `lib/ipc/flatpak-install-ipc.js`.

## The game folder

`romRoot` (config key): one folder, one subfolder per system with the ES-DE / EmuDeck names (`psx`, `ps2`, `psp`, `gc`, `wii`, `wiiu`,
`switch`, `nds`, `snes`, `gba` …; the table is `EMU_SYSTEMS`), the BIOS folder next to them.

- **Read in addition to the emulator's own list.** Every standalone emulator's library takes `extraDirs` (`readGameDirs(configRoot,
  extraDirs)` / `findInstalledGames(…, extraDirs)`): its system folders under the game folder are scanned like the folders set in the
  emulator. Dolphin walks them recursively (`gc/` and `wii/` often hold one folder per game). melonDS: `melondsRomDirs` + its folder.
  The composer `lib/launchers/emulator-sources/emulator-sources.js` builds the arguments in ONE place from the source's `scan` field
  (`kit.rootDirs()`, `kit.scan()`): **every caller of a worker scan passes the same arguments — the TTL cache key is their JSON**, a
  different call shape would scan twice. `romDirArgs` (the ROM-access check) gets the same roots.
- **Suggested folder:** the first existing of `~/ROMs` (ES-DE), `~/Emulation/roms` (EmuDeck), `~/retrodeck/roms` (RetroDECK) — an
  existing collection is picked up with one choice; none → `~/ROMs`, created.
- **Valid** = the flatpak permission rule (`isSafeGrantDir`): absolute, normalised, ≥ 2 deep, not `$HOME` itself, not a system folder.
- **Applying** (`applyRoot`, the same for `set-rom-root` and `refresh-emu-setup`, idempotent): creates every system folder + the BIOS
  folder (existing ones untouched), saves the key, invalidates the lists, grants, copies the BIOS, starts RetroArch's scan.
- **Looked at out of process (2026-12-08):** the game folder may be a `hard` NFS mount whose NAS sleeps, so main never touches it with
  `fs` — not even async: one `readdir` per system folder (~30 at once) took all four libuv pool threads, and with them the DNS of every
  download, until the NAS woke. `lib/emu-setup/rom-root-probe.js` `inspectRomRoot` asks ONE short-lived `sh` (own process group,
  SIGKILLed after `ROM_DIR_PROBE_TIMEOUT_MS`, 8 s — a `ls` stuck on the mount is a grandchild, killing `sh` alone would leave it):
  the real path, the entries per system folder, the EmuDeck BIOS sibling and the known roots of the suggestion; the missing folders are
  made with one `mkdir -p` (`makeDirs`). No answer → the checklist's game-folder row says *not responding* (`reachable: false`),
  `set-rom-root` fails with `not reachable`, a starting config names no game folder. `test/contracts/rom-path-fs.test.js` keeps `fs`
  out of these modules.
- **Permissions:** from the ROM-access check's NOT visible items under the game folder, one `flatpak override --user --filesystem=`
  per flatpak emulator for the WHOLE game folder (`planRootGrants`) — its real path: a symlinked game folder needs its target; a system
  folder symlinked out of it gets its own target. Booked in `flatpakGrants` (revocable in Settings → Launchers → ROM folder permissions).
  Folders outside the game folder (the emulator's own list) stay with that view.
- **Wizard:** the `games` step comes after `launchers`, only when a chosen launcher is one the game folder serves (`emulatorIds` of
  `get-emu-setup`; skipped both ways and not counted otherwise). The choice travels in `finish-setup` (`romRoot`), which applies it
  **last** — the permissions and the scan need the launchers added.

## RetroArch

- **Which systems:** the ones with a libretro name whose standalone emulator is NOT added (`retroarchSystems`) — an added DuckStation
  takes `psx`, no duplicate list. Only folders with something in them are scanned.
- **The scan is RetroArch's own:** `retroarch --scan=<dir>` (the flatpak: `flatpak run org.libretro.RetroArch --scan=<dir>`, following
  the added variant). **Verified on the machine:** headless, exits 0, writes / merges `playlists/<System>.lpl` (tried with a scratch
  playlist folder). One folder after the other, one run at a time (a second request gets the running one), `RETROARCH_SCAN_TIMEOUT_MS`
  per folder. When it ends: the RetroArch lists are invalidated and `emu-setup-changed` → a toast.
- **Cores are not downloaded** (user decision): the checklist names the systems with games but no core and points to RetroArch → Online
  Updater → Core Downloader. So that a core from the updater is used even when it is not the fixed table's (`SYSTEM_CORES`),
  `corePathForSystem` falls back to `installedCoreForSystem` (`lib/launchers/retroarch-cores.js`): the first installed `cores/*_libretro.so` whose `.info` file's
  `database` line names the system (info folders: next to the cores, `<root>/info`, the flatpak's `share/libretro/info` in both install
  roots, `/usr/share/libretro/info`). Verified: Sega CD → `genesis_plus_gx`.

## BIOS and keys

- **The BIOS folder:** `biosDir` when chosen, else the EmuDeck / RetroDECK sibling `<…>/bios` of a game folder named `roms` (when it
  exists), else `<game folder>/bios`.
- **Recognition** (`bios-catalog.js`): MD5 + size against `data/bios-catalog.json`, built from libretro-database's `dat/System.dat` by
  `tools/build-bios-catalog.js` (a new system = a `SYSTEMS` row + rerun + commit; only hashes and names, never a file). Only files of a
  catalog size (or a PS2 image's 4 MiB) are read — a folder full of other files costs no hashing; ≤ 2 levels, ≤ 2000 files, hidden ones
  skipped. A **PS2 dump missing from the list** is recognized by its ROMVER (the ROMDIR walk of PCSX2's `LoadBiosVersion`) and keeps its
  own name. **Key files** by name: `prod.keys` / `title.keys` → Ryujinx `<root>/system`, `keys.txt` → Cemu's data root.
  Verified against the machine's real BIOS files.
- **Targets** (`BIOS_TARGETS`, one row per emulator): DuckStation `[BIOS] SearchDirectory` of `settings.ini` (**relative to the config
  root** — the flatpak writes a document-portal folder as `../../…`), PCSX2 `[Folders] Bios` of `inis/PCSX2.ini`, RetroArch
  `system_directory` (`default`, `~`, `:` = the config folder). Names: `first` (DuckStation), `base` (PCSX2: without the dat's
  sub-folder), `all` (RetroArch: every name — its cores each look for their own; a ROMVER-only PS2 file goes to `pcsx2/bios/`).
- **Copying** (`importBios`): an existing destination is skipped — **never overwritten** (`cp -n` as well). It runs when the game folder
  is applied, on "Copy BIOS files now", and before a starting config is written (**not when the game folder did not answer** — a
  sleeping NAS). `BIOS_IMPORT_TIMEOUT_MS` caps a run.
- **Nothing of the BIOS folder is read in main** (2026-12-09; it sits in the game folder, on this machine a `hard` NFS mount): the walk
  and the hashing run in the scan child — `biosFolder` (`rom` lane) for the user's folder **and the emulators' own ones** (`biosStatus`,
  the newest PS2 BIOS) —, a copy is one `cp -n` with `ROM_DIR_PROBE_TIMEOUT_MS`, SIGKILLed. **An emulator's own folder is no `$HOME`
  file either:** a flatpak's file chooser stores a document-portal view there (`/run/user/<uid>/doc/<token>/…`, FUSE) — on this
  machine DuckStation's and PCSX2's are views of `/mnt/Download/…` folders. So it is walked in the `rom` lane too (it was the `local`
  lane's `biosFolderLocal` until the 2026-12-09 review: a sleeping NAS would have held the RetroArch lists behind it), and the
  destinations are checked (`existingPaths`, one `sh` with `[ -e ]`) and made (`makeDirs`, `mkdir -p`) out of process.

## Starting configs

- **Only where none exists** (user decision 2026-12-06): `prepareEmulator(id)` runs before an emulator's launch (its card or one of its
  games, `lib/ipc/launch-ipc.js`) and writes the config file only when it is missing (`wx` flag — an emulator that started meanwhile
  keeps its own). It returns `null` when there is nothing to write, so the usual launch does not wait for it; only the first launch waits
  (`EMU_SEED_TIMEOUT_MS`). Booked in `emuSeeds`.
- **Today:** DuckStation (`settings.ini`) and PCSX2 (`inis/PCSX2.ini`) — `EMU_SEEDS` rows. Content: no first-run wizard, fullscreen, no
  exit confirmation, player 1 = the first SDL controller, the default keyboard hotkeys + **Select + Start = the emulator's pause menu**
  (PS is the launcher's: PS + Select closes the game), the game folder's system folders, PCSX2's BIOS = the newest by ROMVER.
- **⚠️ `SettingsVersion` must match the emulator's** (DuckStation 3, PCSX2 1): a mismatch makes it reset everything to its defaults.
  With it present the emulator does NOT add its defaults — that is why the seed lists the hotkeys. Every key / value name was checked
  against the emulator binary and a real config of the machine (DuckStation v0.1-12640, PCSX2 2.8).

## Checklist

`buildEmuSetupStatus` (pure) builds one row per added emulator from the gathered facts: `folder`, `access` (a sandbox cannot see some of
its folders), `retroBios`, `cores` (RetroArch), `bios`, `keys`, `firmware` (Ryujinx: `bis/system/Contents/registered` not empty),
`seed`; states `ok` / `warn` / `todo` / `info`. The renderer words them with the literal-key table `EMU_CHECK_TEXT` (`emu.*`) — a test
builds every state and checks both languages. Cemu's `keys.txt` is information only (encrypted dumps need it).

Settings → Games → **Emulator setup**: the game folder (the suggested one with one press, or the folder browser), the BIOS folder (+ back
to the default), "Copy BIOS files now", "Refresh RetroArch lists", "Apply the game folder again" (only while a sandbox cannot see it),
then the checklist. The launcher menu of an emulator has "Emulator setup…" (`EMU_SETUP_LAUNCHER_IDS` = main's `emulatorIds`, a test
keeps them equal). The Games category was full (8), so "Back up game saves" moved to System.

## Batch install in the wizard

The "Done" step's □ installs what is missing: the system commands first (`runHostPackageInstall` — flatpak itself may be one), then the
chosen, not installed catalog launchers with a `flathubId`: `install-flatpaks` → **one `flatpak install --user -y flathub <id>` per
app, in order** ([in-app install](launchers/README.md#in-app-install): progress, limits, retry, reasons). One emulator failing does not
stop the others — unless the reason would hit them too (no network / no disk space). The pushes carry `ids` (the single install's
overlay ignores them); the done push also `installed` / `failed` (catalog ids, each failure with its `errorKey`). The step and the toast
name both sides (`wizInstallOutcome`: "INSTALLED: Dolphin · FAILED: Cemu, Ryujinx — Cannot reach Flathub …", one line per reason); the
catalog is re-read, so the "not installed" line and a second □ cover only what is still missing. The install does not add the
launchers — `finish-setup` does; after a batch that installed anything (a partial one too) the renderer calls `refresh-emu-setup`, so
a wizard already finished grants / scans for the new emulators.

## Known limits

- Starting configs for Dolphin, Ryujinx, Cemu, PPSSPP and melonDS (controller mapping) are not written yet; RPCS3 (firmware, `ps3`
  folder) is not in the table — see [open-items.md](open-items.md).
- A launcher added after the game folder was set gets its permission on "Apply the game folder again" (the checklist shows the warning).
- **Not verified on the machine:** a full first launch with a seeded config, the batch install's progress lines (the `n/m` counter
  format of flatpak's non-tty output), the wizard flow end to end.
