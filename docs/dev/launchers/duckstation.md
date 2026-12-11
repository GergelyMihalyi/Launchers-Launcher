# DuckStation (PlayStation 1)

`lib/launchers/duckstation-library.js`; flatpak `org.duckstation.DuckStation`, config
`flatpakConfigRoot(…, 'duckstation')`. Recent: **derived** from `<configRoot>/playtime.dat` (in the config root, **not**
under `inis/` like PCSX2; byte-identical format, `parsePlaytime` shared). Network covers. Scanned in a worker.

- **Sandbox/paths:** the flatpak requests only `filesystems=xdg-config/kdeglobals:ro` (no `host`), so ROM access is purely
  document-portal — but `settings.ini` already stores the **host-side** portal path (`/run/user/<uid>/doc/<token>/…`),
  so the unsandboxed launcher reads it with no translation (verified 2026-09-15). ROM folders: `settings.ini`
  `[GameList]` `RecursivePaths`/`Paths` (`parseGameListDirs`, shared with PCSX2).
- **Serial reading lives in `lib/launchers/duckstation-disc.js`** (`SYSTEM.CNF` + `.pbp`; split from the library
  2026-12-05 when it neared the size ceiling) on the shared disc-image readers (`withDiscImageReader`, the `.cue`
  resolver — [README](README.md#disc-images)), re-exported by the library; per-file results are cached by `mtime+size`
  (`scan-meta-cache`, `{ serial, title }`, version 3 since the reader learned more geometries).
- **The resources folder lives in `lib/launchers/duckstation-resources.js`** (split from the library 2026-12-08):
  `createDuckstationResources(DUCKSTATION_FLATPAK_ID)` — the candidate folders (both flatpak roots × the older / AppImage-based layout,
  then the native ones), the first one with a `gamedb.yaml`, and `gamedb.yaml` / `discsets.yaml` read once per found location. The
  library builds the one instance and re-exports `duckstationResourcesDirs` / `duckstationGameDbFile` / `duckstationDiscSerials`.
- **Serial/title by real ISO9660 traversal, not text search.** An early "SYSTEM.CNF is at the disc start, a big-window
  substring search will do" assumption **failed live**: on the user's "Street Fighter Alpha 3" / "Tekken 3" discs the
  `SYSTEM.CNF` *contents* were hundreds of MB from its directory entry (the authoring tool scatters files). The shared
  reader finds the sector geometry from where the `CD001` PVD turns up — plain 2048 (`.iso`), raw 2352 Mode2/Form1
  (data offset 24 — `.bin`, most of the user's collection, per the `.cue` `TRACK 01 MODE2/2352`) and the rest of the
  [candidates](README.md#disc-image-geometry) — and reads sector by sector (in a raw geometry the logical bytes are
  **not** contiguous in the file), then the PCSX2-style PVD → root → `SYSTEM.CNF` traversal.
- **Second live gotcha:** the boot file is not always in the cdrom root (`BOOT = cdrom:\TEKKEN3\SLUS_004.02;1`), so
  `BOOT_RE` allows zero or more `<dir>\` segments `(?:[^\\;]+\\)*` before the `<PREFIX>_<n>.<n>` name.
- **`.cue` is not the image:** the shared `resolveCueDataFile()` ([README](README.md#cue-sheets)) takes the **first
  `FILE`** line, with fallbacks for a sheet that points nowhere — **7 of the user's 19** (2026-12-05: "Image.bin",
  upper-case names, a ripper's Windows path). With them all 7 got their serial; DuckStation's own `gamelist.cache` lists
  the same serials for those sheets (it falls back to `<cue name>.bin` itself). Nothing found → file-name title.
- **A disc without `SYSTEM.CNF`** (an early title booting `PSX.EXE` — the user's `ctr.cue`, whose volume label reads
  "SCUS-94459", the gamedb's "CTR (Demo)") has no serial to read: DuckStation itself keys it by an executable hash
  (`HASH-…` in its `gamelist.cache`). It keeps the file-name title — guessing from the volume label would be wrong
  here.
- **No bare `.bin`/`.img`-only scan:** the scan whitelist is `.cue`/`.chd`/`.pbp`/`.iso`/`.img` — a `.bin` always sits
  beside a `.cue`, and adding bare `.bin` would list one game twice. A `.chd` → `detectSectorGeometry` returns `null`
  early → file-name title, no serial/cover (accepted).
- **`.pbp` (PSX2PSP / PS1 Classics eboot):** the serial is the embedded PARAM.SFO's `DISC_ID` (`extractPbpSerial` on the
  `lib/launchers/shared/pbp-reader.js`, only the 40-byte header + the PARAM.SFO are read): `SLUS01017` → `SLUS-01017`, the
  gamedb's form. Its `TITLE` is the name fallback when the gamedb has none. Verified 2026-12-05: all 76 of the user's
  `.pbp` files carry a `DISC_ID` (before this they had no serial, so no name, cover or playtime).
- **Title:** from DuckStation's own `gamedb.yaml` (`lookupGameEntry`, the schema identical to PCSX2's `GameIndex.yaml`,
  read only inside the serial's own block; the text's key index is built once per scan — 107 lookups 39 ms → 8 ms, 2026-12-09). **Its location moved with the flatpak build:** `files/bin/resources/` (older)
  → `files/squashfs-root/usr/bin/resources/` (the build that unpacks the official AppImage, seen 2026-12-05) —
  `duckstationResourcesDirs()` lists both, for the user and the system installation. When DuckStation is set up but no
  `gamedb.yaml` is found, main logs it once at startup (the descriptor's `onStartup`; the scan itself runs in a worker
  without a logger) — the names silently fell back to file names before.
- **Cover:** the libretro thumbnails of the `"Sony - PlayStation"` system (same name as the user's RetroArch playlist) —
  the server, then its GitHub mirror ([retroarch.md](retroarch.md#thumbnail-sources)). **Searched by the gamedb's
  `saveName`** (the Redump name WITH the region, `"Alundra 2 - A New Legend Begins (USA)"`), not its `name` (no region —
  matched 0 of the user's 95 games; `saveName` matched 86). The scan row carries it as `coverName` (the display `name`
  stays region-less); recent / favorite entries get it by serial from the cached scan (the descriptor's
  `duckstationEnsureCovers`, `coverNamesBySerial`). The cache file is keyed by serial.
- **Details / filter data:** genre, developer, year, max. players from the same `gamedb.yaml` — the entry's `metadata:` block
  (`parseGameDbMetadata`, `lib/games/metadata/ps-gamedb-metadata.js`; [../games-panel.md](../games-panel.md#details-view)).
- **Launch:** `flatpak run org.duckstation.DuckStation -fullscreen -batch -- <discPath>` (`discPath` = the `.cue` or a
  standalone `.chd`/`.pbp`/`.iso`/`.img`). **`-batch` ("exits after powering off") is essential:** it was first omitted
  out of RPCS3-lesson caution, and without it the process did **not** exit after the game closed (DuckStation switched to
  its own controller menu and stayed alive), so the launcher never regained control. This is *not* the RPCS3 `--no-gui`
  problem (that suppressed the Big Picture Mode at start-up; `-batch` does not touch the GUI mode, only the exit
  behaviour). No `meta`; id from the serial or a `duckstationGameId` path hash.
- **Multi-disc games** are one row: an `.m3u` (launched as the playlist) or the discs of a `discsets.yaml` set / the same
  "(Disc N)" file name in one folder (launching the last played disc) — [README](README.md#multi-disc-games).
