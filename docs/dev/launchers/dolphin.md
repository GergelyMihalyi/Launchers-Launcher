# Dolphin (GameCube / Wii)

`lib/launchers/dolphin-library.js`; flatpak `org.DolphinEmu.dolphin-emu`. Recent: **launch-time recorded**
(`recentGames.dolphin`; `TimePlayed.ini` has only the total playtime, no timestamp). Network covers.

- **Own playtime** (2026-12-05, verified on the machine, Dolphin 2609b): `<configRoot>/TimePlayed.ini`, `[TimePlayed]` +
  `<Game ID> = 0x<16 hex digits>` in **milliseconds** (Dolphin's `TimePlayed.cpp`: `std::chrono::milliseconds`; the key goes
  through `Common::EscapeFileName` — a no-op for the 6-character disc ids). `parseTimePlayed` / `readTimePlayed` → the
  details' `nativePlay` (playtime only, `lastPlayedAt: null` — the details then show our own last launch). The machine:
  SMNP77 93 s vs. the launcher's 38 s (Dolphin also counts a game started from its own window).

- **ROM folders:** Dolphin's own `Dolphin.ini` `[General]` `ISOPath0..N` + `RecursiveISOPaths` (`readGameDirs` /
  `parseIsoPaths`). The flatpak also requests `filesystems=host:ro`; on the machine `ISOPath0` is already host-side
  (`/run/user/<uid>/doc/…`) and readable, but the in-sandbox `/run/flatpak/doc/…` form is handled defensively
  (`translateFlatpakDocPath`). **Gotcha:** a real empty-value line `ISOPath1 = ` made a lazy `.+?` capture a
  whitespace-only "value" — the fix is `.*` plus a separate `trim()` check.
- **Header readers** (`lib/launchers/dolphin-disc.js`, one row per extension in `DISC_META_READERS`; positional reads only).
  Three container layouts give the full title + ID, all verified on real files:
  - `.iso`/`.gcm`: the native disc header at the file start — Game ID 6 bytes @0, Wii magic `0x5D1C9EA3` @0x18 / GC magic
    `0xC2339F3D` @0x1C, title ≤ 64 bytes ASCII @0x20 (`parseDiscHeader`/`extractIsoDiscMeta`).
  - `.wbfs`: `WBFS` magic @0, `hd_sec_sz_s` exponent @8 → `hd_sector_size = 2^n` (512 here); the first disc's header is
    **byte-identical** at exactly that offset (`extractWbfsDiscMeta`).
  - `.rvz`/`.wia`: header 1 is 0x48 bytes (magic `RVZ\x01` / `WIA\x01` @0), header 2 starts with `disc_type` (1 = GC,
    2 = Wii), compression, level, chunk size, then `disc_header[0x80]` — the disc's first 0x80 bytes **uncompressed**, so the
    native header sits at **0x58** (`extractWiaDiscMeta`). Checked 2026-12-05 on `dolphin-tool convert` output (flatpak
    `--command=dolphin-tool`): a synthetic GC image to RVZ and WIA, and the real "SUPER MARIO GALAXY MORE" Wii ISO to RVZ —
    0x58.. was byte-identical to the ISO's first 0x60 bytes. (`dolphin-tool` refuses a `.wbfs` input for RVZ/ISO output:
    "DataSizeType::Accurate".)

  - `.gcz` (Dolphin's older zlib container): a 32-byte LE header (magic `0xB10BC001`, compressed size u64 @8, data size
    u64 @16, block size u32 @24, block count u32 @28), then u64 block pointers (top bit = stored), u32 hashes, and the blocks
    from `32 + count × 12`; only block 0 is inflated (`inflateSync` — zlib **with** its header) — `extractGczDiscMeta`.
    Checked 2026-12-05 on `dolphin-tool convert -f gcz` output (128 KiB blocks).
  - `.ciso` (the "compact ISO" of the USB loaders — not the PSP's CSO): a 0x8000-byte header (`CISO`, block size, a
    one-byte-per-block presence map) and the present blocks in order, so with block 0 present the disc header is at
    **0x8000** (`extractCisoDiscMeta`; from Dolphin's `CISOBlob`, no tool writes one — synthetic test only).

  **A `.wad` (WiiWare / channel package) gets a file-name title only** (no ID/cover); a broken header of any container
  falls back to the file name too. Real Wii U dumps mixed into the folder (`meta/meta.xml`, `content_platform: WUP`) are skipped automatically by the
  extension filter.
- **Cover:** Dolphin itself (with `UseGameCovers = True`, the default) downloads from GameTDB into
  `cache/dolphin-emu/GameCovers/<GameID>.png` (`flatpakCacheRoot`, `dolphinCacheRoot()`); `resolveDolphinCover`
  reads that **first** (self-healing, no network), otherwise `ensureDolphinCovers` fetches
  `https://art.gametdb.com/wii/cover/<region>/<GameID>.png` into the launcher's `covers/dolphin/` (region from the Game
  ID's 4th character, `gametdbRegion()`: `P→EN`, `E→US`, `J→JA`, `EN` fallback; GameCube discs also live under
  `wii/cover/`).
- **Id:** `dolphinGameId(gameId, filePath)` (Game ID, else a `p:` path hash).
- **Launch:** `flatpak run org.DolphinEmu.dolphin-emu -b -e <discPath> -C Dolphin.Display.Fullscreen=True`.
  `-b`/`--batch` ("run without the UI, requires `--exec`", verified in `--help`) is presumably Heroic's `--no-gui` model;
  Dolphin's CLI has **no** `--fullscreen`, `-C <System>.<Section>.<Key>=<Value>` is the generic config override.
  **Verified live** on the machines (2026-10-29 manual test round): a game started from the Games panel runs
  in fullscreen and the batch run ends with the game.
