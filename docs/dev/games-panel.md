# The Games panel and "recently played"

Code: `renderer/games-panel/*` (UI), `lib/games/game-loaders.js` (the source table + warmup), `lib/ipc/games-ipc.js`, `recent-ipc.js`, `game-details-ipc.js`, `game-collections-ipc.js`, `game-sources-ipc.js`
(IPC, wired together by `registerGamesDomainIpc`), `lib/games/*`, `lib/recent/*`, `lib/scan/*`.
Per-emulator library details are in [launchers/](launchers/README.md); the config keys involved are
in [config-keys.md](config-keys.md#games).

## Contents

- [Data flow and the single source table](#data-flow-and-the-single-source-table)
- [Warm-up and caches](#warm-up-and-caches)
- [Covers](#covers)
- [Where a picture comes from](#where-a-picture-comes-from)
- [Recently played and favorites](#recently-played-and-favorites)
- [Game collections](#game-collections)
- [The panel UI](#the-panel-ui)
- [ALL view and the RetroArch ROM set](#all-view-and-the-retroarch-rom-set)
- [Search](#search)
- [Filters (platform, genre, players, not played yet)](#filters-platform-genre-players-not-played-yet)
- [Filter popup, view/sort modes, hidden, NEW](#filter-popup-viewsort-modes-hidden-new)
- [Details view](#details-view)
- [Versions of a RetroArch game](#versions-of-a-retroarch-game)
- [Cover badges](#cover-badges)
- [Playtime reminder, place memory](#playtime-reminder-place-memory)
- [Steam and Heroic launch notes](#steam-and-heroic-launch-notes)

## Data flow and the single source table

**`GAME_LOADERS` in `lib/games/game-loaders.js` is the single place of every source** (for emulators it is
built from the descriptor in `lib/launchers/emulator-sources/`). The `list-*` handlers *and* the
warm-up call the **same thunks** — `createTtlCache` keys on the JSON of the arguments, so a separately
built argument list would silently leave a cold cache. A new source = one line in `GAME_LOADERS` + one
in `GAME_WARMUP_ORDER` (a registry emulator's list handler comes from the registry by itself: `gameListHandler` in
`lib/games/emulator-lists.js`, which gets `GAME_LOADERS` as its `loaders`); the table consistency test
`test/contracts/launcher-tables.test.js` reports which table was missed.

- Handlers: `list-games` (Steam + Heroic + Lutris merged by `lib/games/games-list.js`
  `combineGamesList` — ids `steam:<appid>`, `heroic:<runner>:<appName>`, `lutris:<id>`, the renderer
  decides the launch IPC from them; every row carries `cover: <abs path>|null`; **async** because of
  the Lutris CLI), `list-retroarch-systems` (per-system counts), `list-retroarch-games`,
  `list-retroarch-all-games`, and the shared **`list-emulator-games { source }`** /
  `ensure-emulator-covers { source, ids }` for every registry emulator (the `source` is whitelisted against the registry; a new
  emulator needs **no new channel**). Every game launch is ONE channel, `launch-game { kind, name, … }` (`launch-ipc.js`):
  `GAME_LAUNCHES` routes `steam` / `heroic` / `retroarch` / `lutris` / `custom` to their handlers, any other kind goes to the
  registry emulator launch as its `source` (unknown → `err.unknownGameSource`).
- `recent-ipc.js`: favorites, the recently played list (`get-continue-games`), usage stats, the sort data, the launch options;
  `game-details-ipc.js`: `get-game-details`, `get-game-facets`, the manual cover / background — its services (the `NATIVE_PLAY`
  table, the metadata providers with their worker jobs, the details, the facets) are built by `lib/games/game-info-service.js`;
  `game-sources-ipc.js`: custom ROM sources, melonDS folders, `browse-dir`; `retroarch-covers-ipc.js`: the RetroArch launcher menu's bulk cover download
  ([launchers/retroarch.md](launchers/retroarch.md#download-every-missing-cover)). After a source is edited
  it calls `invalidateGameSource(id)`; `loadGames(id)` is handed out so game-details-ipc can read native
  playtime from the same loaders (and the metadata refresh its rows). **`loadGames` is always a Promise** (`async`): the modules'
  own cached loader (RecompLauncher; RPCS3's until it became a worker scan) returns its list synchronously, and a `.catch` chained on
  that killed the RPCS3 GameTDB index (`loadRows(...).catch is not a function`, from 2026-12-02 to 2026-12-03).
- `refresh-games` (the manual Refresh, Start/Options in the panel) = `run('manual', { invalidate: true })`
  for every source; the promise resolves after the full rescan, then derived recent is invalidated and
  `running-changed` is pushed.

## Warm-up and caches

`lib/games/games-warmup.js` `createGamesWarmup({ steps, … })` pre-heats the TTL caches so the first
panel open is instant. Steps run in order with a `gapMs` pause (scans were synchronous I/O in the main
process — cold melonDS ~1.7 s); the `async` step (Lutris CLI) starts first and is awaited last; one
step's failure does not stop the rest; no concurrent runs (an `invalidate: true` request during a run
books an extra round, requests union, `true` swallows ids); with `invalidate`, each step does
`invalidate()` + `run()` in the same tick (no "empty cache" window). Heavy sources (melonDS, PPSSPP,
DuckStation, RetroArch ALL) are scanned in a child process ([infrastructure.md](infrastructure.md#scan-child-processes)),
so the old "cold scan blocks the main process" limit is gone. No network is used in warm-up.

Triggers: `did-finish-load` + 2 s; the return from a game/app (+1.5 s) — **targeted**:
`warmupSourcesForAppId(appId)` (also in `games-warmup.js`) invalidates only the closed launcher's source plus the
`steam`/`heroic`/`lutris` client caches (other steps only refresh what has expired; earlier, every
source was rescanned = 8 synchronous scans); and the manual Refresh. A scheduled warmup that comes due while a game is starting /
running (`isGameActive`, main's `launchSequenceActive` — a launch within the first 2 s, a session taken over at startup) waits for
the game's end, checked every 30 s (`GAMES_WARMUP_BUSY_RETRY_MS`): its scans would compete with the game. Indicator: `games-warmup-state`
push `{ running, done, total }` (+ `get-games-warmup-state`) drives a spinning launcher icon in the
bottom-left (`#warmupSpinner`: `games.svg` painted as a **CSS mask** with `var(--accent)` — the file has
no fill and would be black as an `<img>`); it appears only after 400 ms of running, and is hidden
under Settings / Games panel / screensaver — and paused there (an `opacity: 0` element keeps animating,
[renderer/overview.md](renderer/overview.md#loading-indicators-and-empty-states)). The `ensure-*-covers` handlers invalidate their own cache
after a successful download (else the next open shows a list without covers for up to 10 minutes).

`lib/games/games-cache.js` — measure/clear the launcher's own rebuildable caches
(`~/.local/share/launchers-launcher/covers` + `scan-cache`); never deletes manual covers, config, log or
`cover-misses.json` (the negative cover cache is cleared via `coverMisses.clear()` — memory **and**
file, otherwise a delayed flush would write it back); then `invalidateDerivedRecent()` + a background
`refreshGames()`. Safe because scans self-heal (a meta-cache hit pointing at a missing cover file is
re-extracted).

## Covers

- Local-decoding sources (Cemu, RPCS3, PPSSPP, melonDS) never touch the network. **Network-cover
  sources** (RetroArch + DuckStation libretro thumbnails — the server, then its GitHub mirror:
  [launchers/retroarch.md](launchers/retroarch.md#thumbnail-sources) —, Ryujinx `api.nlib.cc`, PCSX2, Dolphin GameTDB)
  fetch lazily and windowed: renderer `COVER_FETCH_WINDOW` (±24 around the focus),
  `COVER_FETCH_DEBOUNCE_MS` (200 ms), a per-source dedup `Set` reset on every panel open; main
  `COVER_FETCH_MAX_IDS` (60, `lib/ipc/games-ipc.js`) and the `NETWORK_COVER_SOURCES` table with `buildNetworkCoverHandler`
  (`lib/games/emulator-lists.js`)
  (narrows the cached list to the requested ids, runs the library's `ensureCovers` for missing ones
  only, then invalidates). RetroArch uses the same scheme per system (`ensure-retroarch-game-covers`,
  `{ system, labels }`). No `IntersectionObserver`: controller navigation jumps in discrete steps, so a
  focus-centred window is cheaper than re-observing thousands of cells.
- **Negative cache** (`cover-miss-cache`): 404/410 covers are remembered 7 days; transient errors are
  not. The shared downloader serves both cover paths.
- **Manual override**: `~/Pictures/launchers-launcher/covers/<source>/<id>.png`, applied at the **main-side
  IPC boundary** (games lists, recently played, favorites — `applyCoverOverrides` /
  `applyCoverOverridesToEntries`), not inside the `resolve*Cover` functions. Use those helpers on any new
  cover path. The details view's "Choose cover…" lists image files that are **direct children** of
  `~/Pictures/launchers-launcher`, `~/Pictures`, `~/Downloads` (≤ 200, ≤ 20 MB, `.png/.jpg/.jpeg/.webp`);
  `installCoverOverride` accepts only such a file (`realpath` — a symlink pointing outside a listed
  folder is refused), copies it (the original stays; a differently-suffixed old override is removed) and
  builds the destination from the game key (`overrideDestParts` sanitises, `.`/`..` forbidden). The RetroArch system folder keeps
  the playlist's name **as written** (`Arcade & Pinball`): the lookup keys the folders by their raw name, only the file name is cleaned.
  The details card draws `cover.override` of its `get-game-details` answer when there is one (the entry's picture is the list row's,
  from before the change); a cleared override drops the entry's picture if it was that file. The refetch after a change carries the
  card's `gameDetailsSeq` — a slow answer is dropped once another game's card is shown.
- **Manual background** (the sidebar's hero / backdrop): the same convention under
  `~/Pictures/launchers-launcher/heroes/<source>/<id>.<ext>` (`heroOverrideRoot` — every lookup / install / remove helper takes the
  root). `get-game-details` puts it into `metadata.hero` (the launcher's own hero loses, Steam's logo stays on top) and returns
  `hero: { override }`; the details view shows the path and a "Remove the manual background" row (`clear-hero-override`).
- **From a screenshot** (Ú5, 2026-12-05): in the sidebar's screenshot viewer □ / △ = the shown screenshot as the cover / the
  background (`set-art-from-screenshot` `{ target: 'cover'|'hero', key, kind, params, name, path }`). Main **re-lists the game's
  screenshots** (`gameMetadata.get` → `screenshots.full`) and `installScreenshotOverride` copies only a file that list holds — the
  renderer cannot name an arbitrary file. `.png/.jpg/.jpeg/.webp` only (a BMP screenshot is viewable, not settable — the viewer hides
  the two chips). A file rewritten under the same name (a second screenshot as the background) would keep showing the decoded old image
  at the same URL: the renderer bumps it (`bumpFileUrl(dest)` → `fileUrl` appends `?v=N`; Chromium's file loader ignores the query).
- **Recent covers** from a single table: `COVER_LAUNCHERS` in `lib/recent/recent-covers.js`
  (`{ kind, logLabel, hasParams, ensure, resolve, configKey? }`) generates the recent fetchers
  (fire-and-forget download for the quick bar), `withResolvedAllCovers` (live disk resolution for favorites)
  and the favorite fetchers. **For a new emulator it is the descriptor's `cover` field, not a new call**
  (`configKey` only for launch-time-recorded lists, i.e. Ryujinx/Dolphin).

## Where a picture comes from

The details view's **Cover** and **Background** facts (user request 2026-12-06: "always show where the pictures come from"):
`lib/games/art-origin.js` `describeArt`, called by `get-game-details` (`lib/games/game-details.js` → `art: { source, cover, hero }`).
**Told from the picture's path**, not from the source — one source mixes origins (Dolphin: its own `GameCovers/` first, then the
launcher's GameTDB download):

| Path | `origin` | Shown as |
|---|---|---|
| `~/Pictures/launchers-launcher/covers` or `heroes/` | `manual` | your own picture (the override, a screenshot set as art) |
| `covers/<dir>/` with a `CACHE_ORIGINS` row | `downloaded` + `service` | downloaded from api.nlib.cc / GameTDB / xlenore/ps2-covers / libretro-thumbnails / RecompLauncher |
| the same, an `extracted` row (cemu, melonds, ppsspp) | `extracted` | read out of the game's own files |
| `covers/<dir>/` without a row | `cache` | the launcher's cache (should not happen — the test below) |
| anything else | `source` (+ `service` from `OWN_FOLDER_SERVICES`) | the source's own files (Steam library cache, Heroic images-cache, RetroArch `thumbnails/` — libretro-thumbnails, Dolphin `GameCovers/` — GameTDB, RPCS3 `ICON0.PNG` …) |

The file's path is shown under the origin (`sub` of the fact, `.game-details-sub`). **The cover:** a manual override wins (it is
applied to every list at the IPC boundary, so it is the shown one even if the details entry is older), else the renderer's shown
cover (`get-game-details` `cover` — `gameDetailsRequest(entry)`; only an existing absolute path is classified, nothing is read).
**No cover → why** (`missingCoverReason`): a downloading source (`networkCover` of the registry + RetroArch, which looks up by name)
without its key field → `noKey` ("no ID to look it up by" — e.g. a Ryujinx ROM with no title ID); the `coverDownload` switch off →
`downloadOff`; else `notDownloaded` ("the service had no picture, or it has not been downloaded yet" — a 404 and a not-yet-fetched
cover are not told apart: the miss cache is keyed by URL, which only the library builds); any other source → `none`. **The
background:** `metadata.hero` (the manual one already replaces it) classified the same way, else "none".
**A new cover cache folder** (`coverCacheDir` / `coverPath` / `resolveCachedCover('<dir>'` in `lib/launchers/`) needs a
`CACHE_ORIGINS` row — `test/games/art-origin.test.js` fails without it. A new hero cache under `covers/<x>-meta/` too.

## Recently played and favorites

Three sources of "recent", merged in `lib/recent/usage.js` (the read-time lists — TTL cache + background refresh +
invalidation by appId — are `lib/recent/derived-recent-cache.js`):

1. **Derived** (`DERIVED_RECENT_LAUNCHER_IDS` = Steam, RetroArch + registry emulators flagged
   `derivedRecent`; Steam / RetroArch are fetched by name, the emulators through `emulatorFetchers` built from their descriptors): read from the launcher's own data (Steam `LastPlayed`, RetroArch
   `content_history.lpl`, PCSX2/DuckStation `playtime.dat`, RPCS3 `persistent_settings.dat`, PPSSPP
   `[PlayTime]`), 30 s TTL cache; **stale-while-revalidate** for the four emulator sources
   (`backgroundSources`, `refreshDelayMs`, `onDerivedChanged`) — an expired cache returns the old list at
   once and one `running-changed` push follows after the background fetch, so the first `get-launchers`
   never waits for a library scan; a failed fetch (a scan resting after a timeout, the pool cooling down) keeps the last list
   (logged) — it used to empty the strip until the scan worked again. **Our own launch time is the floor of a derived entry's time**
   (`withOwnLaunchTimes`, applied in `globalRecentGames`): the launcher's own bookkeeping is skipped by a session that
   does not end cleanly — RecompLauncher writes `last_played` only when the game exits, and the PS + Select force close
   stops RecompLauncher together with the game (seen 2026-12-05: HeyListen played twice that day, its time stayed at the
   day before and fresher games pushed it off the then 8-slot strip). The derived `key` is the `spawnGame()` appId = the
   `usage` key (`<launcher>-game-<id>`) for Steam, RPCS3, PCSX2, PPSSPP, DuckStation and RecompLauncher; RetroArch's
   `retroarch:<system>:<label>` matches nothing (it books at load anyway). The floor is applied **after** each source's
   own cut (`MAX_RECENT`), so a game outside its source's own top stays out — the full fix would be the `buildRecentEntries` level
   (every library module).
2. **Launch-time recorded** (`recentGames` config) for Heroic, Ryujinx, Cemu, Dolphin, melonDS. **Ryujinx and Cemu
   (`nativeRecent`) also get a read-time list from their own bookkeeping** (Ryujinx `metadata.json`, Cemu `PlayStats.dat` —
   [ryujinx.md](launchers/ryujinx.md#own-playtime-bookkeeping), [cemu.md](launchers/cemu.md#own-playtime-bookkeeping)): it
   runs through the same TTL cache / background refresh / own-launch-time floor as the derived ones (`READ_TIME_RECENT_IDS`)
   and is merged with the stored list by `key`, the newer one winning — a game played outside the launcher shows up, and a
   game the bookkeeping cannot name (a Ryujinx `p:` row) stays from the stored list.
3. **Lutris**, read live from its cached CLI list and merged in by `combinedRecentGames` (`lib/recent/recent-games-merge.js`),
   because the CLI call (~0.6–0.7 s) does not fit the synchronous `usage.js` API — hence a separate module.

Helpers (`lib/recent/recent-games.js` + `usage.js`): `pushRecentGame(list, entry, max)` (dedupe by `key`, newest first, cap `MAX_RECENT`),
`buildRecentEntries(games, { timeMs, max, key, kind, params })` (the shared core of the "recent list"
building in the library modules — the disc-image emulators' (PCSX2, PPSSPP, DuckStation) recent list is the descriptor's
`kit.scanRecent` = `scanRecentFor(id, rows)` (lib/launchers/emulator-sources/), on its `recentFromScannedGames(games, { kind, params },
max)` wrapper with the registry's `launchParams`; it does the `msToLaunchedAt` conversion itself, which structurally
prevents the ISO-string bug described in [config-keys.md](config-keys.md#games); the unit of `timeMs(g)` is
the caller's responsibility — Steam's `LastPlayed` is in seconds; RetroArch's `findRecentlyPlayed` is
deliberately **not** built on it: the order is its history's, the times from its runtime logs),
`mergeRecentGameLists(lists, max)` (sort by `Date.parse(lastLaunchedAt)` desc, then dedupe by `key`, cut),
`globalRecentGames(max)` (all sources in one list — the sidebar's Games strip). `recordUsage(appId, name?)` spreads `...prev` (otherwise the next launch would drop `totalMs`) and keeps the launch payload's shown `name`;
`recordUsageDuration(appId, ms)` accepts `0 < ms ≤ 24 h`, called from `bringToFront()` with the playtime
session of a real `spawn`/`switchToRunning`; `todayPlaytimeMs()` feeds the reminder. The read-only views live in `lib/recent/usage-stats.js`: `buildUsageStats`
resolves the Statistics sub-view rows, `buildGamesSortStats` the Games panel's sort data.

**Favorites** (`lib/recent/favorite-games.js`, spread into the `createUsage` object: `getFavoriteGames` / `toggleFavoriteGame` →
`{ favorited, list }` / `setFavoriteOrder(keys)` → `{ ok, list }` — the sidebar strip's manual order,
[renderer/sidebar.md](renderer/sidebar.md#favorites-order); IPC `invoke` only, max. 24): the array order is the shown order (a new pin
in front); the key is the `recentGames` key (`steam-game-<appid>` / `heroic-game-<appName>` /
`retroarch:<system>:<label>`); a held □ pins/unpins (in the list and on the details card; user decision 2026-12-02 — earlier △, "PIN"); `★ FAVORITE` chip. The renderer list is `gamesPanelFavorites` (games-panel.js) — loaded
by the panel's data load AND, outside the panel, by `loadFavoriteGames()` (the sidebar's Favorites view, so the details view opened from
the home screen shows the right "pinned" state too). `toggleFavoriteEntry` always stores the answered list and calls
`homeView.onFavoritesChanged()`, panel open or not ([renderer/sidebar.md](renderer/sidebar.md#structure)).

**The Games strip** of the home screen ([renderer/sidebar.md](renderer/sidebar.md#structure)): `get-continue-games` =
`globalRecentGames(MAX_RECENT)` merged with the Lutris list — **12 games** (`MAX_RECENT`, `lib/recent/recent-games.js`); every source
delivers up to the same 12 (Steam, RetroArch, the emulators' `MAX_RECENT`, the stored lists, Lutris), so the strip holds the real
12 most recent even when one launcher played them all. RetroArch's history has no per-entry time — its entries get the runtime
logs' times ([launchers/retroarch.md](launchers/retroarch.md#recently-played)); a live launcher-started game adds the "back to it" tile
([launching.md](launching.md#cancel-resume-session-summary)). The launcher payload no longer carries per-launcher `usage` /
`recentGames` (they fed the classic layout's badges and quick-launch bars) — `decorateLaunchers` only adds `running`.

`lib/recent/session-refresh.js` does the bookkeeping around one game/launcher session: `recordRecentGame(meta)` books the
launch-time recent and, for a network-cover emulator (the descriptor's `cover.configKey`: Ryujinx/Dolphin) that just landed on
the bar, fires off the missing cover download — without a branch per emulator name; `afterSession(appId)` runs the **targeted**
cache invalidation and the return warm-up once the session closes (the launch controller's `recordRecentGame` /
`invalidateRecent` callbacks).

## Game collections

The user's own named game lists ("Couch co-op", "For the kids" — `gameCollections`, [config-keys.md](config-keys.md#games)): the
favorites' idea, several times over. **One entry = the `favoriteGames` entry shape and key**, so launching, the details view, the cover
filling and the hidden-games filter work unchanged.

- **Store** `lib/games/game-collections.js` (`createGameCollections({ config, log })`: `read` / `save` [create — may bring its first
  `game` — or rename / re-icon; the games stay] / `remove` [only the list] / `toggleGame` [in at the front, out again]). Ids
  `collection-<base36 time>`, at most 12 collections × 50 games (`error: 'limit' | 'full'` + `max` → the toast names the number),
  the icon one of the sidebar sections' (`SECTION_ICONS`, default `folder`). The entry is cleaned by the favorites' own
  `cleanGameEntry` (`lib/recent/favorite-games.js`).
- **IPC** `lib/ipc/game-collections-ipc.js` (in `registerGamesDomainIpc`): `get-game-collections`, `save-game-collection`,
  `remove-game-collection`, `toggle-game-in-collection` (`{ id, entry }`); every outgoing list has its covers filled like the
  favorites' (`withResolvedAllCovers` + `applyCoverOverridesToEntries`, never written back; missing ones → `ensureAllFavoriteCovers`),
  and every successful change is pushed as `game-collections-changed`.
- **Renderer state** `gameCollections` (`renderer/games-panel/games-panel-collections.js`; its only writer is `applyGameCollections` —
  the boot load + push in `renderer/ipc/home-pushes.js`, the toggle / create answers, the sidebar's section form). It redraws
  `homeView.render()` and an open Games panel **only when the list really changed** (JSON compare) — `refreshSidebarGames` asks again
  on every `running-changed` (a downloaded cover).
- **Where they show:** a sidebar menu row + game strip each, right after Games ([renderer/sidebar.md](renderer/sidebar.md#structure));
  a Games panel chip each (above).
- **Putting a game in:** the details view's **Collections** row ("Collections: Couch co-op, For the kids" / "none") → ✕ opens a
  checklist inside the view (the Proton list's pattern: `collectionsListOpen()` / `renderCollectionsList` / `handleCollectionsListInput`
  take over the details' render and input): ✕ = in / out, **＋ New collection** = the name on the on-screen keyboard →
  `save-game-collection` with `game` (created with the game in it), ○ = back to the card. A new, empty collection can also be made from
  the sidebar's "＋ Custom section" form (Content: Games).

## The panel UI

- A **separate overlay** (`#gamesOverlay`, reusing the `.settings-overlay` / `.settings-panel` /
  `.settings-list` CSS), not a Settings sub-view. Entry points: the game strips' "All games" tile and △ on the home screen, and a
  launcher popup's "Its games" row (`openGamesPanelForLauncher` — a preselected source).
- When closing, **sync the physical state of both the closing and the opening button**
  (`closeGamesPanel(gp)` → `syncEdge(buttonStates, gp, ['cross','ps'])`), otherwise PS-closing the panel
  makes the main navigation see a fresh PS press on the next frame and `quit()`.
- **Launch:** one `startGameLaunch({ kind, params, name, cover, fromPanel })` (`games-panel-launch.js`) maps `kind` → launch IPC in
  a single place (the panel and `renderer/launching.js` `launchRecentGame()` both use it; it contains the
  `isLaunching` guard, feedback, `showLoading`, `armLaunchWatchdog`).
- Sources: `GAME_SOURCES` (steam, gog, legendary, nile, lutris; `launch(row)`) and `EMULATOR_SOURCES`
  (from the registry; `grid`, `networkCover`, `background` flags). The `SOURCE_FILTER_LABELS` chips and
  `availableSources()` derive from them (the chip logic: `games-panel-chips.js`). Filter row: `ALL`, `★ FAVORITE` (if any), every
  non-empty [game collection](#game-collections) (its name), the present sources, `RETRO`; **L2/R2 cycles the chip** (`cycleSource`, `games-panel-input.js`).
  The pinned-list chips (★ FAVORITE, a collection — `isPinnedSource`) show their stored entries as `type: 'favorite'` rows
  (`pinnedSourceRows` → `favoriteRows(list)`), are not in the △ filter popup and cannot be sorted (R3). **Focus moves on the filtered
  `gamesPanelVisibleRows`**, not the raw rows.
- **Grid vs list:** per source, see `gamesViewMode`. The grid is `.games-grid` (`auto-fill`,
  `minmax(clamp(120px,15vh,200px),1fr)`, covers `2/3` `object-fit: cover`, lazy `<img>`,
  `.game-cell-noart` placeholder (a failed cover is swapped for it by ONE capture-phase `error` listener on `#gamesPanelContent`,
  `wireGamesCoverFallback` — not one listener per `<img>` per render), source badge, 2-line title; **an even gap, no overlap** — the earlier
  overlapping "solitaire cascade" was removed on request; `content-visibility:auto` does not work here
  because `contain-intrinsic-size` clashes with `aspect-ratio`). Navigation:
  `gridNavIndex(idx, dir, { cols, nGames, total, headRows })` (games-panel-nav.js; ◀▶ ±1 without crossing rows, ▲▼ ±columns;
  from the grid's last row down to the first list row and back; `headRows` = full-width rows above the grid, 0 today); the
  column count is **measured after render** (`afterGamesPanelRender()`, cell `offsetTop`). `isGridRow`
  (`games-panel-cells.js`, with the sections' HTML) counts grid cells (an earlier bug excluded the ★ FAVORITE rows).
- **⚠️ `.games-grid` is deliberately `flex: 0 0 auto`, not `flex: 1; overflow-y: auto`.** Every sibling
  section in `#gamesPanelContent` is also non-shrinking; with the grid as the only shrinkable one, the
  flex algorithm put the whole shortfall on it and squashed it to 0 height (cells existed in the DOM, nothing
  visible — reproduced with offscreen Electron). Scrolling belongs to `#gamesPanelContent` alone, for all
  sections together. `.games-retro-list` has no `max-height` / inner scroll (a 30vh cap once boxed the
  RetroArch list into a small window in a fullscreen panel); the rule is unconditional because in the ALL
  view there is no `.games-grid` sibling for a sibling selector to match.
- **RetroArch drill-down** (only RetroArch has one; for single-"system" emulators the intermediate step
  was removed on request): `list-retroarch-games` → label-sorted full list shown as a cover grid;
  L2/R2 = **letter jump** (`nextLetterIndex`: forward to the next initial's start; backward first to the
  current group's start, then the previous group); ○/PS steps back to the root (and resets the cover-fetch
  state) instead of closing. The panel title (`#gamesPanelTitle`) shows the open system
  (`games.systemTitle`, "RetroArch › <system>", one line with an ellipsis) — `renderGamesPanelTitle()`,
  called at the top of `renderGamesPanelHint()`, which already runs on every view switch. The core for a ROM comes from `SYSTEM_CORES` / `corePathForSystem` (see
  [launchers/retroarch.md](launchers/retroarch.md)). A system above `VIRT_THRESHOLD` (300 ROMs) renders **windowed** like the ALL
  list (`virtualSlice` in `renderGamesPanelSystemList`, the same `data-virt` padding — see "Performance" below).
- **melonDS loads in the background:** the registry's `background: true` sources are taken out of the
  opening `Promise.all`, so the panel opens at once with the fast sources and
  `refreshEmulatorGamesInBackground(src)` appends the rows when they arrive (it is started before the first render and kept in a
  set while in flight — `backgroundSourceLoading(id)`: a chip opened on that source by the card menu's "Its games" or the place
  memory stays, with a loader, instead of `renderGamesPanel` falling back to ALL; an empty answer then does fall back) (the `MELONDS` chip appears
  then; a result after the panel closed is a no-op; inside a RetroArch system the rows are stored and drawn when the system is left —
  `refreshGamesPanel` rebuilt the root rows without them, so dropping the answer lost the melonDS games until a reopen). Neither load
  clamps the focus: the index belongs to the **visible** list (`renderGamesPanel` clamps it there) or, in a system view, to the system
  list — clamping it against `gamesPanelRows` (a few hundred rows next to ~7 300 visible ones in ALL) moved the focus off its game on a
  Refresh / a cover change / the melonDS answer after a place-memory reopen. The first cold
  scan of a large network ROM set took ~1.6 s. The quick-menu path
  (`LAUNCHER_GAMES_COUNT_CHECK.melonds`) still waits for the full list because it must know whether there
  are any games.
- **The other ROM-folder lists wait only `OPEN_LIST_WAIT_MS` (3 s):** every other emulator list and the custom sources' list
  (`listCustomGames`) race the opening budget; one still out then is handed to the same `refreshEmulatorGamesInBackground(src,
  request)` (the request already made — no second one; the custom rows via `emulatorRowsFromRes` → `customGameRowsFromApi`). Review
  X3-4 (2026-12-09): with the game folder on a powered-off NAS each such list blocks in the scan child for its 90 s limit, the requests
  queued behind it get a fresh limit each (`lib/scan/scan-pool.js`), and the panel showed only its loader until the 2-minute IPC ceiling —
  on every open. Now it opens after ≤ 3 s with Steam / Heroic / RetroArch / the local emulators; the NAS-backed rows appear when (if)
  their list comes. Normally (warm cache) every list is back in milliseconds and nothing changes. The Steam / Heroic / Lutris and
  RetroArch-system lists are still awaited in full (local files).

## ALL view and the RetroArch ROM set

In **ALL** every source — Steam/GOG/Epic/Amazon/Lutris and all registry emulators — is turned by
`toUnifiedRow(row)` into `{ type:'unified', name, sourceLabel, cover, favKey, launch }` and merged into
one alphabetical list (`Intl.Collator`, 'hu', numeric, base sensitivity — **one shared collator**, since
`localeCompare(…, opts)` constructs a new one on each call and took seconds at 16 000 items). In the ALL
view `gameRows` and `emulatorRows` are empty, so `nGames` is 0 and `gridNavIndex` degrades to plain ▲▼
list stepping with no extra branch.

The **whole RetroArch ROM set (~15 700 playlist items, ~7 300 shown after the duplicate collapse —
[launchers/retroarch.md](launchers/retroarch.md#duplicates-and-variants))** is part of that list.
`list-retroarch-all-games` returns `[{ system, games:[{label,path,cover,variants?}] }]` grouped per system
(the handler bodies: `lib/games/retroarch-lists.js`), loaded **in the background** on panel open (until then
the per-system summary shows; afterwards the ROMs appear and the summary disappears; an unchanged
`retroSetSignature` — per system the count + a hash of the labels — keeps the rows, with their lazily downloaded covers; only a
NEW non-empty cover of the fresh answer is written into them, `patchRetroCovers` — a manual cover chosen). A cover set / cleared in
the details goes through `refreshGamesPanelAfterArtChange`: the signature and the lazy batch's dedup are reset (a cleared cover has
no new value to patch, so the rows are rebuilt and the focus window's covers come back from disk) and an open system's list is
re-queried in place. ROMs are persistent `'unified'` rows
(`retroGroupsToUnifiedRows`: `favKey: retroarch:<system>:<label>`, `launch: { kind:'retroarch', params:
{system,path} }`, badge `RETRO · <system>`); the `RETRO` chip / □ filter excludes them. **Performance —
the "re-render on every navigation step" model cannot work with 16 000 rows:**

1. The merged, sorted list is **memoised** (`buildUnifiedRows(grid)`, key = row/retro-group references +
   excluded ids + mode); the small non-RetroArch part is sorted and merged linearly with the pre-sorted
   RetroArch array (`mergeSortedByName`).
2. **Windowed rendering** above `VIRT_THRESHOLD` (300): only a `VIRT_HALF_WINDOW` (120)-radius window
   around the focus is in the DOM (`games-panel-virtual.js` `virtualSlice` — used by `unifiedSectionHtml` and the RetroArch system
   list —, `virtualWindow` aligned to full rows for a grid);
   skipped rows are replaced by inline `padding-top/bottom` (`virtualPadding`). The row pitch is **measured**
   by `afterGamesPanelRender()` (`data-virt="start,end,total"` → `applyVirtPadding`) and the next render uses
   it — the padding must exist at render time, or the `innerHTML` swap would collapse the scroll height for a
   frame and lose `scrollTop`.
3. `nGames` (`filter(isGridRow)`) is recomputed only on edge changes.
Verified offscreen with 16 000 fake ROMs (grid and list, deep jumps, ▲▼◀▶, ends): the focused element is
always visible, the DOM stays at ~120–250 cells, worst navigation step ~35–55 ms. **No letter-jump in ALL**
(L2/R2 cycle the chip there); RETRO chip → system drill-down is the fast path.
Covers in the ALL grid: `scheduleUnifiedRetroCoverFetch()` — a focus-windowed, debounced batch,
**one `ensure-retroarch-game-covers` call per system** (the window may span systems), writing into the
persistent row objects (`system\0label` session dedup; none in list mode).

## Search

Renderer-only (no main/IPC/config/lib change). **Select/View** opens it in the root view and in the
RetroArch drill-down (`openKeyboard({ layout:'compact', dock:'bottom', live:true, onChange, onConfirm,
onCancel, ownerStates })`, see [renderer/overview.md](renderer/overview.md)). It filters the **active chip's** rows
**after** chip filtering (all branches: ★, ALL, single sources).

- Pure helpers (exported, tested): `normalizeSearchText` (`renderer/format.js`, shared with the Settings search: lowercase, NFD
  accent strip, non-alphanumerics → space), `searchTokens`, `isSearchActive` (threshold `SEARCH_MIN_CHARS = 3` on the **normalised,
  space-free** characters, so "a b" is not active yet), `searchRows(items, query, nameOf?)`: every token a
  substring (order-independent AND), two-level stable rank (all tokens at word starts first, in-word matches
  after; both keep alphabetical order). The key `" <normalised name> |<without spaces>"` is cached on the
  object (`_sk`, carried by `{...row}` copies); the space-free segment lets `megaman` / `fzero` find "Mega
  Man" / "F-Zero". Measured on 15 700 titles: key build once ~22 ms, one filter ~0.5 ms — no index/IPC needed.
- Semantics: `gamesPanelQuery` lives per panel session (reset by `openGamesPanel()`), **survives chip
  changes**, is cleared on entering/leaving a RetroArch drill-down. **RETRO chip + active search** → a flat
  cross-system ROM list from `gamesPanelRetroUnified` (rows are `{ ...r, grid, _src: r }` **copies** because the
  persistent row's `.grid` belongs to ALL — don't mutate it; lazy cover patches write back to the persistent
  row through `_src`, or every render would lose them); individually hidden ROMs are left out there too (`isGameFiltered`, after
  `find` so `facetRows`' memo still hits); until the ROM set loads it filters the system *names*.
  **○/PS with a non-empty search first only clears the search** (hint `games.hintClearSearch`). The system
  drill-down uses `systemGamesView()` (a one-element memo keyed by source-array reference + query)
  **everywhere the raw array was indexed** — render, ✕ launch, favorite toggle, letter jump, cover batches;
  **new drill-down code must not index the raw array**. `fetchUnifiedRetroCovers()` computes from the last
  rendered rows (`gamesPanelShownUnified`), not the unfiltered cache, and also runs on the `retro` chip.
- **Match count on the chips (search v2, 2026-12-05):** with an active search every chip shows how many rows it would list
  (`ALL 1606 · STEAM 2 · GOG 0 …`) and a chip without a match is dimmed (`.no-match`; L2/R2 still steps onto it — the
  cycle is unchanged). The count is **exactly** what switching lists: `chipMatchCounts(sources)` (`games-panel-chips.js`)
  runs the same `filteredGamesRows(chip)` per chip — it takes the chip as a parameter and reads no other chip-dependent
  state (moved out of `games-panel-render.js` for this, which took that file under the size ceiling). The panel re-renders
  on every focus step, so the counts are **memoized** on the query + every input array (those are replaced, never mutated,
  on a change — the mutable hidden-source Set goes in by content): one computation per keystroke, ~2–3 ms on the 16 000-ROM
  e2e set. Without an active search no count shows.
- UI: a sticky `.games-search` bar under the chips (`🔍 text▏ · N results` / `· N more characters`), empty
  result → `emptyState(games.searchEmpty)`. Under a docked keyboard `#gamesOverlay` gets `kb-docked` and
  `--kb-h` (the measured keyboard height → panel bottom padding, so the list stays above the keyboard; the
  panel hint is hidden). A physical keyboard also works (`gamesSearchKey`, Esc clears).

## Filters (platform, genre, players, not played yet)

User decision 2026-12-06: **△ in the Games panel opens the filter popup** — platform, genre, the most players **on one machine**
(2+ / 3+ / 4+) and "not played yet", on top of the source chip and the search. Only the Games panel is filtered (every chip and the
RetroArch drill-down), never the sidebar strips. The choice lives **for the run** (`gamesFacetFilter`: a panel reopen keeps it, a
launcher restart clears it — no config key). A game without the asked data drops out (no genre = in no genre).

**Data — main.** `get-game-facets` (`lib/ipc/game-details-ipc.js`) → `lib/games/facets/game-facets.js` `createGameFacets().build()`: one
answer for the whole panel, `{ ok, keys: { <favorite key>: facets }, retro: { <system>: { platform, games: { <label>: facets } } } }`,
facets = `{ platform?, genres?, players?, played? }` (only the known fields, `facet-rules.js` `compactFacets`; the ~15,700 ROMs go per
system, their platform once). Built from the `GAME_LOADERS` lists (warm after the startup warmup) + the metadata providers' **caches
only** (`game-metadata.js` `facts` — their `peek` / `peekRows` reads, never the network) + each launcher's own play bookkeeping
(`played-games.js`; a RetroArch game is keyed by its playlist label, so a collapsed title counts as played when ANY of its `variants` is —
`facetValuesOf`, 2026-12-09: the played Europe version under the USA representative). Measured on the machine (2026-12-06): cold ~0.6 s, warm ~40 ms, ~600 KB JSON for 347 keyed games + ~8,450 RetroArch
ROMs with facts. The renderer asks at every panel open / refresh, in the background, **and again when main pushes `game-facets-changed`**
(game-details-ipc.js, at the end of the background `refreshGameMetadata` — an OPEN panel refetches; before this, the first run's Steam store
prefetch, ~1.5 s a game, landed after the panel had asked, and the Steam games stayed out of a players / genre filter until it was
reopened — seen 2026-12-06). A failing source is logged (`[facets] <source>: …`)
and left out. **Each source file is read once per build, not once per game** (2026-12-09): an emulator's bookkeeping file behind
`nativePlay` (`playtime.dat`, `TimePlayed.ini`, `PlayStats.dat`, `persistent_settings.dat`, `ppsspp.ini`) goes through `fs-read.js`
`readParsedSync` (parsed again only when its mtime + size changed), Heroic's metadata layers share one read in flight, and every
RetroArch system's metadata index stays in memory (≈ 1 MB of JSON on the machine — the build walks every system, so the earlier
4-entry LRU never hit and parsed them all again at each build).

| Source | Platform | Genre | Players (one machine) | Played |
|---|---|---|---|---|
| Steam | `pc` | the store's `genres[].id` (stable — the words are localized): `STEAM_GENRE_IDS` | the store's `categories[].id`: 24 / 37 / 39 / 44 (shared / split screen, Remote Play Together) → 2+; only 2 (single-player) → 1 | the appmanifest's `lastPlayed` |
| Heroic GOG / Amazon | `pc` | GOG gamesdb / Nile `genres` | `game_modes` / `gameModes`: split / shared screen → 2+, only single-player → 1 | `store/timestamp.json` |
| Heroic Epic | `pc` | — (its cache has none) | — | `store/timestamp.json` |
| Lutris | `pc` (its emulator runners too — a known limit) | — | — | `lastLaunchedAt` |
| Ryujinx | `switch` | nlib `category` | nlib `numberOfPlayers` | its `nativePlay` |
| Dolphin / Cemu / melonDS / RPCS3 | the descriptor's (Dolphin: Game ID `G`/`D`/`P`/`U…` → GameCube, else Wii — `dolphinPlatform`) | GameTDB `<genre>` | GameTDB `<input players>` | `nativePlay` |
| DuckStation | the descriptor's | its own `gamedb.yaml` `metadata.genre` (`ps-gamedb`) | `metadata.maxPlayers` | `nativePlay` |
| PCSX2 / PPSSPP | the descriptor's | RetroArch's database by serial (`rdb-meta`; only with RetroArch's databases on the machine) | the database's `users` (PSP: almost never) | `nativePlay` |
| RecompLauncher | `pc` | the catalog's `about.genres` | — | `nativePlay` |
| RetroArch | the system: the `EMU_SYSTEMS` folder name, the vocabulary's libretro names / prefixes (arcade, …), else its own `ra:<system>` | the libretro database (`retroarch-meta`) | the database's `users` | the runtime logs' `.lrtl` names + `content_history.lpl` |

- **Vocabulary:** `shared/facet-vocabulary.js` (main + renderer): `GAME_PLATFORMS` (id = the ES-DE folder name + `pc`, the label a
  proper name), `GAME_GENRES` (14 ids, label = `games.genre.<id>`), `FACET_PLAYER_STEPS`. The sources' English genre words map onto the
  ids by `facet-rules.js` `GENRE_RULES` (`Racing / Motorsport` is no sports game; `Indie`, `Compilation`, `Educational`, `Casual`,
  `Adult` deliberately map to nothing). A player count is an integer 1–16.
- **Cache shapes got a version** (they lacked the new fields): the GameTDB index v2 (`players`), the nlib file `{ v: 2, fetchedAt, data }`,
  the Steam store file `{ v: 2, fetchedAt, data }` (`genreIds`, `categories`). An older file is refetched / re-indexed by the background
  refresh after the next startup (network switch on); offline the old data still serves the details view, the filter just lacks it.
- **Steam store data in the background:** `refreshGameMetadata` (after the startup warmup) now prefetches the store JSON of every
  installed Steam game (`steamStore.prefetch`: fresh files skipped, one request per `STEAM_STORE_PREFETCH_GAP_MS` = 1.5 s, stops when the
  switch goes off) — so the filter knows a Steam game without its details view ever being opened.

**Renderer.** `renderer/games-panel/games-panel-facets.js` (state, matching, counts, the bar) + `games-panel-filter.js` (the popup).
- `facetValuesOf(data, stats, row[, system])` → `{ platform, genres, players, played }` for every row shape (an ALL row's `favKey` / a
  ROM's `retroSystem`, a pinned row's `key`, a chip row's `favoriteKeyOfRow`, a drill-down ROM `{ label }` + the system). **Played = the
  launcher's own record OR the panel's own launches** (`get-games-sort-stats` `at` / `totalMs`). Until main's first answer no row
  passes (the bar says "loading").
- `filteredGamesRows(source, facets)` applies it **before the search** (its `find`); `facetRows` memoizes per row array (the ALL list
  is a memo itself; the panel re-renders on every focus step). The RetroArch summary rows turn into the flat ROM list (as with the
  search) once the ROM set is loaded; until then a system row stays if its platform matches and one of its ROMs has the genre / players
  (`retroSystemFacetPasses`). The drill-down (`systemGamesView`) ignores the platform (`systemFacetFilter` — the system is one).
- Popup: ◀▶ steps a value (stops at the ends), ✕ steps on wrapping; a dimension lists only the values a game of the **current chip** has
  under the OTHER set filters (+ the chosen one), with counts — `facetCounts`, one pass over the chip's rows without the filter (the
  RetroArch summary counted as its ROMs). Recounted on open, on a change and when main's data arrives — never on a focus step. A change
  puts the list focus back on the top.
- The chip counts (`chipMatchCounts`) follow the filter like the search; the bar under the chips (`gamesFacetBarHtml`) stacks with the
  search bar in one sticky `.games-bars` (two sticky bars at `top: 0` would overlap).
- **Scrolling to the focus** (`scrollGamesPanelFocus`, games-panel-search.js — every panel render): the FIRST LINE scrolls the list to
  the very top, any other one stops clear of the sticky bar (`scroll-padding-top` = its height). With a plain `scrollIntoView` nearest, a
  filter / search applied in a scrolled-down list left the chip row out of view and the focused first row under the bar (seen 2026-12-06).
  **The first line is every cell of a grid's top row, not just index 0** (`onFirstLine`: the focus shares the first item's `offsetTop`,
  checked only below `gamesPanelGridCols`, where the virtual window starts at 0): ▲ from the second row keeps the column, so only the first
  column brought the chips back (seen 2026-12-07; e2e "in the ALL grid ▲ onto the top row").

**A new emulator:** its descriptor's `platform` (an id of `GAME_PLATFORMS`, or `(row) => id`; `launcher-tables` test). **A new platform /
genre:** a `GAME_PLATFORMS` row (every `EMU_SYSTEMS` folder must have one — `facet-rules` test) / a `GAME_GENRES` id + a `GENRE_RULES`
rule + `games.genre.<id>` in both i18n tables (`games-panel-facets` test).

## Filter popup, view/sort modes, hidden, NEW

- **△ Triangle** (earlier □) opens `#gamesFilterOverlay` (a nested overlay above `#gamesOverlay`; root view and drill-down): under the
  filters above, a persistent on/off list of which sources take part in **ALL** (the
  `gamesHiddenSources` key, over `setPref`; from 2 sources, root view only). The exclusion narrows **only the ALL aggregation**
  (`sourceIncluded`; `buildUnifiedRows` always applies the ALL rule — the chip row's match counts build the ALL memo while another
  chip is active, and a memo built under that chip's rule left ALL with only its games) — a source's own chip and the card quick-menu still reach it (user
  decision). If every present source is excluded, `games.allHiddenEmpty` shows. The popup also
  has "Show hidden games" (per run).
- **View mode** (`gamesViewMode`, Settings → Games → "Grid or list"): per source, independent; the renderer
  marks each row with `row.grid` (`effectiveViewMode`: main stores only the deviations); the list rows
  are rendered by `gameRowsListHtml()` / `emulatorSourceHtml()`. The ★ FAVORITE filter follows the ALL setting;
  the RetroArch root summary is not switchable.
- **Sort mode** (`gamesSortMode`, R3 cycles name → recent → playtime → recently added): data from
  `get-games-sort-stats` (`buildGamesSortStats` from `usage` — **games launched through the launcher only**;
  `partitionBySortMode` puts the measurable ones first, the rest and the RetroArch ROM set by name).
- **Hidden games** (`hiddenGames`): filtered renderer-side (`isGameFiltered`); the ALL memo keys on the Set
  identity (create a new Set on each change); ★ FAVORITE is not filtered (pinning is explicit intent).
  The Set is loaded **at boot** and follows the `hidden-games-changed` echo (`applyHiddenGamesFromMain`,
  renderer/ipc/pref-pushes.js), not only on panel open: the details view can be opened without the panel (the sidebar
  games view's △), and `set-hidden-games` replaces the WHOLE list — an unloaded empty Set wiped the stored ones. **The panel's
  `refreshGamesPanel` does not read it** (a read applied after the slow sources undid a hide made meanwhile, and the next hide wrote
  that loss back).
- **NEW badge / recently added** (`lib/recent/games-first-seen.js`, `note-games-seen`): the launcher keeps its
  own "first seen" record, independent of any library's mtime. Games seen in the **first 10 minutes** (baseline)
  get `0` = old (the whole library must not be "new" on the first run); later keys get the time seen. NEW = seen
  within 7 days **and** never launched (`usage[key].count`); the grid cell gets `.game-cell-new`, a list row a
  `NEW · ` prefix. RetroArch ROMs are not tracked. **The cap** (5000 keys): a key of the list just sent is never dropped, the
  others go oldest first, the baseline `0`s last, and the record is written only when something was added or dropped (2026-12-08:
  the cap used to drop only `ts > 0` keys — with more than 5000 baseline games a new one was dropped in the very call that added
  it, so none got the badge, and every panel open rewrote the config). The payload's cap (`MAX_KEYS_PER_CALL`, 6000) bounds it.

## Details view

A short □ (on **release** — `edgeHold(…, 'square', …)`, `HOLD_MS` 550) on a game anywhere (root grid/list, ★, a
Recently-played item, a RetroArch ROM); a **held □** pins/unpins instead (user decision 2026-12-02, the same button as the
sidebar games view's □ = details; until then a held ✕ opened the details, □ was the source filter and △ pinned). ✕ only
opens/launches, on the press. Where there is nothing to show (a RetroArch system row) `openGameDetailsForFocused()` returns
`false` and the tap is a no-op. `focusedGameEntry({ includeRecent })` builds the recent/favorite-shaped
`{ key, name, cover, kind, params }` (the held-□ pin uses it too, without the Recently-played items).

**Per-game feature rows:** launch options, frame generation ([frame-gen.md](frame-gen.md)), the performance overlay
([mangohud.md](mangohud.md)) and, for a Heroic or Steam game with a Proton runner, the Proton switches ([proton.md](proton.md) — ✕
opens a switch list inside the view, like the cover picker). A Steam game also gets a "Steam launch option" row (set / missing — ✕
copies the env wrapper's line; [proton.md](proton.md#steam-games)): its env rows only take effect with that line. Which source gets
which row is decided in one place, `renderer/games-panel/games-panel-game-features.js` (`gameOptionsSupported` — path-based launches
only, not the `idLaunch` sources —, `gameEnvFeaturesSupported` — frame generation + the overlay: those + Heroic, Steam and the
`freshEnv` sources (RecompLauncher) —, and the per-game key `gameOptionsKey`),
shared by the rows, the cover badges and the sidebar strips. **The env feature rows are ONE table**,
`renderer/games-panel/games-panel-feature-rows.js` `GAME_FEATURE_ROWS` (Steam launch option, frame generation, overlay, Proton): per
feature `load(entry, optionsKey, isCurrent, rerender)` / `clear()` / `actions()` (its details rows) / `select` (✕ by row id) / `badge(key)`.
The details view loads, clears, lists and dispatches through it (`gameFeatureSelect(id)`), the cover badges are its `badge`s
(`gameFeatureBadges`); **a new per-game feature (OptiScaler …) = its own `games-panel-<feature>.js` + one row there**; its stored
value is a `PER_GAME_KEYS` row on the main side ([config-keys.md](config-keys.md#per-game-settings)).

**Row order and scrolling** (user request 2026-12-03, the rows no longer fit): the basics first (Launch, Pin, Collections [→ its
checklist, [Game collections](#game-collections)], Launch options, Choose cover, Hide), then an **"Advanced" group** under a heading with a separator line (`group: 'advanced'` on the Steam launch option,
frame generation + FPS cap + setup, overlay and Proton rows — `gameDetailsActionsHtml`), Back last. The feature rows load late; below
the basics they no longer shift the focus of a row above them. **Only the rows scroll** (user request 2026-12-03): the cover, facts and
description stay put — `#gamesDetailsContent:has(> .game-details-actions)` is `overflow: hidden`, the `.game-details-actions` list
takes the rest (`flex: 1`, `min-height: 6em`, its own `overflow-y: auto`; styles/13-game-details.css). The cover picker and the Proton
list draw into the same box without that list, so they keep the whole box scrolling. Every render calls `scrollGameDetailsFocus()`
(the focused row `scrollIntoView` nearest, a group's first row brings its heading, the first row scrolls the list back to the top, and
the outer box is reset to 0 — `scrollIntoView` would move it too). The e2e scenario "Game details: the env rows under an Advanced
heading…" forces a short box and fails without either.

**Directions:** the D-pad, and with it the left stick (`gamesPanelDirections(gp)` reads the D-pad buttons only — the stick is
folded into them for every view, [renderer/input.md](renderer/input.md#left-stick); the usual `edgeRepeat`) — in the root view
and in the RetroArch drill-down.

`get-game-details` (`{ key, kind, params, name, cover }` — **`name` is the RetroArch lookup key** [the playlist label of the database fields]; the renderer did not send it until 2026-12-05, the e2e now checks it) → `lib/games/game-details.js`: `launcher` (the `usage[key]` entry — a game's `spawnGame`
appId is exactly the key; RetroArch's shared counter is not per ROM, so none), `native` (the `NATIVE_PLAY`
table in `lib/games/game-info-service.js`: PCSX2/DuckStation `playtime.dat`, PPSSPP `[PlayTime]`, RPCS3
`persistent_settings.dat`, RetroArch's `.lrtl` runtime logs — [launchers/retroarch.md](launchers/retroarch.md#own-playtime-bookkeeping) —,
Steam `LastPlayed`, Lutris `lastplayed`), `file` (path + size; a folder for
Cemu/RPCS3 — asked in a `stat` process, `romFileInfo` of `lib/launch/rom-file-check.js`, SIGKILLed after `ROM_INFO_TIMEOUT_MS`, 3 s: a
game on a sleeping NAS gives `unreachable: true` → "NOT RESPONDING", not "NOT FOUND"; the shown cover is classified the same way, RPCS3's
is the game folder's own `ICON0.PNG`), `cover` (override path + whether active), `art` (the pictures' origin), `hero` (the manual background's path — [Covers](#covers)), `metadata`. UI (`games-panel-details.js`,
`gamesDetails` overlay — its fact rows `gameDetailsFacts` in `games-panel-details-facts.js`, the input + the rows' actions in
`games-panel-details-input.js` — ✕ on a row = a `GAME_FEATURE_ROWS` select or one `DETAILS_ACTIONS` row by its id): big cover, source badge, ★ state, facts (playtime — the native measurement wins and
its source is named, otherwise the launcher-started one; last played = the later of the two; launches;
file + size, "NOT FOUND" or "NOT RESPONDING"; where the cover and the background come from — [above](#where-a-picture-comes-from) —, and where a
manual cover would go), actions Launch / Pin–Unpin / Collections / Launch options / Choose cover /
Remove the manual background (only with one) / Hide / the
Advanced group / Back (▲▼ + ✕, held □ = pin, ○/PS back; the opening □ is in `enterStates`, so the sidebar's on-press □ does not pin).
**Docked** (`gamesDetails.open(entry, { docked: true })`, `gameDetailsDocked`): the same view as the lower half of the home screen's
game page ("game strip at the bottom" — [renderer/sidebar.md](renderer/sidebar.md#game-strip-at-the-bottom-and-the-game-page)): no
Launch / Back rows, ▲ on the first row closes it too, the opening ▼ is in `enterStates`; only the frame is re-styled
(`styles/sidebar/08-sidebar-game-page.css`).

**Metadata** (`lib/games/metadata/game-metadata.js` — `get(kind, params, name)` / `screenshot(kind, params, index)` over a
**provider table** (`providers`: steam, heroic, retroarch + the registry emulators **from their descriptor's `metadata` field**:
`{ gametdb: { db, query, rowKey, rowTdbId, paramKey } }`, `{ nlib: { titleId, rowTitleId } }`, `{ recomp: { entry, cachedImage, key } }`,
`{ rdb: { system, serial, rowSerial } }` or `{ psGameDb: { file, serial, rowSerial } }`,
**+ its `screenshots(params, name)` field** — lib/launchers/emulator-sources/`<id>-source.js`;
a new emulator needs no branch in game-metadata.js, and `npm run new-emulator` lists the field among the manual steps); the details
overlay shows developer / genres / year / max. players / achievements among the facts, the sidebar layout's games view uses
everything but the players):
- **Steam** (`lib/games/metadata/steam-metadata.js`, verified on the test machine 2026-11-30):
  - offline, the client's own caches: `userdata/<id>/config/librarycache/<appid>.json` — an array of `[key, { version, data }]`:
    `achievements.data.nAchieved/nTotal`, `descriptions.data.strSnippet`, `associations.data.rgDevelopers[].strName`. **Only for games
    whose library page was opened in the client** (on the machine: achievements 42 games, a description 1). Several accounts → the
    newest copy wins.
  - screenshots: `userdata/<id>/760/remote/<appid>/screenshots/*.jpg` (+ `thumbnails/`) → `{ count, thumbs, full }` (`thumbs` = the
    newest 3, the thumbnail copy preferred; `full` = every full-size original, newest first, ≤ 500 — the sidebar's zoomed viewer). **Not verified live** (no screenshots on the machine) — the documented layout, fixture-tested.
  - the hero (landscape): `appcache/librarycache/<appid>/library_hero.jpg` **or the newer clients' `<appid>/<sha1>/library_hero.jpg`**
    (111 games of the machine had only this form — the old flat-only lookup missed them; `findInSubdirs` of steam-library.js).
  - the `logo` (only with a hero): `logo.png` in the same two layouts (`findSteamLogo`) — the hero is text-less, the client lays this
    transparent title art over it (on the machine 2026-12-04: 743 logos for 852 heroes). The client's own logo position is not read — the card
    puts every logo bottom-left.
  - **online, only with the `coverDownload` switch**: the public store API `appdetails?appids=<id>&l=hungarian|english` →
    `short_description` (markup stripped), `genres`, the year from the localized `release_date.date`, `developers[0]`. Disk cache
    `covers/steam-store/<appid>-<lang>.json` (`{ fetchedAt, data }`, 30 days; a "no such app" answer 3 days; a failed request is not
    cached and keeps the old data) — under `covers/`, so "Clear cache" drops it. Measured live: ~0.5 s, then ~3 ms from disk. The local
    snippet / developer win over the store's. The binary `appinfo.vdf` is **not** read (the store covers genre/year).
- **Heroic** (`lib/games/metadata/heroic-metadata.js` `createHeroicMetadata`; GOG / Epic / Amazon by the entry's `runner`; all offline,
  each file mtime-cached, a missing one is an empty layer; the three layers merge field by field — measured on the machine 2026-12-05:
  ~110 ms for the first look of every store, then ~1 ms):
  1. Heroic's library copy (`parseHeroicStoreMeta`): `gog_library.json` [`games`] / `legendary_library.json` / `nile_library.json`
     [`library`], ≈ 7 MB for Epic — `developer`, `extra.about.description` (Amazon: the top-level `description`; ≤ 700 chars; one that
     merely repeats the title is skipped), `extra.genres` (GOG + Amazon), `extra.releaseDate` → year (Amazon), `extra.storeUrl`, and
     the landscape `art_cover` as `hero` **only if Heroic already cached it** (`images-cache/sha256(url)` — no download).
  2. **Amazon:** nile's own `nile_config/nile/library.json` (`parseNileLibrary`, an array of entitlements by `product.id` = the
     `appName`) — **its long `product.description` wins**: Heroic's copy only has the store blurb (14 of the machine's 100 Amazon games
     read "New game each week with Prime"); + developer, genres, `releaseDate`.
  3. **GOG + Epic:** Heroic's GOG gamesdb cache `store_cache/gog_api_info.json` (`parseGamesDbCache`; ≈ 7 MB, keys
     `gog_<appName>` / `epic_<appName>`, the GOG Galaxy gamesdb answer Heroic keeps per opened release) **only fills gaps** — the
     year (the game's `first_release_date`, else the release's; 347 of the 350 GOG games), and for an Epic game whose library
     description is just its title: the localized `summary` (HTML — markup stripped), genres, developer. Epic has entries only for
     the games whose Heroic page was opened (on the machine: the 2 installed ones). Its screenshot URLs are never used (screenshots
     are only the launcher's own).
- **RetroArch**: genre / developer / year / max. players (+ a description where there is one — PlayStation) from **RetroArch's own
  content database** (`lib/games/metadata/retroarch-metadata.js` + `retroarch-meta-index.js`: the `.rdb` files on the machine — no network, no switch — joined with
  the playlist by CRC / serial in the scan worker into `covers/retroarch-meta/<System>.json`, keyed by the playlist label; details:
  [launchers/retroarch.md](launchers/retroarch.md#details-metadata)). **No `hero`** (user decision 2026-12-05): libretro has no
  landscape cover art, its `Named_Snaps` is an in-game picture — the selected tile, the backdrop and the details keep the portrait
  boxart, as for a game with no art at all. **A `hero` is landscape COVER art only** (Steam hero, Heroic art, nlib banner, the
  RecompLauncher banner) — never a screenshot; the screenshot row is RetroArch's own captures (below).
- **Dolphin / Cemu / melonDS / RPCS3 — GameTDB** (`lib/games/metadata/gametdb-metadata.js`, user decision 2026-12-02: English text is fine in the
  Hungarian UI — no key-less source has Hungarian): one zipped XML per platform — `wiitdb.zip?LANG=EN&GAMECUBE=TRUE&WIIWARE=TRUE`
  (**without `GAMECUBE=TRUE` the GameCube games are missing**, measured), `wiiutdb`, `dstdb`, `ps3tdb` (0.5–3 MB zipped, 5–10 MB XML).
  - **Background, after the startup warmup** (`refreshGameMetadata` — main calls it from the warmup's `onDone`): for each platform
    WITH games (the `loadGames` rows, warm by then) the zip is downloaded into `covers/gametdb/<db>.zip` — only with the `coverDownload`
    switch, again after 45 days; a failure keeps the old zip. The scan worker (`SCAN_SOURCES.gametdb`, ~80 ms for Wii+GC) extracts the
    machine's own games into `covers/gametdb/<source>.json` (`{ version, zipMtimeMs, entries: { <key>: meta | null } }`); re-indexed only
    when the zip changed or a game is new. The details view **only reads this index** (no network, no XML); a key the index lacks triggers
    one background re-index per run.
  - Keys: Dolphin `gameId` (disc header), melonDS `gamecode`, RPCS3 `titleId` (the serial, = the GameTDB id), **Cemu: the entry's
    `titleId` is the key, the GameTDB id is the `meta.xml` `product_code` last 4 + `company_code` last 2** (`WUP-P-ARPE` + `0001` →
    `ARPE01`, verified on real files; `cemu-library.js` `parseMetaXml` → the row's `productId`).
  - Fields: the EN `<synopsis>` (≤ 700 chars, entities decoded), `developer` (or the publisher), `genres` (`action rpg` → `Action RPG`,
    max 4), the `<date year>`. **A PAL row often has an empty EN synopsis** → the same game's other-region row (`familyKey`: the id
    without its region character; PS3 serials have none) fills the missing fields. Coverage measured 2026-12-02: Wii ~4100 / 5000, Wii U
    ~2570 / 2860, DS ~3480 / 8460, PS3 only 242 / 10 766 (mostly developer / genre / year only).
- **DuckStation — its own game database** (`lib/games/metadata/ps-gamedb-metadata.js`, descriptor `metadata.psGameDb`; verified on the
  machine 2026-12-06): the `gamedb.yaml` shipped inside DuckStation (~5 MB, ~10,800 entries; `duckstation-library.js`
  `duckstationGameDbFile`, the file the names come from) — the serial's `metadata:` block (`ps-game-db.js` `parseGameDbMetadata`):
  developer (else publisher; a YAML `\\` unescaped), genre `Action / Adventure` → its parts (the `** DEMO **` marker dropped, max 4),
  the `releaseDate` year, `maxPlayers`. No description. The file is read once and indexed by its top-level keys in one pass
  (`gameDbOffsets`, ~10 ms), again only when its size / mtime changed (a DuckStation update); a lookup is a slice of its own block.
  Unused for `PS_GAMEDB_IDLE_DROP_MS` (2 min) the text + index are dropped (2026-12-09 — they were held for the whole run). No
  network, no switch, no cache file. On the machine: 90 of 92 games with genre + players.
- **PCSX2 / PPSSPP — RetroArch's database by serial** (`lib/games/metadata/rdb-serial-metadata.js`, descriptor `metadata.rdb`; PCSX2's own
  `GameIndex.yaml` has no metadata): `Sony - PlayStation 2.rdb` / `Sony - PlayStation Portable.rdb` from RetroArch's database folders
  (the same lookup as RetroArch's own details — `retroarchRdbDirs` / `findRdbFile`), joined with the machine's serials in the scan worker
  (`SCAN_SOURCES.rdbSerialMeta` → `indexRdbSerials` → retroarch-meta-index.js `joinPlaylistWithRdb`: the serial's own rows first, then the
  title's other versions — the PS2 database keeps the genre on one region's row) into `covers/rdb-meta/<source>.json` (`{ version,
  rdbPath, rdbSig, entries: { <serial>: meta | null } }`). `rdbSerial` writes a serial the database's way (PPSSPP's `ULUS10041` →
  `ULUS-10041`). Re-indexed after the startup warmup (`refreshGameMetadata`) when the database changed or a game is new; a serial the
  index lacks → one background re-index per run; the details view and the filter only read the index. **No RetroArch databases on the
  machine → no data.** Coverage (2026-12-06): the PS2 database has description + genre + players on ~4,700 of 13,500 rows; the PSP one a
  genre on ~2,600 of 7,460 but a player count on 8 and a description on 5 — PPSSPP: 39 of the machine's 51 games with details, 1 with
  players.
- **The three worker-built indexes (RetroArch, GameTDB, rdb-serial) share one store:** `lib/games/metadata/metadata-index-store.js`
  — the versioned `<cacheDir>/<key>.json` (another `version` reads as missing → rebuilt), the mtime-checked memory copy (RetroArch keeps
  at most 4 systems), one rebuild per key at a time (`lib/single-flight.js`), the `[<tag>] <key>: N games indexed, M with details` log
  line, and `missed(key, missKey)`: one background re-index per unknown lookup per run. Each provider keeps only its own inputs and
  signature fields (`zipMtimeMs` / `rdbPath` + `rdbSig` / + `lplSig`).
- **The two per-game web answers (nlib, the Steam store) share one disk cache:** `lib/games/metadata/remote-json-cache.js` — one
  `{ v, fetchedAt, data }` file per game, refetched (switch on) once older than `ttlMs(data)` or of an older `version`; one download
  per file at a time; a failed download / unusable answer keeps the old data. Steam passes `storeMisses` (an unknown appid is stored as
  a miss, retried after 3 days instead of 30); nlib does not (its 404 is the shared cover miss cache's). **With `storeMisses` the parser
  must tell a miss from garbage:** `parseStoreAppDetails` returns null only for the store's own `success: false` and THROWS for an
  unusable 200 (a `null` / HTML body — the old rate-limit answer): a null there would overwrite an expired good copy for 3 days.
- **Ryujinx — api.nlib.cc** (`lib/games/metadata/nlib-metadata.js`, the covers' server): `/nx/<titleId>` JSON → description, developer (else
  publisher), `category` minus `Other`, year from `releaseDate`, `screens.count`; disk-cached `covers/ryujinx-meta/<titleId>.json`
  (30 days), prefetched in the background after the warmup (JSON only). The **banner (1920×1080, ~0.5 MB) as `hero`** is downloaded on
  the game's first details request into `covers/ryujinx-meta/<titleId>/` (~0.1 s, measured) — its URL is **built from the title id**,
  never taken from the answer. Unknown title → 404 → the shared miss cache. **Its screenshots (`/screen/<n>`) are NOT used** (user
  decision 2026-12-04, see "Screenshots" below; until then the first three were downloaded and the zoomed viewer fetched the rest on
  demand over a `get-game-screenshot` channel — removed; `screen-*.jpg` files left in that folder from then go with "Clear cache").
- **RecompLauncher — its own catalog copy** (`lib/games/metadata/recomp-metadata.js`, descriptor `metadata.recomp`; verified on the machine
  2026-12-03): `cache/pc-catalog.json` (read by `recomplauncher-library.js` `catalogEntryFor`, the same memo as the names/covers) →
  description = the recomp's own `description`, else its `blurb` + the original game's `about.summary` (IGDB text; ≤ 700 chars, English
  only); developer = the recomp's `author` (who made the port), else `about.developer`; genres + year = the original game's `about`. The
  landscape `hero`: RecompLauncher's picture cache (`cache/img/…`, usually there — its game page shows it), else downloaded once from the
  catalog address into `covers/recomplauncher-meta/<recompId>-hero.<ext>` **only with the switch on**. The hero is the store page's
  text-less banner (1920×620 `hero_web` — e.g. HeyListen's is a close-up of a tapestry, it reads as a random in-game picture on its
  own), so its `logo` comes too (`project_logo`, else `logo` — a transparent PNG, ~1000×800; same cache / download path,
  `<recompId>-logo.<ext>`; only with a hero). A game of a series uses its own `about`/`hero`/`logo` (with its own hero, never the
  series' logo) and the recomp's text. No screenshots (the catalog's `media` holds links, not pictures).
- **Screenshots — only what the launcher / emulator saved ITSELF** (user decision 2026-12-04: no picture from an outside source, nothing
  downloaded): Steam's `760/remote` folder (above) and, for the emulators, `lib/games/metadata/local-screenshots.js` `listScreenshots`
  over the folders the descriptor's `screenshots(params, name)` gives (a `<x>ShotDirs` of `emulator-screenshots.js`; RetroArch's from
  game-metadata.js) — images only, newest first by mtime, `{ count, thumbs, full }` like Steam's (an emulator has no thumbnail copies:
  `thumbs` are the full files, the row's `<img>` decodes them `async`). Async I/O (a "next to the ROM" folder may be on NFS). The
  naming was **read from each emulator's source** (2026-12-04; the machine's folders were all empty, so fixture-tested only):

  | Emulator | Folder | A game's files |
  |---|---|---|
  | RetroArch | `retroarch.cfg` `screenshot_directory` (empty / `default` or `screenshots_in_content_dir` → next to the ROM; `sort_screenshots_by_content_enable` → `<dir>/<ROM folder name>`) | `<ROM name w/o ext>-YYMMDD-HHMMSS.png` (`auto_screenshot_filename` off: `<ROM name>.png`); a packed ROM: the member's name, or the archive's (cores that take the archive) |
  | PCSX2 | `inis/PCSX2.ini` `[Folders] Snapshots` (default `snaps`) + its subfolders ("organize by game": `<title>/`) | `<title>_<SERIAL>_<YYYYMMDDHHMMSS>[_(n)].<png\|jpg\|webp>` — matched by the **serial** (the subfolder title may be localized) |
  | DuckStation | `settings.ini` `[Folders] Screenshots` (default `screenshots`) | `<title> YYYY-MM-DD-HH-MM-SS[ (n)].<ext>`, or anything dated in the `<title>/` subfolder ("in game folder" formats); `<title>` = its game list title = the gamedb name the library shows |
  | PPSSPP | `PSP/SCREENSHOT/` | `<DISC_ID>_NNNNN.<jpg\|png>` (homebrew without a disc id: none) |
  | Dolphin | data root `ScreenShots/<GAMEID>/` (+ the flat fallback / old style `ScreenShots/<GAMEID>[-_]…`) | every image |
  | RPCS3 | `screenshots/<TITLE_ID>/` | every image (`<TITLE_ID>_screenshot_<date>.png`) |
  | Ryujinx (Ryubing) | `<config>/screenshots/` | `<title>_YYYY-MM-DD_HH-MM-SS.png`; `<title>` = Ryujinx's own `games/<titleid>/gui/metadata.json` title (else the shown name) |

  File-name sanitizing on Linux: PCSX2 / DuckStation `/`, `*`, control characters → `_`; Ryujinx only `/` (and NUL). **None:** Cemu
  (one shared `screenshots/` folder, `Screenshot_YYYY-MM-DD_HH-MM-SS[_GamePad].png` — no game in the name, so it cannot be attributed),
  melonDS (no screenshot feature), Heroic / Lutris / RecompLauncher (no folder of their own). A new emulator: a `<x>ShotDirs` + the
  descriptor field ([launchers/README.md](launchers/README.md#adding-an-emulator)).
- **Not available:** achievements outside Steam (RetroAchievements would need an account); descriptions of the DuckStation and PPSSPP
  games, of many PCSX2 games and of most RetroArch games (the libretro databases have them for PlayStation / PlayStation 2 only; every description database needs an API key or account — IGDB, TheGamesDB, MobyGames, ScreenScraper; a
  Wikipedia title search was rejected as too unreliable); landscape art for the emulators other than RetroArch / Ryujinx (they keep the
  portrait cover on a blurred fill).

The details overlay shows `hero` as a blurred background; the sidebar layout's games view uses it as the selected game's landscape card +
the screen backdrop. A `logo` (Steam, RecompLauncher — only sent with a hero) replaces the card's name text (`.sb-tile-logo`); the
backdrop stays without it (the big title is right below). The overlay also opens straight from the sidebar's games view (△) — `syncOnClose` then syncs the home screen's
`buttonStates` (`HOME_EDGE_KEYS`), not the panel's.

## Versions of a RetroArch game

With `retroOneVariant` on, a RetroArch row is the representative of its title and carries `variants` (every
version, best first — [launchers/retroarch.md](launchers/retroarch.md#duplicates-and-variants)).
`focusedGameEntry()` passes them on (main's `cleanGameEntry` drops the field, so favorites / collections never
store it). The details view shows **"Versions (n) ▸"** right under Launch (`renderer/games-panel/games-panel-variants.js`):
✕ opens the list (★ = pinned, the shown one tagged), ✕ on a version **switches the card to it**
(`showGameDetailsEntry(variantEntry(…), 'variants')`: its own key / ROM path / cover, the per-game rows
reload) — Launch, Pin, Hide, the cover and the per-ROM rows then apply to that version. Pinning a version
makes it the list's representative from the next query on. The place memory finds a collapsed title by any
of its versions' paths (`openRetroSystem`).

## Cover badges

A game's cover shows one small badge for each launch feature that will **really** be on for it. Each feature counts its global
default, not only the game's own choice. The badges sit in one row in the bottom-right corner, in this order: Proton, performance
overlay, frame generation. They appear on the Games panel cells (grid, ALL view, RetroArch drill-down) and on the sidebar strip tiles.
`renderer/games-panel/games-panel-badges.js` `gameCoverBadges(key)` builds the row (`<span class="cover-badges">`) from the
`GAME_FEATURE_ROWS` badges, right to left in the table order. Every feature file adds its own `<img class="cover-badge …">`:

| Badge | When | Data (fetched at startup, refreshed on change) | Picture |
|---|---|---|---|
| Proton (`protonBadge`, games-panel-proton.js) | a Heroic / Steam game with a Proton runner and at least one switch active: ours or the client's own (`active` of `resolveProtonSwitches`) | `get-proton-games` → `{ games: [key], badge }`: main walks Heroic's `GamesConfig/*.json` (`listHeroicAppNames`) + the wrapped Steam games; refreshed after a details change and a `protonDefaults` push | Proton's logo from the user's Steam cache, keyed transparent ([proton.md](proton.md#cover-badge)), else `assets/icons/proton-badge.svg` |
| Overlay (`mangohudBadge`, games-panel-mangohud.js) | the game's own choice `true`, or no choice + the default on + a source that takes env features (`coverBadgeKeyTakesEnv`: `retroarch-rom:` or a `<kind>-game-` key whose kind passes `gameEnvFeaturesSupported`) | `get-mangohud-games` → `{ defaultOn, games, badge }`; refreshed after a details change and when the default flips in Settings | MangoHud's installed icon with its background dropped ([mangohud.md](mangohud.md#cover-badge)), else `assets/icons/mangohud-badge.svg` |
| Frame generation (`frameGenBadge`, games-panel-frame-gen.js) | a multiplier is set for the game | `get-frame-gen-games` | Lossless Scaling's duck ([frame-gen.md](frame-gen.md#cover-badge)) |

Some rules hold for every badge:
- **A Steam game shows none of them unless its Steam launch option runs the env wrapper** (`steamKeyWrapped`,
  games-panel-steam-env.js; `get-steam-env-games` at startup and after each game, the details row updates it too) — without the
  wrapper nothing reaches the game ([proton.md](proton.md#steam-games)).
- **Pictures that are someone else's brand are never shipped.** Main finds them on the machine and passes a `file://` URL. With
  `badge: null` the renderer falls back to our own SVG.
- A change re-renders through `rerenderCoverBadges()`, which redraws the home view and an open Games panel.
- The cell title gets right padding for one, two or three badges (`.cover-badges img:nth-child(n)`, styles/16-cover-badges.css), so
  the name never runs under them. **A new badge** = a `<x>Badge(key)` in its feature's file + one tag in `gameCoverBadges` + the
  padding rule for one more `nth-child`.
- Size: 1.15rem on the panel cells and 1.7rem on the sidebar tiles (styles/sidebar/02-sidebar-games.css). The user asked for them
  small (2026-12-03), so they do not cover the art.

## Playtime reminder, place memory

- **Reminder** (`playtimeReminder`, 0 / 1–4 h): when **today's** (local date) launcher-started playtime reaches
  the threshold, returning from a game shows a toast ("TODAY 2h 5m OF PLAY — TIME FOR A BREAK",
  `playtimeReminderText`, from `onAppClosed`; the `app-closed` payload carries `todayMs`). **Deliberately no
  notification during play:** the launcher is behind the game then, "Do not disturb" would mute it, and a
  `notify-send` would clash with it.
- **Place memory:** on close (○ or a game launched from the panel) `createOverlay`'s `onClose` saves the source,
  query, focused row **by key** (`gamesRowKey()`) and the RetroArch drill-down system + ROM
  (`captureGamesPanelMemory()`); the next **parameterless** `openGamesPanel()` returns there (a card-menu open
  of a specific source starts fresh). A launch main holds for a launcher restart reopens the panel this way
  ([launching.md](launching.md#heroic-with-frame-generation-or-mangohud)). This run only (user decision, no config key). `applyPendingGamesFocus()`
  keeps looking for the key until the row appears (the RetroArch set loads in the background); any user
  navigation clears the pending key — **every user focus move goes through `focusGamesRow(i)` /
  `moveGamesFocusToTop()` / `switchGamesSource(id)` (games-panel.js)**, which drop the pending key in one place
  (the plain `setGamesPanelFocusIndex` / `setGamesPanelSource` setters are for clamping and the e2e harness). The remembered system is
  looked up among the **root rows** (`gamesPanelRows` — under a △ filter / search the RETRO chip lists ROMs flat, without system rows)
  and its ROM in the **shown** system list (`systemGamesView()`, the one the focus indexes — hidden ROMs / a filter drop rows). From the
  open until the first render, and on the "list failed" / "no games" screens, `gamesPanelVisibleRows` is empty: input there acted on the
  previous list's rows (✕ launched a game not on screen). Settings also keeps its category + item focus. **In e2e, any scenario
  that assumes a fresh panel opens with `gamesPanelMemory = null;`.**

## Steam and Heroic launch notes

- **Steam:** the first design bypassed `child.on('close')` with a manual "PS = back to the launcher", because
  `steam steam://rungameid/<appid>` returns at once with `exit 0` when a Steam client is already running (the
  `/usr/bin/steam` wrapper forwards over `~/.steam/steam.pipe`), so `close` does not mean the game closed. The
  user did not want that; the final solution follows the existing "Steam Big Picture" launcher card: the normal
  `spawnGame()` with `-gamepadui -tenfoot steam://rungameid/<appid>` — it starts Big Picture **and** the chosen
  game, and on exit the launcher returns via the usual `bringToFront()`. Verified with a controller.
  `isSteamRunning()` (`steam.pid` + `kill(pid, 0)`) is only used for logging. Seen, launcher-independent: a KDE
  crash dialog from Proton's `wine64-preloader` after closing a game — harmless, Proton/Wine level.
- **Heroic:** `heroic://launch?appName=<appName>&runner=<runner>` (found by inspecting Heroic's `app.asar`;
  `parseHeroicUrl` finds the `heroic://` arg anywhere in argv) with **`--no-gui`**, which Heroic itself uses in
  its non-Steam shortcut generator: headless, and the launch **blocks until the game closes**, then exits — so
  here, unlike Steam, `close` really means the game closed and the normal `spawnGame` model fits. `runner`
  values (`gog`/`legendary`/`nile`) equal the `runner` fields in Heroic's `store_cache/*_library.json`, so no
  translation. Verified with GOG + Epic; Amazon was not installed on the test machine.
- **RetroArch:** `flatpak run org.libretro.RetroArch -L <core> <rom>`; fits the `launch-app` model unchanged (the
  `retroarch` process is the running emulator). `SYSTEM_CORES` is the intersection of the flatpak's
  `share/libretro/info/*.info` and the actually installed `cores/*.so` — not guesswork; the playlists' own
  `default_core_path` is empty everywhere on the test machine. No PSP core is installed; PSP goes through the
  separate PPSSPP launcher.
