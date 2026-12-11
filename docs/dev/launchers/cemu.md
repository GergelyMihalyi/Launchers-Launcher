# Cemu (Wii U)

`lib/launchers/cemu-library.js` + `cemu-playstats.js` + `cemu-icon.js` (the cover); flatpak `info.cemu.Cemu`. Recent: **launch-time recorded**
(`recentGames.cemu`) **+ Cemu's own `PlayStats.dat` merged in** (`nativeRecent`, [below](#own-playtime-bookkeeping);
`<RecentLaunchFiles>` of `settings.xml` is just a path list). Covers: **local conversion, no network**.

- **Own scan, not Cemu's cache:** Cemu's `title_list_cache.xml` (the GameList UI cache) was verified **stale** (a
  title started directly with `-g`/`-t` was missing), so the module scans two sources itself:
  (1) `readGameDirs(configRoot)` = the `<GamePaths>` of `settings.xml` (`parseGamePaths`, a regex parser), walked
  with a `meta/meta.xml` marker (`walkGameDirs`, depth 3; a hit = one game folder, no deeper);
  (2) `findMlcBaseGameDirs(mlc)` = Cemu's virtual NAND, `mlcRoot(configRoot, dataRoot)` (the `<mlc_path>` override or
  the default `dataRoot/mlc01`, large content lives under `data/`, hence `appDataRoot`) → `usr/title/**00050000**`
  only. The `0005000C` / `0005000E` groups (DLC / updates) are skipped — an update group's `meta.xml` carries the
  *base* game's `title_id` but holds an incomplete content delta, not a game.
- **`meta/meta.xml`** (fixed-name Wii U XML): `parseMetaXml` → 16-hex `<title_id>` (always present — no filename/NFO
  fallback needed, unlike Ryujinx) + a localised `<longname_*>` / `<shortname_*>` title (`en` first, then the first
  filled locale; a multi-line title such as "THE LEGEND OF ZELDA\nThe Wind Waker HD" is joined to one line).
  `findInstalledGames(configRoot, dataRoot)` merges both sources, deduplicating on `title_id` (the `GamePaths`
  source wins; verified: one title existed in both).
- **Cover** (`cemu-icon.js`): `meta/iconTex.tga` (128×128, uncompressed 32-bit TGA) → `decodeTga` (minimal: image type 2 only,
  24/32 bpp, no colormap, else `null`; descriptor bit 5 decides row order) → shared `encodePng` →
  `ensureCemuCover(gameDir, titleId)` into the launcher's `covers/cemu/<titleId>.png` (atomic, self-healing). The
  conversion is synchronous and cheap, so it runs for **every** scanned entry — hence no `ensure…Covers` /
  `withResolved…Covers` counterpart in main, and recorded recents always get a ready `cover`. Verified on the
  user's own dumps: icons are correctly oriented and coloured.
- **Launch:** `flatpak run info.cemu.Cemu -f -g <gamePath>` (`-g` = "path of game to launch", a folder is accepted;
  `-f` fullscreen). Id from `title_id` or `cemuGameId` path hash. Saves: `<mlc_path>` → `usr/save` (the whole mlc01
  is GBs of game content and is **not** backed up).
- Tests: `buildFakeTga` synthetic fixture (`test/helpers/fixtures.js`), the PNG output inflated back to exact pixels
  (`cemu-icon.test.js`), temp `settings.xml`/`meta.xml`/mlc01 trees (`cemu-library.test.js`).

## Own playtime bookkeeping

`lib/launchers/cemu-playstats.js` (2026-12-05, verified on the machine, Cemu 2.6). The source is **not** `settings.xml` — its `<GameCache>` is the pre-2.0 legacy (empty on the machine) — but the
emulated Wii U "Play Data Management" file `<mlc>/usr/save/system/pdm/80000001/PlayStats.dat` (the source of Cemu's own
game list "Game time" / "Last played", `src/Cafe/IOSU/PDM/iosu_pdm.cpp`): big-endian u32 `numEntries` + 256 × 20-byte
entries (u32 title id high, u32 low, u32 **total minutes**, u16 launches, u16 first / u16 **most recent day index** = days
since 2000-01-01 by the UTC clock, u16 padding), 5124 bytes. **⚠️ The header count is not trusted:** on the machine it was
0 with a real entry in slot 0 (Cemu's own header write did not land, so Cemu itself showed nothing) — `parsePlayStats`
reads every non-empty slot (a slot past the count is never stale: the count only grows). **Day resolution:** the start of
that UTC day (never later than the real play, so our own launch time — the floor — wins over it), except the file's
latest day when only ONE title was played on it, which gets the file's write time (Cemu rewrites the entry while a game
runs = the end of the last session; the machine: 07:40 UTC vs. our launch at 07:39:57). With two titles on that day the
write time is the later one's end, so both keep the day's start and our own launch times order them (2026-12-09: the
morning game showed as the latest, with the evening's time). Minutes are whole — a short session stays 0 and the details then
show the launcher's own measurement. → the details' `nativePlay` + `recentFromGames(rows, stats)`, merged with the
launch-time `recentGames.cemu` like [Ryujinx's](ryujinx.md#own-playtime-bookkeeping). The legacy `<GameCache>` values
(Cemu adds them to the PDM ones) are not read.
