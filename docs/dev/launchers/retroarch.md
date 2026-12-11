# RetroArch

`lib/launchers/retroarch-library.js`. The only source with a per-system **drill-down**.

- **Playlist-based, no ROM-folder walk:** RetroArch (flatpak `org.libretro.RetroArch`, config
  `retroarchConfigRoot()` = `~/.var/app/org.libretro.RetroArch/config/retroarch/`) maintains its own scanned
  playlists per system (`playlists/<System>.lpl`, `items[].path`/`label`, `core_path: "DETECT"`).
  `listPlaylistFiles()` takes only **files with `.lpl`** (the folder also holds `logs`/`builtin`
  subfolders). The playlists' `default_core_path` is empty on the test machine and unusable.
- **Size gotcha:** ~15 700 items in total (NES alone 5000+). `findSystemCounts()` gives per-system totals only
  (`countPlaylistItems` = a `/"path"\s*:/g` match count **without `JSON.parse`**); the full list
  (`findGamesForSystem()`, sorted by `label` with the Hungarian collator, numeric, base sensitivity — the
  `.lpl` order is roughly reversed alphabetical with anomalies, and letter jump needs a sorted list) is fetched
  only when the user enters a system and shown as a cover grid. `findAllGames(root)` (worker, TTL-cached) feeds
  the ALL view ([../games-panel.md](../games-panel.md#all-view-and-the-retroarch-rom-set)).
- **A `.lpl` over `MAX_PLAYLIST_BYTES` (64 MB) is skipped unread** (an empty list for that system; the history reader
  skips it too). The biggest real one, NES, is a few MB; on a broken or foreign huge file the synchronous `JSON.parse`
  would block the main event loop (the [melonDS](melonds.md) lesson). A hand-written streaming parser was rejected:
  `label`/`path` need correct JSON escape handling.
- **Malformed items are skipped, not fatal:** `isPlaylistItem` keeps only objects with a string `path`. Before, one
  non-object or path-less item threw a TypeError and dropped the whole system.
- **Covers:** `resolveRetroarchThumbnail(root, system, label)` →
  `thumbnails/<System>/Named_Boxarts/<label>.png` (`retroarchThumbnailLabel` replaces `& * / : \ ` < > ? |` with
  `_`); `findGamesForSystem` fills `cover` from the local disk (no network). Missing ones are downloaded
  ([Thumbnail sources](#thumbnail-sources)) into RetroArch's **own** `thumbnails/` folder (so the RetroArch UI sees them
  too and the resolver finds them synchronously next time), lazily and windowed
  (`ensure-retroarch-game-covers`, `{ system, labels }`, built on `ensureRecentThumbnails`; main adds each label's ROM path from the
  TTL-cached system list — the picture may be listed under the file name), or all at once from the launcher menu
  ([Download every missing cover](#download-every-missing-cover)).
- **Launch:** `flatpak run org.libretro.RetroArch -L <core> <rom>` (`retroarchGameArgs`); fits the `launch-app`
  model unchanged. The core (`lib/launchers/retroarch-cores.js`): `SYSTEM_CORES` (system name → core file) + `corePathForSystem()` (returns a path
  only if the file really exists) — the table is the intersection of the flatpak's
  `share/libretro/info/*.info` (`display_name`/`systemname`/`supported_extensions`) and the actually installed
  `cores/*.so`, not guesswork. "Sony - PlayStation Portable" has no entry (no PSP core installed; PSP is the
  PPSSPP launcher's job). **Fallback** (`installedCoreForSystem`): any installed core — in `cores/` **and a distro's system libretro
  folders** (`SYSTEM_CORE_DIRS`; a native install has no `cores/`) — whose `.info` names the system in its `database` line **or as its
  `display_name` without the variant** (the system a *Continue* entry of a ROM in no playlist gets: Mesen → "Nintendo - NES / Famicom";
  both were "no core" until the 2026-12-09 review).
- **Recent (derived):** RetroArch's own history + its runtime logs' times, `lib/launchers/retroarch-recent.js` — [Recently played](#recently-played).
- **Usage counter:** every RetroArch launch shares the single `retroarch-game` usage id (not per ROM) — the details view's playtime
  comes from RetroArch's own runtime logs instead ([Own playtime bookkeeping](#own-playtime-bookkeeping)).
- **Per-game launch options** key: `retroarch-rom:<ROM path>` ([../launching.md](../launching.md#per-game-launch-options)).

## Recently played

`lib/launchers/retroarch-recent.js` `findRecentlyPlayed(root, max)` (max = the strip's `MAX_RECENT`, 12): the ORDER is
`lib/launchers/retroarch-history.js` `readHistoryEntries` — `playlists/builtin/content_history.lpl` (RetroArch's own history;
also catches ROMs started from RetroArch's UI), `key: retroarch:<system>:<label>`, `params: { system, path }` — and the TIMES
come from the runtime logs, because **the history has no per-item time** (measured 2026-12-08: the items carry only `path`,
`label`, `core_path`, `core_name`, `crc32`, `db_name`).

- **Time = the `.lrtl` `last_played`** of the ROM (`readLastPlayedSync`, [Own playtime bookkeeping](#own-playtime-bookkeeping):
  the newest over the core folders + the aggregated log; one `readdir` per log folder, only the history's names read — ~2 ms
  cold on the machine). It is written at the session's END; sessions do not overlap, so the order holds.
- **The top entry is at least the history's mtime** — RetroArch rewrites the file when it launches a ROM that was not on top,
  so a session still running (no log yet) is placed right.
- **RetroArch's order wins** (`historyTimes`, pure): walking up from the oldest, every entry is newer than the one below it — a
  stale log (a session that did not end cleanly) is lifted 1 ms above the older entry.
- **No log** (the runtime log switches are off by default): the entry sits 1 ms above the next older entry — below every game
  of another launcher played since; with nothing known below it, at the very end of the merged list (1, 2 … ms epoch), so it only
  fills free slots. Such an entry carries **`timeEstimated: true`**: its time is only its place, so the sidebar's info block
  does not show it as "last played" (`sbGameInfoHtml`); our own fresher launch (`withOwnLaunchTimes`) is a real time and drops
  the flag. Without any log only the top entry has a real time (the mtime).

Before 2026-12-09 every entry got the mtime minus `i` s, so all of them looked "just played" and the list was capped at 3. On
the machine all 12 history entries have a log (verified 2026-12-09: Tekken 3 moved from "today" to 2026-02-21). Not built on
`buildRecentEntries` — the order is RetroArch's, not a sort by time.

**RetroArch does not rewrite the history when the launched ROM is already on top** (seen on the machine 2026-12-08: Home Alone
launched four times in a day, the `.lpl` mtime stayed at the day before) — so the top entry kept its old time, and a game of another
launcher played in between stayed ahead of it in "Continue". The fix is the same floor as for the other derived sources
(`withOwnLaunchTimes`, `lib/recent/usage.js`): the RetroArch launch books its ROM path into the shared `retroarch-game` usage entry
(`path`, via `spawnGame`'s `extra.romPath`), and the history entry with that `params.path` gets the launch time if it is fresher. Only
the latest launch carries a path — enough, because any other ROM's launch does rewrite the history. **Verified on the machine
2026-12-08.**

**`label` and `db_name` are empty strings** for content RetroArch did not name: no CRC match in its database, **and every
command-line launch — i.e. every game launched from this launcher** (verified 2026-12-05: `American Gladiators (USA)`, in
the SNES playlist with its CRC, came into the history unnamed). Resolution, in order (`parseContentHistory`, pure, with an
injected `findEntry`):

1. **The ROM's own entry in the scanned playlists, by `path`** (`createPlaylistLookup` — one per history read) → the exact system +
   label = the Games panel's key (favorites / hidden match) and the local cover. The core's systems are read first (`systemsForCore`
   of `core_path`'s file name in `SYSTEM_CORES`, then the `core_name` guess), then the rest; ~4 ms for the SNES playlist,
   remembered per path until a playlist changes (names + mtimes + sizes), a miss too. One read lists + stats the playlists once and
   parses each at most once into a path → label map (2026-12-09 — every unlabeled item, i.e. all of this launcher's launches, used
   to list, stat and parse them again).
2. In no playlist: `labelFromPath` (file name without extension — **the member's** for a zipped ROM) and the system of the
   core: its ONE system in `SYSTEM_CORES`, otherwise `systemFromCoreName(core_name)` (the variant cut off). **The core's
   display name is not always a database name** (`Nintendo - SNES / SFC (Beetle Supafaust)`) and may hold a `/` — such a
   system never becomes a folder (`isSystemDirName`: `resolveRetroarchThumbnail` / `ensureRecentThumbnails` skip it; it once
   created a nested `thumbnails/Nintendo - SNES / SFC/` tree). A multi-system core (Genesis Plus GX) may still guess wrong
   → no cover (no worse than an empty field); the name is right.

The missing-cover download for the recent list is fire-and-forget after the synchronous list returns (one run at a time
`retroThumbFetchInFlight`; the 30 s derived TTL throttles 404 repeats); on new files `usage.invalidateDerivedRecent()` +
`running-changed`.

## Own playtime bookkeeping

`lib/launchers/retroarch-runtime-log.js` `readRetroarchPlaytime(root, romPath)` = the `retroarch` row of `NATIVE_PLAY`
(`lib/games/game-info-service.js`): the details overlay and the sidebar's games view show RetroArch's **own** per-ROM playtime + last session
(the launcher's `usage` counter is shared by every ROM). RetroArch writes the logs for every session, a command-line launch from the
launcher included, **only with its *Settings → Saving → Save Runtime Log (Per Core)* switch** (`content_runtime_log`) or the *(Aggregate)* one
(`content_runtime_log_aggregate`) — both off by default; on the user's machine the per-core one is on (2026-12-06: 9 logs in 4 core folders).
- **Place:** `runtime_log_directory` of `retroarch.cfg`, `default` → `<playlist_directory>/logs`; per core `<logs>/<core name>/<ROM
  name>.lrtl` (the core folder = the core info's `corename`: `Genesis Plus GX`, `Beetle PSX HW`, `Mesen`), aggregated `<logs>/<ROM
  name>.lrtl`. **The ROM name = the file name without its extension, for `<archive>.zip#<member>` the member's** (`labelFromPath` of
  retroarch-history.js) — not the playlist label (`Addams Family, The.bin` → `Addams Family, The.lrtl`, label `Addams Family, The
  (USA, Europe)`).
- **Format** (measured): JSON, `runtime: "H:MM:SS"` (hours unbounded), `last_played: "YYYY-MM-DD HH:MM:SS"` **in local time**,
  `play_count`, `state_slot` — all strings.
- **Combining:** every core folder is looked in and the per-core times are **summed** (the same ROM name under two cores = played with
  both); the aggregated log holds the same sessions once more when both switches are on → `max(per-core sum, aggregated)`. A file name
  shared by two systems' ROMs (`Tetris.gb` / `Tetris.nes`) adds up — just like RetroArch's own aggregated log. Last played = the newest.
- Read on every details open (async, ~1–6 ms on the machine: one `readdir` + one read per core folder), no cache. The recently
  played list reads the same logs for its times, synchronously like the history read it joins (`readLastPlayedSync`,
  [Recently played](#recently-played)).

## ROMs inside archives

A zipped ROM's playlist `path` is **`<archive>.zip#<member>`** — not a file on disk (measured 2026-12-05 on the user's
machine: 3 505 of the 4 507 SNES items; the clean No-Intro set is all zips). The delimiter rule is libretro-common's
`path_get_archive_delim`: the FIRST `#` directly after `.zip` / `.7z` / `.apk` (case ignored) — any other `#` belongs to
a file name. `lib/launchers/shared/libretro-archive-path.js` `splitArchivePath(path)` → `{ file, member }`; **every
existence check / `stat` / file-name use of a RetroArch path goes through it**: the pre-launch ROM check
(`launchRetroarchGame` checks the archive, RetroArch still gets the whole path — its own menu launches it the same way),
the details view's file row (`game-details.js` `fileInfo`: the archive's size), the screenshot names
(`emulator-screenshots.js`), the duplicate keeper's file stems (`rom-variants.js` `romFileStems`) and the history's
name fallback (`retroarch-history.js` `labelFromPath`). Regression
(2026-09-24 → 2026-12-05): a plain `fs.existsSync` on the whole path rejected every zipped ROM with "File not found".

## Thumbnail sources

`lib/launchers/shared/libretro-thumbs.js` `fetchLibretroThumbnail({ download, system, label, names?, mirrorOnly?, kind, dest })` — RetroArch's boxarts
(`ensureRecentThumbnails`) and DuckStation's covers. **`Named_Snaps` / `Named_Titles` are not used** (until 2026-12-05 the snap was the
details' landscape `hero`): they are in-game pictures, not cover art — a RetroArch game has no `hero`, the sidebar's selected tile
and backdrop keep the portrait boxart (user decision 2026-12-05).

- **The server first:** `https://thumbnails.libretro.com/<System>/<kind>/<label>.png` (`libretroThumbnailUrl`, each segment
  `encodeURIComponent`-ed; the label through RetroArch's file-name rule). **On 2026-12-05 it answered 404 for every picture**
  (the mirror had them all) — it is still tried first (RetroArch itself uses it); its 404 lands in the 7-day miss cache, so
  afterwards only the mirror is asked.
- **The GitHub mirror second:** `https://raw.githubusercontent.com/libretro-thumbnails/<System with _ for spaces>/master/<kind>/<name>.png`
  (one repo per system, branch `master` — checked with `git ls-remote` for all of the user's systems). `MAME 2003-Plus` has no
  repo of its own: `LIBRETRO_REPO_ALIASES` maps it to `MAME` (328 of its 469 games there, 2026-12-06; `libretroRepoName`).
- **Git symlinks:** ~6% of the mirror's PlayStation boxarts (551 of 9537) are symlinks, mostly a multi-disc game's
  `(Disc 2).png` → the shared picture. Raw GitHub serves a symlink as a **short text file holding its target path** (HTTP 200,
  `text/plain`) — `inspectThumbnailFile` recognises it (≤ 512 bytes, one line, `.png`/`.jpg`), and the target is fetched once,
  resolved inside the repo (a `..` above it is refused).
- **Only a picture is kept:** whatever arrives must start like a PNG/JPEG, else the file is removed and the next source tried.
- The old miss-cache entries of the server URLs need no clearing: the mirror URLs are new keys.

### The remote name: the repo's listing

**The label is often not the repo's file name.** RetroArch names a ROM from its database, and for some systems that label carries a
publisher tag the repo does not have: NES `1942 (Japan, USA) (Capcom)` vs. the repo's No-Intro `1942 (Japan, USA) (En)` — the ROM's own
file name. Measured on the user's playlists (2026-12-06), games with a picture by label / + by ROM file name / + by short name / none:
NES 240 / +1 779 / +710 / 104 of 2 833, SNES 3 051 / +171 / +169 / 120 of 3 511, Mega Drive 1 417 / +143 / +143 / 140 of 1 843,
N64 477 / 0 / +7 / 1 of 485. The rest is hacks, pirate and unlicensed carts the repo has no picture for.

- `lib/launchers/shared/libretro-thumb-index.js` fetches **one listing per repo** from the GitHub API:
  `GET api.github.com/repos/libretro-thumbnails/<repo>/git/trees/master:Named_Boxarts` (one folder, not the recursive tree — NES:
  13 896 files, 4.3 MB JSON, not truncated). **Without a `User-Agent` the API answers 403** (`lib/net.js` `opts.headers`);
  unauthenticated it allows 60 requests an hour. Only the names + sizes are stored, `covers/libretro-index/<repo>.json` (~1 MB for
  NES), for 30 days; "Clear cache" empties it with the covers. A 404 is stored as an empty listing (no repo → nothing is requested);
  a failed request (403 / 429 / network) is not repeated for 15 minutes, an older stored listing is used meanwhile — kept in
  memory for those 15 minutes (re-reading and re-indexing the 1 MB NES listing per cover cost ≈ 12 ms of main-process time each).
- `lib/launchers/shared/libretro-thumb-match.js` `pickThumbName` (pure): the cleaned label → the ROM's file name (the member of a
  `.zip#member` path, `romFileStem`) → the **short name** (all `(…)` / `[…]` tags off, case-folded). Several pictures share a
  short name → the most tags shared with the ROM's name (its own region / revision), no beta / proto / hack / pirate / `[…]` flag unless
  the ROM is one, then USA › World › Europe › Japan, then the shortest. **The repo mixes two naming schemes:** No-Intro names are stored
  cleaned (`Wizards _ Warriors (USA)`), TOSEC-style ones raw (`Metal Mech - Man & Machine (1991-03)(Jaleco)(US)`) — so the short key
  gets RetroArch's cleanup on both sides, and a listed name goes into the URL **as listed** (never through the cleanup again).
- **The base game, last** (2026-12-07; only when the three steps above found nothing — the game has no picture of its own): a hack's
  base game named in the tag after its `[h…]` flag (`Super Purin Bros. (Yuifa) (Japan)[h][Super Mario Bros.]`; a dump note there —
  `[h][enlarged rom]`, `[h][iNES title]`, `[h][p]` — starts lower-case or is a single flag, never a game; a trailing `Eu` / `no title`
  and the part after a comma are dropped), then the title without a revision / version **written into it** (GoodTools-style dumps:
  `Star Fox Rev 0 (Nintendo) (USA) (Alt 1)` → `Star Fox (USA)`, `Sonic the Hedgehog Rev 0 (EU-US)[h8]`, `Bible Adventures v5.0`). The
  label's own tags rank the original's pictures as above (a hack takes the clean picture, not another hack's). Measured on the machine:
  82 of the coverless games got a picture — NES 64 of 104 (63 Super Mario Bros. hacks + Bokosuka Wars), SNES 2 of 113, Mega Drive
  16 of 134 (Sonic / Simpsons / Alien 3 … hacks). **Deliberately not:** the title before ` - ` (`Mr. Nutz - Hoppin' Mad` → `Mr. Nutz`,
  `Spider-Man - The Animated Series` → `Spider-Man`: a sequel / another game) and the repo's only `<title> - <subtitle>` (`Coded Arms` →
  `Coded Arms - Contagion`, the sequel) — on the machine 3 of 9 and 1 of 4 of their matches were another game. What still has no
  picture (2026-12-07: Nintendo 154 of 220) is PD homebrew, pirate multicarts, prototypes and unlicensed carts the repo has nothing for
  under any name; ~69 of them have a title screen (`Named_Titles`), deliberately unused (see above).
- `ensureRecentThumbnails(root, entries, { download, thumbIndex })` asks `thumbIndex.namesFor(system, { label, romPath })`: a name
  from the listing is downloaded **from the mirror only** (the listing is the mirror's; the server would add a 404 per game), a game the
  listing has no picture for is **not requested at all**; without a listing (API out of reach) the label and the ROM file name are
  tried blindly. The picture is saved under the **label** either way — that is the name RetroArch looks for. `main.js` wraps
  `ensureRetroarchThumbnails` once with the shared `thumbIndex`, so the lazy grid, the quick-launch bar and the bulk download use it.

## Download every missing cover

The RetroArch launcher menu's **"Download missing covers ▸"** page (`renderer/home/card-menu-covers.js`, page `'covers'` of
`card-menu.js`) — the lazy download only fetches the ±24 games around the focus, so a system browsed only partly keeps its gaps.

- **Plan** (`get-retroarch-cover-plan`): per system the distinct labels of the `retroAll` worker scan and those without a file in
  `thumbnails/<System>/Named_Boxarts/` (one `readdir` per system, no network) + the `coverDownload` switch + the job state.
- **Estimate** (`estimate-retroarch-covers`, one system at a time while the page is open): how many of the missing ones the listing
  has, and their size (the listing's sizes; a symlink counts with the average). The pictures are big scans: **~0.3–0.5 MB on average**
  (NES ~1.4 GB for its ~2 700 available covers, the user's five big systems ~3.5 GB) — hence per system, with the size shown first.
- **Job** (`lib/games/retroarch-cover-bulk.js`, `start-retroarch-covers` with a system or `null` = every system with gaps,
  `cancel-retroarch-covers`): one system at a time, 4 files in parallel, only names the listing holds, through the shared miss-cached
  download. Its state (`{ current: { system, done, total, got }, queue, finished: { seq, system, got, total, outcome } }`) is pushed on
  `retroarch-covers-state` at most every 400 ms; the renderer toasts each finished run once (`seq`). It keeps running with the menu
  closed. Without a listing the system ends as `noListing` (no blind tries: thousands of 404s). After a system with new pictures the
  `retroSystems` / `retroAll` caches are invalidated so the lists show them.
- The `coverDownload` switch off → the page says so and `start` does nothing.

## Duplicates and variants

Real collections hold the same game many times (measured 2026-12-05 on the user's machine: **15 688 playlist
items, 9 808 distinct labels, ~7 300 titles** — SNES 4 507 → 3 511 → 2 255, Game Gear 526 → 263 because two
folders are byte-identical copies). Two kinds, two layers, both in `lib/launchers/shared/rom-variants.js` (pure)
and applied by `lib/games/retroarch-lists.js` on the way OUT of the IPC (the scans stay raw and TTL-cached):

1. **The same ROM in several folders — always merged.** RetroArch names a ROM from its own database by
   **content** (CRC), so every copy has the same `label` (even renamed ones: `Supercomminution.sfc` is
   `Teenage Mutant Ninja Turtles IV - Turtles in Time (USA)`). `collapseSameLabel` keeps one per label: the
   copy carrying a per-ROM setting (`retroarch-rom:<path>` keys of `gameLaunchOptions` / `frameGenGames` /
   `mangohudGames`), then the file named like the label (the clean No-Intro collection), then the first. Nothing
   is lost: favorites, hidden games and playtime were already keyed by `retroarch:<system>:<label>`.
2. **The variants of a title — one entry while `retroOneVariant` is on (default).** `parseRomLabel` takes
   only the **known** tags off the title (region, language, `Rev`/`vX`, Beta/Proto/Sample/Demo, Alt,
   Virtual Console-type re-releases, dates, GoodTools `[b]`/`[h]`/`[p]`/`[t]`/`[a]` flags, `[T-En]`
   translations); an **unknown parenthesis stays in the group key** — a publisher (`Willow (Capcom)`,
   `Tetris (Tengen)` ≠ `Tetris (Nintendo)`), `(Disc 1)`, MAME's `(set 1)` — so two different games never
   merge (MAME practically stays as it is). The NES database writes the revision into the title
   (`… Rev PRG0 (Nintendo) (Europe)`) — handled. The representative (`compareVariants`): released before
   prerelease before hack/pirate before bad dump → **USA, World, Europe/UK/Australia/Canada, other European,
   Brazil…, Japan, Asia** (user decision 2026-12-05: USA first — the PAL versions run at 50 Hz) → English
   (an English fan translation beats the Japanese original of a Japan-only game) → original before
   re-release / alternate dump → newest revision. **A pinned / collected variant is the representative**
   (`retroPreferences`: `favoriteGames` + `gameCollections`, read fresh on every call; the memo key carries
   their signature). The representative carries **all** members in `variants` (best first) → the details
   view's "Versions" row ([../games-panel.md](../games-panel.md#versions-of-a-retroarch-game)).
   Deliberately not merged: two naming styles of one title (`Super Mario World (USA)` vs the hack database's
   `Super Mario World (Nintendo) (USA)[h258]`) — the unknown `(Nintendo)` keeps them apart.

The counts follow the lists: `findSystemCounts(root, { grouped })` extracts the labels with a regex
(`playlistLabels`, still no `JSON.parse` of the file) and counts with `countRomEntries` — the same keys, so
the summary rows and the sidebar tiles show exactly what the panel lists. The switch lives in the RetroArch
launcher's card menu ("One entry per game", [../renderer/home.md](../renderer/home.md)); its
`pref-changed` push refreshes the tiles' counts (`homeView.refreshGameCounts()`), the panel picks the new
set up on its next open (`retroSetSignature` hashes the labels, so a changed representative is not dropped
as "unchanged"). The launcher itself never deletes or moves a ROM — removing the surplus files is a separate
command-line tool, see the next section.

## Removing duplicate files

`npm run rom-dedupe` (`tools/rom-dedupe/`, built 2026-12-06, public) — **outside the kiosk**, run from a terminal.
Without options it only reports; `--move <dir>` moves the surplus copies into a quarantine folder (never
deletes) and takes their entries out of the playlists, `--restore <run>` undoes a run. The other options
(`--list`, `--system`, `--only`, `--prefer`, `--yes`, `--retroarch`) are in `--help`.

**The playlist CRC only picks the candidates** (the files sharing a system + CRC with another file); before
anything moves, the file's content is checked on disk (`rom-identity.js`): a zip by its members' stored CRC-32 +
size (Central Directory only, `zip-reader.js` gives `crc32` since 2026-12-06), any other file by its own
streamed CRC-32 + size. Two files are copies when these signatures are equal (a single-member zip equals the
bare ROM) and their systems are the same; an entry whose CRC no longer matches its file is "stale" and stays. **Two paths of
ONE file** (a symlinked / bind-mounted ROM folder — same `dev:ino`) are no copies: only the first path joins the group, and that
path **never moves** even when a third, real copy stays (the rename would take the twin path along, whose playlist entry would then
point at nothing — review 2026-12-09); `quarantineFile` checks the keeper again after the move (a path the plan missed would take
it along — the move is undone).
Measured on the user's machine (2026-12-06): the playlist's CRC of a `<zip>#<member>` entry is the
**member's**, of a bare `.zip` entry (MAME sets) the **whole file's** — so a MAME zip is only matched with
its byte-identical twin (`whole`), never with another set that happens to share the first ROM chip.

Never touched: entries with a `|serial` instead of a `|crc` (PS1 / PSP), disc sheets (`.cue` / `.gdi` /
`.m3u` …) and the track files (`.bin` / `.iso` …) in a folder that holds a sheet, **every file an `.m3u` of a ROM folder lists**
(multi-disk `.adf` / `.d64` / `.dsk` …: not track extensions, so before 2026-12-09 they moved and left the m3u empty), anything in a `bios`
folder or RetroArch's `system_directory` (`bios/sk.bin`, the Super Game Boy sat in a game playlist), 7z /
ZIP64.

**The copy that stays** (`KEEPER_RULES`, the first difference decides): has a save file (a `.srm` /
`.state*` … named like the archive or the member in RetroArch's `savefile_directory` /
`savestate_directory` or right next to the ROM — the user's Game Gear folders hold `.srm` files) → has a
launcher per-ROM setting (`retroarch-rom:<path>`) → in RetroArch's history / favorites → outside `--only`
→ under a `--prefer` folder → **its folder has more ROMs of its own** (user decision 2026-12-06: a mirrored
folder is emptied as a whole, not split) → named like the game → shorter path.

Moving: `--move` refuses a folder inside a ROM folder of the playlists or the launcher's `romRoot` (a rescan
would add the copies back) and runs only while RetroArch is closed (it rewrites its playlists when it quits).
Each file goes to `<dir>/run-<date>/<its absolute path>` (`rename`; across file systems copy + size check +
delete — a delete that fails, e.g. a read-only share, removes the copy again); every move is one `manifest.jsonl` line at once, so
an interrupted run (Ctrl+C stops after the current file — **the loop yields once per file**: the moves are synchronous, and without
a turn of the event loop the `SIGINT` listener never ran) can still be restored. Then the moved files' entries are taken out of the playlists (user
decision 2026-12-06: the tool does it, not RetroArch's *Clean Playlist*), the originals kept under
`<run>/playlists-before/`; `--restore` moves the files back and puts the entries back at their old positions.
First run on the machine (report only, 2026-12-06): 5 804 surplus copies, 4.7 GB, 2.5 minutes over NFS.

## Details metadata

The details view's genre / developer / year / **max. players** (+ a description where the database has one) of a RetroArch game come from
**RetroArch's own content database** — the libretro-database `.rdb` files RetroArch scans the playlists with (user decision 2026-12-05,
instead of the backlog's download: they are already on every machine with scanned playlists). **Local files only: no network, no
`coverDownload` switch** (like Steam's own caches). `lib/games/metadata/retroarch-metadata.js` (where the files are + the index store)
+ `lib/games/metadata/retroarch-meta-index.js` (the playlist × database join, the scan worker's job) + the format reader
`lib/launchers/shared/libretro-rdb.js`.

- **Where the files are** (`retroarchRdbDirs`, the first folder holding `<System>.rdb` wins): `retroarch.cfg` `content_database_path` →
  `<config>/database/rdb` (the online updater's default) → the flatpak's built-in folder → `/usr/share/libretro/database/rdb`. **A
  flatpak's `/app/…` path is mapped to the app's files on the host**: `<installation>/app/org.libretro.RetroArch/current/active/files/…`,
  user installation first, then `/var/lib/flatpak` (`current/active` follows an update; the file's size/mtime change then). On the
  machine (2026-12-05): the flatpak's cfg says `/app/share/libretro/database/rdb` — 145 files, 173 MB; `<config>/database/rdb` is empty.
- **The format** (`parseRdb`): `RARCHDB` + a padding byte, a big-endian u64 offset of the `{ count }` metadata map, then the records as
  MessagePack maps up to a nil. Fields seen: `name`, `description`, `genre`, `developer`, `publisher`, `users`, `releaseyear`,
  `releasemonth`, `franchise`, `region`, `serial` (often binary), `rom_name`, `size`, `crc`/`md5`/`sha1` (binary), `esrb_rating`. All 145
  files parsed completely (752 037 records, every count matches the file's own); NES (30 298 rows, 6 MB) ~70 ms in Node.
- **The join** (`indexRetroarchPlaylist` → `joinPlaylistWithRdb` of `retroarch-meta-index.js`, in the scan worker: `SCAN_SOURCES.retroarchMeta`): every playlist item
  carries `crc32` = `<CRC>|crc`, or `<serial>|serial` on the disc systems (PS1/PSP); `00000000|crc` = RetroArch did not identify it.
  A field comes from the first row that has it, in this order: **all** rows of the item's CRC / serial (a dump often has a bare row — only
  the name — AND a full one), the rows named like the label, the rows named like those, then **the other versions of the same title**
  (`parseRomLabel(…).key` of `rom-variants.js`, best first by `compareVariants` — USA, released before prototype) of the label AND of the
  matched rows' names. That last step matters: **the NES playlists on the machine were scanned with an older database** — labels like
  `Xevious (Namco) (Japan)` (publisher in parentheses); today the same CRC's row is `Xevious (Japan)` with only a year, and the genre /
  developer / players sit on the `Xevious (Japan) (En)` row (another dump). An unknown parenthesis stays in the title key, so a
  `Tetris (Tengen)` never borrows `Tetris (Nintendo)`'s data. A `description` that only repeats the name (most cartridge databases do) is
  dropped; `genre` is split on ` / ` (`Adventure / Point & Click`), `N/A` dropped; developer = `developer`, else `publisher`.
- **The index**: `covers/retroarch-meta/<System>.json` = `{ version, lplSig, rdbPath, rdbSig, entries: { <label>: meta | null } }` —
  keyed by the **playlist label**, which every copy of a ROM, the collapsed entry, a switched-to version, a favorite and a recent entry
  all carry (the provider gets it as `name`). Built in the background after the startup warmup (`refreshGameMetadata`, before
  GameTDB), rebuilt only when the playlist's or the database file's size/mtime changed; a label the index lacks → one background
  re-index of its system per run. The details view only reads the index (≤ 4 systems kept in memory). On the machine: all 12 systems
  ~0.7 s, ~1 MB of index in total.
- **Coverage on the machine** (2026-12-05, per distinct label): SNES 3 449 / 3 511 genre, Mega Drive 1 793 / 1 843, N64 483 / 485, Game
  Gear / Master System / SG-1000 ~100%, NES 2 049 / 2 833 (year 2 622) — before the title fallback the NES had genres for ~0. MAME
  2003-Plus: developer (the manufacturer) only. Descriptions: PlayStation (all 9), 74 Mega Drive games, practically none elsewhere.
- **"Max. players"** is the database's `users`: the most players at once. It does not tell turns from simultaneous play (Super Mario
  Bros. and Contra are both 2) nor co-op from versus, and 3+ often needed a multitap on the original console (Secret of Mana 3, Super
  Bomberman 4). Shown in the details facts only, labelled "Max. players" (user decision 2026-12-05), not on the sidebar card.
