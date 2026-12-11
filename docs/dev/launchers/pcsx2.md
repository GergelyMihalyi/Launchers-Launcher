# PCSX2 (PlayStation 2)

`lib/launchers/pcsx2-library.js`; flatpak `net.pcsx2.PCSX2`, config `flatpakConfigRoot(…, 'PCSX2')`. Recent:
**derived** from `inis/playtime.dat`. Network covers.

- **No crypto:** PS2 images are not encrypted. `extractSerialFromImage(imagePath)` is a minimal ISO9660 parser
  (PVD at sector 16 → root directory → `SYSTEM.CNF;1` → `BOOT2 = cdrom0:\<PREFIX>_<mid>.<suffix>;1` regex) using
  a few small **positioned** reads — fast even on a 2.7 GB ISO (verified: "Shadow of the Colossus" → `SCUS-97472`).
- **Every listed format but `.chd`** goes through the shared disc-image readers ([README](README.md#disc-images)), one
  table row each (`SERIAL_IMAGE_OF`): `.iso`, `.mdf` and `.nrg` by their [sector geometry](README.md#disc-image-geometry),
  `.cso` / `.zso` [block by block](README.md#compressed-iso-cso--zso), a `.cue` through its [data file](README.md#cue-sheets).
  Only the ISO and the formats themselves are machine-verified (the user has PS2 `.iso` files only, 2026-12-05) — the
  other containers are covered by synthetic fixtures built to PCSX2's own readers.
- **`.chd` gets a file-name title only:** a CHD is a hunk-compressed container whose CD/DVD hunks use LZMA / FLAC
  (`cdlz`/`cdfl`/`cdzl`) codecs — Node has zlib but neither LZMA nor FLAC, and decoding would mean a vendored decoder for
  one serial. Open item ([open-items.md](../open-items.md)).
- **ROM folders:** `inis/PCSX2.ini` `[GameList]` `RecursivePaths =` / `Paths =` via `parseGameListDirs`, **line by
  line** — an earlier single capture-regex with a `(?=\r?\n\[|$)` lookahead captured only the first line (multiline
  `$` matches before every newline); it hid because the live config had one `RecursivePaths` line.
- **Title:** serial → official name from PCSX2's own installed `GameIndex.yaml`
  (`findPcsx2ResourcesDir()` tries the user and system flatpak `…/files/bin/resources/`; `lookupGameName` is a
  key-index lookup, not a YAML parser — `ps-game-db.js` indexes the last text it was asked about once, `gameDbOffsets`, instead of a
  regex over the whole file per disc; cached once per process — the ~2.6 MB file only changes with a PCSX2 update).
  Read live, **not copied into the repo** (version-dependent).
- **Recent:** `parsePlaytime`/`readPlaytime` read `inis/playtime.dat` (`<serial> <seconds> <unix s>`) →
  derived, like Steam/RetroArch.
- **Covers:** from the `xlenore/ps2-covers` GitHub repo
  (`https://raw.githubusercontent.com/xlenore/ps2-covers/main/covers/default/<serial>.jpg` — the de facto
  community/wiki source, free, keyless, verified with the user's real serial), cached in the launcher's own
  folder (`ensurePcsx2Covers`, lazy windowed).
- **Details / filter data:** the `GameIndex.yaml` has none — RetroArch's `Sony - PlayStation 2.rdb` by serial, when RetroArch's
  databases are on the machine (`lib/games/metadata/rdb-serial-metadata.js`; [../games-panel.md](../games-panel.md#details-view)).
- **Launch:** `flatpak run net.pcsx2.PCSX2 <path>` (`pcsx2GameArgs`; **no `meta`**). Id from the serial, or a
  `pcsx2GameId` path hash.
- **Multi-disc games:** the "(Disc N)" images of one game in one folder are one row launching the last played disc (PCSX2
  reads no `.m3u`) — [README](README.md#multi-disc-games).
- Tests build a synthetic ISO9660 image (`test/helpers/fixtures.js` `buildFakeIso`) with a root `SYSTEM.CNF`.
