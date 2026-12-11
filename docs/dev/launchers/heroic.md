# Heroic (GOG / Epic / Amazon)

`lib/launchers/heroic-library.js`. Part of the merged root list.

- **Config root:** Heroic is a flatpak here (`com.heroicgameslauncher.hgl`), so the config is
  `heroicConfigRoot()` = `~/.var/app/com.heroicgameslauncher.hgl/config/heroic/` (through `appConfigRoot`).
- **The installed fact comes from the store tool's own installed list, never from the library cache.** Each store
  has two files: the installed list (GOG `gog_store/installed.json` → `installed[].appName`; Epic legendary's
  `legendaryConfig/legendary/installed.json` → the keys, `{ app_name, title, is_dlc, … }`; Amazon nile's
  `nile_config/nile/installed.json` → `[].id`; DLCs skipped) and a library cache
  (`store_cache/{gog,legendary,nile}_library.json`) used only for titles/images (Epic falls back to the installed
  entry's `title`). **The cache's own `is_installed` is unreliable** (a GOG DLC package said `true`). The three stores are one `STORES`
  table in `findInstalledGames`; a library cache (megabytes for a big Epic library) is parsed again only when its mtime + size changed,
  and only the title + art URLs of each app are kept (`libraryIndex`, 2026-12-09).
  **⚠️ `store_cache/{legendary,nile}_install_info.json` is NOT an installed list** — it caches the install dialog's
  download/size info of the games whose dialog was opened (it was read until 2026-12-03: only 2 of 13 installed Epic
  games were listed). A store that was never used (Amazon) is skipped best-effort.
- **Covers:** Heroic downloads the library's `art_square` (portrait) → `art_cover` (fallback) URL into
  `<heroicRoot>/images-cache/`, the file name being **`sha256(<url>)` hex** (reverse-engineered from
  `app.asar`'s `getImageFromCache`). Epic's `art_square` is often not cached → `art_cover` (landscape).
  `libraryEntriesByName(data, listKey)` (`'games'` GOG, `'library'` legendary + nile) feeds the lookup.
- **Launch:** `flatpak run com.heroicgameslauncher.hgl --no-gui heroic://launch?appName=<appName>&runner=<runner>` — both values
  `encodeURIComponent`-ed (an `&` in the name cannot add a parameter), the runner only `[a-z0-9_-]`.
  The `heroic://` URL format was found by searching Heroic's `app.asar` (`strings`/byte offsets; no docs).
  `--no-gui` (which Heroic itself uses for its non-Steam shortcut generator) = headless, and the process
  **blocks until the game closes**, so `close` really means the game ended and the normal `spawnGame`
  model fits (unlike Steam). `runner` ∈ `gog`/`legendary`/`nile` equals the `runner` field in Heroic's own
  cache, no translation. Verified for GOG and Epic; Amazon not available for testing.
- **Recent:** launch-time recorded (`recentGames.heroic`), `meta` built by `heroicMeta(appName, runner, name,
  cover)`. In the recent bar the Heroic item's `kind` is always `heroic`; the store is `params.runner`.
- **Metadata** for the details view: the store's `<store>_library.json` (developer, description, genres, store URL), Amazon's
  own `nile_config/nile/library.json` (the long description) and the GOG gamesdb cache `store_cache/gog_api_info.json` (GOG + Epic:
  the year and the gaps) — see [../games-panel.md](../games-panel.md#details-view). Each layer file is re-read only when its mtime
  changed, and concurrent asks share one read (`layer()` — the filter's facets build asks for every Heroic game at once).
