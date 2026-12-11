# PPSSPP (PSP)

`lib/launchers/ppsspp-library.js`; flatpak `org.ppsspp.PPSSPP`. Recent + playtime: **derived** from the `[PlayTime]`
ini section. Covers: **local extraction** of the embedded `ICON0.PNG`. Scanned in a worker.

- **Sandbox:** the flatpak requests `filesystems=host:ro`, so the (unsandboxed) launcher reads any host path.
- **ROM folders = a union of sources:** (1) PPSSPP's own **`[PinnedPaths]`** (`Path0`/`Path1`/…, `parsePinnedPaths`);
  (2) the **parent folders** of `[Recent]` `FileName0`/`FileName1`/… (`parseRecentFiles`) in `PSP/SYSTEM/ppsspp.ini`;
  (3) PPSSPP's emulated Memory Stick homebrew folder `PSP/GAME/` under the config root (always scanned, no setup —
  the Cemu `mlc01` dual-source pattern).
- **⚠️ Corrected wrong assumption (found live, 2026-09-14):** the original plan excluded `[Recent]` because a file
  opened with the native GTK picker gets a **document-portal path** (`/run/flatpak/doc/<token>/…`), which I assumed the
  launcher could not resolve. False: `/run/flatpak/doc/` is the in-sandbox bind mount of the same document-portal
  instance that on the host is a plain user-session FUSE mount at `/run/user/<uid>/doc/<token>/…`
  (`portal on /run/user/1000/doc type fuse.portal`). **`translateFlatpakDocPath(p)`** converts the prefix; the grant
  turned out to be **folder-level** (the whole parent folder, ~50 ROMs, became readable, not just the one opened
  file). That is the practical case for a user who never "pinned" anything.
- **Three formats** (`lib/launchers/ppsspp-disc.js` `extractDiscMeta`), each yielding `PARAM.SFO` + `ICON0.PNG`: **`.pbp`** (homebrew `PSP/GAME/<dir>/EBOOT.PBP`: both
  embedded via the 40-byte header's offset table, `extractPbpMeta`, magic `\0PBP`); **`.iso`** (plain ISO9660,
  `PSP_GAME/PARAM.SFO` + `PSP_GAME/ICON0.PNG` — `findIsoSfoAndIcon`: root → `PSP_GAME` subdir → entry; the shared
  `findDirEntry` works on any directory extent); **`.cso`** (compressed ISO — **most real PSP collections use it**, not
  raw `.iso`; the user's 38 are all CISO v1, 2 KiB blocks, `header_size` 0): `lib/launchers/shared/cso-reader.js` (moved
  out 2026-12-05 for PCSX2's `.cso`/`.zso`; it also reads maxcso's CSO v2 — [README](README.md#compressed-iso-cso--zso)).
  Both open through the shared `withDiscImageReader`, which tells them apart by the magic.
- **A homebrew `.pbp` has a title and an icon but no id:** its PARAM.SFO carries `TITLE` + the embedded `ICON0.PNG`
  (shown), but no `DISC_ID` — **or a borrowed one: PSPSDK's `mksfo` writes `UCJS10041` into every package** (2026-12-09: two
  such packages collapsed into one row and took a real game's playtime). `ppssppDiscId` applies PPSSPP's own rule
  (`LoadParamSFOFromPBP`): a `.pbp`'s `DISC_ID` counts only if `DISC_TOTAL ≠ 0`, or the prefix is not `NP`/`UL`/`UC`, or the
  third character is not one of `AEHIJKUX`, or `PSP_SYSTEM_VER` starts with `5`+; otherwise its id is the path hash (the file
  meta cache is at version 2 so an old cached id does not stick). PPSSPP's own id for it
  (`GenerateFakeID`) depends on whether the folder or the `EBOOT.PBP` was opened, and changed between 1.20 and master —
  not worth copying.
- **Recent:** `parsePlayTime` — `<DISC_ID> = <total seconds>,<last played unix s>` (live line:
  `ULES00789 = 274,1789401775`). A `.pbp` homebrew has no disc id, so it never shows in the recent strips.
- **Cover:** `ICON0.PNG` is a ready PNG but **embedded** (PBP offset / ISO-CSO filesystem), not addressable by
  `file://`, so `ensurePpssppCover` writes it into `covers/ppsspp/<id>.png` (synchronous per scanned entry, like Cemu).
- **Id:** `ppssppGameId(discId, filePath)` — the disc id (`ppssppDiscId`), else a `p:` path hash (a homebrew `.pbp`).
- **Details / filter data:** RetroArch's `Sony - PlayStation Portable.rdb` by the disc id (`ULUS10041` → `ULUS-10041`), when
  RetroArch's databases are on the machine (`lib/games/metadata/rdb-serial-metadata.js`; [../games-panel.md](../games-panel.md#details-view));
  genre for most games, a player count almost never.
- **Launch:** `flatpak run org.ppsspp.PPSSPP --fullscreen <discPath>` (the SDL frontend accepts a positional
  ISO/CSO/PBP and `--fullscreen`); no `meta`.
- **Type-check gotcha:** see [README.md](README.md#cross-cutting-lessons) (an evolving `let x = {}` and an explicit
  `@returns` give TS2322).
