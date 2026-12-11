# Ryujinx (Ryubing fork, Nintendo Switch)

`lib/launchers/ryujinx-library.js` + `ryujinx-title-id.js`; flatpak `io.github.ryubing.Ryujinx`, config
`flatpakConfigRoot(…, 'Ryujinx')`. Recent: **launch-time recorded** (`recentGames.ryujinx`) **+ Ryujinx's own bookkeeping
merged in** (`nativeRecent`, [below](#own-playtime-bookkeeping)), network covers.

- **No ROM decoding:** NSP/XCI content is title-key encrypted; reading the title/icon would need real decryption
  with the user's `prod.keys` — beyond the "pure parsing, zero crypto" principle.
- **Scan:** `readGameDirs(configRoot)` = `Config.json` `game_dirs` ∪ `autoload_dirs` (deduplicated, only
  existing folders — a flatpak document-portal path can lose validity). `findInstalledGames` walks them
  (`MAX_SCAN_DEPTH` 3) for `nsp`/`xci`/`nsz`/`xcz`, skipping updates/DLC with `isLikelyUpdateOrDlc(name)`
  (**substring** match on `update|dlc|patch|upd`, deliberately not word-bounded so a separator-less
  "…deluxeupd17.nsp" is caught).
- **Title ID without decoding:** see [Title ID](#title-id). `ryujinxGameId(titleId, filePath)` is the stable id (title id, or a
  `p:` path hash). **The name:** the NFO's "Title :" line, else Ryujinx's own title for the ID (`readKnownTitles`, ®/™
  dropped — "bbb-h" became "Snipperclips Plus"), else the file-name cleaner `ryujinxGameLabel`.
- **Covers:** Ryujinx has no cover cache, so they go to the launcher's own
  `~/.local/share/launchers-launcher/covers/ryujinx/<titleId>.jpg` from **`api.nlib.cc`**
  (`https://api.nlib.cc/nx/<titleId>/icon/<size>`, free, keyless community service, verified 2026-09-13),
  fetched by `ensureRyujinxCovers` through the shared lazy windowed scheme.
- **Panel:** a cover grid (this was the first emulator done as a grid, by user request, later followed by the
  others); no per-system drill-down — a Switch library is one "system" and the whole list is cheap.
- **Launch:** `spawnGame('ryujinx-game-<id>', 'flatpak', ['run', 'io.github.ryubing.Ryujinx', romPath], meta)` — the
  RetroArch model: the spawned process is the running window, `close` = the user fully quit. **⚠️ Never call the
  Ryujinx CLI with an unknown flag (e.g. `--help`)**: it treats the argument as a file path, finds none, and
  starts the whole GUI on the user's screen.
- **Saves:** `bis/user/save` + `saveMeta` + `system/Profiles.json`; `prod.keys`/`title.keys` are deliberately
  not backed up.
- **Known game-side crash, not a launcher bug:** a game that hangs when saving may be hitting an unimplemented
  service. Seen: Zelda TotK 1.4.x calls `PrepoService` command 10107 (Play Report telemetry), unimplemented in
  Ryujinx 1.3.3 → an unhandled exception stops the emulated thread. The save itself goes to local disk, not the
  NAS the ROMs live on (the ROM path is NFS → document portal, read-only). Fix: in Ryujinx, System → Hacks →
  "Ignore missing services" (`"ignore_missing_services": true` in `Config.json`), or update Ryujinx.

## Title ID

`lib/launchers/ryujinx-title-id.js` `findRomTitleId(file, roots, sharedDir)`, the first source that has it (verified on the machine 2026-12-06:
before, 7 of the 18 games had none — so no cover —, after, all 18):

1. **The name:** a 16-hex `[XXXXXXXXXXXXXXXX]` in the file or folder name (the nxdumptool convention).
2. **A scene NFO** (`findSidecarInfo`) in the ROM's folder — for a ROM right in a scanned root only the NFO named like it (the root's
   other NFOs belong to other games: the first one found used to give every ROM there its ID, and the dedupe dropped them). **A
   subfolder holding several ROMs** (after the update / DLC filter — a flattened collection, `switch/lfc-aqmxa.xci` +
   `switch/v-metroid_dread.xci` + their NFOs) is read the same way (`sharedDir`, 2026-12-09): only the ROM's own name and NFO, the
   label from the file, not the folder (it used to give every ROM the first NFO's ID — one row left, launching another game). The
   machine's 18 games: unchanged. The NFO: a `(title|titel|game)[ ._-]*id` label, then — up to 60 characters
   later, past dot padding and box characters — a 16-hex value **starting with `01`** (every Switch application ID does; a hash
   column of the same line does not). The machine's layouts: `Title ID : …`, `Title ID..............: …`, `Title.ID......: …`
   (VENOM), German `Titel ID.......: …` (LiGHTFORCE), boxed `Game ID ……… ¦ …… ¦ …` (BigBlueBox; latin-1 box characters). An
   extracted release keeps the NFO **one folder up** (`Release/bbb-h-aexyap/bbb-h-aexyap.xci` + `Release/bbb-h-aexyap.nfo`): read
   only if that folder is not a scanned root, and only the NFO named like the ROM (a root's NFOs belong to other games).
3. **An NSP / NSZ's file table** (`readNspTitleId`): the PFS0 header is never encrypted — `PFS0`, file count, name-table size,
   24 bytes per file, the names. A **ticket** is named by the rights ID (`<title id><16 hex>.tik`; the one ending in `000` = the
   application wins in a bundle), else the plain **`.cnmt.xml`** (`<Type>Application</Type>` + `<Id>0x…</Id>`; a `Patch` is no
   game). Only the header (≤ 64 KB, a few hundred bytes in practice) and the ≤ 64 KB XML are read — never the multi-GB file, which
   may be on NFS. The machine: Mario Kart 8 Deluxe and BotW by their ticket, Super Mario Maker 2 (no ticket) by its cnmt.xml. **An
   XCI has no plain title ID** (its partitions hold only encrypted NCAs).
4. **Ryujinx's own list** (`readKnownTitles`: the `title` of every `games/<id>/gui/metadata.json` — Ryujinx writes one for every
   game it lists, with the official name) matched by `matchKnownTitle`: the file / folder names (and the NFO title) word for word
   equal to the title after cleanup — extension, `[…]`/`(…)`, an `NSW-GROUP` tag and trailing `nsp`/`xci`/`proper`/`v123` … words
   dropped; accents, ®/™, apostrophes and punctuation ignored, `+` = "plus". **Exact, never a prefix** ("Bayonetta" must not
   take a "Bayonetta 3" whose own title is not in the list — e.g. a ROM in the launcher's game-folder that Ryujinx does not scan),
   only one hit, and only an ID no other ROM already holds (a second copy stays a `p:` row). The machine: Super Mario Party
   Jamboree (an XCI without NFO). Works only after Ryujinx has listed the game once.

A `p:` row that gets a real ID changes its game key (`ryujinx-game-<id>`): the old `p:` keys were only in `gamesFirstSeen` on the
machine, so those games show the NEW badge again for up to a week (`games-first-seen.js`: 7 days or the first launch).

## Own playtime bookkeeping

Verified on the machine 2026-12-05 (Ryubing 1.3.3): one `<configRoot>/games/<title id, lowercase hex>/gui/metadata.json` per title Ryujinx ever listed —
`{ "title", "favorite", "timespan_played": "04:03:18.6603685", "last_played_utc": "2026-12-03T21:11:06.799348Z" | null }`
(a .NET `TimeSpan` in its `c` form, `[d.]hh:mm:ss[.fffffff]` → `parseTimespanMs`; never played = `"00:00:00"` + `null`).
**`last_played_utc` is written when the game STARTS** (TotK: 11 s after our launch); the playtime when it stops cleanly, so a
PS + Select force close keeps the start but loses that session's time (the machine: Ryujinx 4 h 03 min vs. the launcher's
own 2 h 29 min for TotK — Ryujinx also counts sessions started outside the launcher). `readGameMetadata(root, titleId)` →
the details' `nativePlay`; `readPlaytime(root)` (every folder) + `recentFromGames(rows, playtime)` → the read-time recent
list, joined with the worker-scan rows (the launch needs the ROM path) and **merged with** the launch-time
`recentGames.ryujinx` (`nativeRecent` in the registry, `READ_TIME_RECENT_IDS` in `lib/recent/derived-recent-cache.js`): a **`p:` row**
(no title id in the file name / NFO) has no bookkeeping of its own, so it is only in the launch-time list — that is why
Ryujinx is not a pure `derivedRecent` source. The file is read fresh on every refresh (the scan rows carry no play time),
so there is no module cache to invalidate; the cover of a game played only outside the launcher is downloaded from the
read-time list (`recent-covers` takes the passed list even for a `configKey` source). The older `time_played` /
`last_played` fields (pre-1.1 Ryujinx; migrated by Ryujinx itself on load) are not read.
