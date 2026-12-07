# Sidebar layout (the home screen)

Code: `index.html`, `renderer/sidebar/*` (`sidebar-menu.js`, `sidebar-game-details.js`, `sidebar-games.js`, `sidebar-favorites.js`,
`sidebar-collections.js`, `sidebar-views.js`,
`sidebar-sections.js`, `sidebar-shot-viewer.js`, `sidebar-render.js`, `sidebar-home.js` — ES modules like the whole renderer:
[overview.md](overview.md#file-layout-and-modules)), `styles/sidebar/*` (`02-layout` rail + content · `03-games` strips,
details, shot viewer · `04-grids` grids, popups, hint row · `05-settings` the docked Settings · `06-color-schemes`; the tokens: `styles/01-base.css`). **The only home screen** since
2026-12-02 — the earlier classic carousel layout is on the `classic-ui` git branch ([../history.md](../history.md)). How the shared
renderer reaches it: [overview.md](overview.md#home-screen-homeview); the helpers around it (launcher menu, quick power,
screensaver, splash): [home.md](home.md). The visual target is the design mockup set kept with the project's private notes
(1920×1080, "10-foot" distance).

## Contents

- [Status](#status)
- [Structure](#structure)
- [Input](#input)
- [Favorites order](#favorites-order)
- [Look](#look)
- [Color schemes](#color-schemes)
- [Settings and the setup wizard](#settings-and-the-setup-wizard)
- [Known limits](#known-limits)

## Status

Built step by step. **Done:** (1) the frame — the entry page, the left menu (collapsed / widened), the
header (title, controller badge, clock), the button hint row, Settings from the menu; (2) the **launcher grids** (Launchers =
launchers + emulators, Multimedia, user-made sections), the **launcher popup** (launch / its games / settings — the shared card
menu, the one place of every per-launcher setting), the launcher **categories** + the **user-made sections**, the media catalog
entries; (3) the **Games view** (below); (4) its **data sources**: Steam achievements, screenshots, genres / year / description (the
store API under the cover switch), the hero in the newer Steam cache layout, Heroic GOG/Amazon art — see
[../games-panel.md](../games-panel.md#details-view). Open items: [the list below](#known-limits).

## Structure

- **Menu** (`#sbMenu`, `sidebar-menu.js`): `sidebarItems()` top to bottom — Favorites, Games, the user's **game collections**
  (`gameCollections`, right after Games — user decision 2026-12-04), Launchers, Multimedia, the user-made sections (`customSections`)
  (collections and sections: their own icon, `custom: true`, □ = edit; `section: true` → a content view), "＋ Custom section" (dashed),
  Settings (`bottom: true`, opens the shared Settings panel). **More rows than the height → the rail scrolls** (`overflow: hidden auto`,
  no bar; `renderSidebarMenu` keeps the focused / active row in view — ~11 rows fit at 1080p). State: `sbState` — `.section` (the view on screen), `.menuOpen`, `.menuFocus`.
  **The startup view is Games (recently played), NOT the top row** (user decision, 2026-12-02: Favorites on top, but the launcher still
  opens on the recent games) — `sbState.section` starts as `'games'`, L2/R2 wrap over the whole list incl. Favorites. Collapsed = a 6.5rem icon rail, the
  program logo (`assets/logo/logo.svg`, `.sb-brand`, not focusable) on top, the active section's icon on a mint tint; open = 25rem,
  the logo + the program name, labels, the focused row filled mint, the content dimmed
  (`body.sb-menu-open`).
- **Views** (`#sbView`, `sidebar-views.js`): `sidebarViewFor(id)` → `{ titleKey | title, render(), move(dx, dy, repeated),
  activate(), alt?(), square?(), squareHold?(), back?(), locked?(), hints() }` (the full contract: the `SidebarView` typedef there).
  `squareHold` present → □ goes through `edgeHold` (a short □ then fires on **release**); `back()` true = the short ○ was consumed
  (otherwise the menu opens); `locked()` true = L2/R2 and the global hint chips are off. `move` returns `true` (moved) / `false` (blocked edge — ◀ at the left edge opens the menu,
  but **not** on a held repeat, so scrolling to the start does not fall into the menu) / `null` (nothing happened, no
  feedback). The games view is the "Recently played" strip (`sidebarGameTiles()` — a resume tile, the recent games, and the
  closing "All games" tile = the Games panel, the agreed place for the full library).
- **Game strip views** (`sidebar-games.js`, `createSidebarStripView({ titleKey, labelKey, tiles, emptyKey, title?, reorder? })` — each
  with its own `state` `{ focus, zone, action }`; e2e / user-guide scripts set `sbGamesView.state.focus` etc.; the selected game's
  `get-game-details` cache + the facts shown from it: `sidebar-game-details.js`): `sbGamesView` (below) and
  **`sbFavoritesView`** (`sidebar-favorites.js`) = the pinned games (`sidebarFavoriteTiles(gamesPanelFavorites, gamesHiddenGames)` — no
  running-game tile, hidden ones left out, "All games" last; empty → the `.sb-empty` note how to pin) in their **stored order**, which
  the user sets by hand ([below](#favorites-order)). Same selected-landscape card, details, buttons, □ = details
  overlay (where the Pin row pins / unpins → `homeView.onFavoritesChanged()` redraws). Data: `loadFavoriteGames()`
  (games-panel-favorites.js) in `refreshSidebarGames()` — init, every `running-changed` push (cover downloads), a session end.
- **Game collection views** (`sidebar-collections.js`, `sidebarCollectionView(id)` — one strip view per collection, built once and
  kept, so its focus survives `homeView.render()`): the collection's games (`sidebarCollectionTiles` — hidden ones left out) + "All
  games", the header title = its name (the strip factory's `title()` getter), the `.sb-empty` note how to add one (details →
  Collections). `body[data-sb-section="collection"]` = the favorites' glow. A game goes in / out in its details' Collections row; every
  change arrives through `applyGameCollections` → `homeView.render()` ([../games-panel.md](../games-panel.md#game-collections)).
- **Games view** (`sbGamesView`): the "Recently played" strip = `sidebarGameTiles(recent, session)` — the
  running game ("back to it", `resumeRunningGame`) + `get-continue-games` (every launcher's recent games) + the closing "All games" tile
  (the Games panel). The **selected** tile is landscape (the `hero` of its details — Steam hero / cached Heroic `art_cover` — else
  its portrait cover contained on a blurred fill; a text-less hero with a `logo` [Steam, RecompLauncher] shows that title art
  bottom-left in place of the name — `has-logo`; a broken logo file → `wireSidebarIconFallbacks` drops it and the name is back), the
  others portrait; the screen backdrop (`#sbBackdrop`, the view's
  `backdrop()`) is the same art, sharp (no blur — user request 2026-12-03) + darkened. Below it: name, launcher · developer, description (≤ 3 lines, CSS clamp),
  buttons "Launch game" + "LAUNCHER <name> open" (`gameLauncherIdOf`: the entry's `kind` is the launcher id, `custom` → its
  `launcherId`; only if that launcher is added), and a stats card with playtime (the client's own measurement first) + last played
  (`sidebarLastPlayed`: today / yesterday / N days / a date) + the achievement progress bar + up to 3 screenshot thumbnails with "+N"
  (focusable since 2026-12-02 — see "Screenshot viewer" below). The subtitle is "launcher · genres (≤ 2) · year · developer". **What has no data is not shown.** Details come from `get-game-details` lazily (debounced 150 ms, cached per key). **A refresh
  (`refreshSidebarGames`: session / running / recent-list pushes) only marks them stale** (`sbDetailsStale`, `sidebarDetailsLookup`):
  the stale copy stays on screen until the fresh one arrives, which redraws only if it differs — clearing the cache blanked the hero,
  description and playtime for ~150 ms, three times after each game (a live screencast, 2026-12-03). `renderSidebarView` also
  skips writing an HTML identical to the last one (`sbViewHtml`; ~16 redraws follow a game's end, most identical) — so **nothing
  else may write into `#sbView`**, only read it. Input: ◀▶ strip, ▼ to the buttons (◀▶ between them, ▲ back), ▶ past the last button = the screenshots
  (zone `shots`, ◀ from the first one back to the last button, ▲ = the strip), ✕ = launch (on a button: that button; on a screenshot:
  zoom),
  **□ = the full details overlay** (`gamesDetails.open(entry)`), **△ = the full game list** (`openGamesPanel()`; user decision
  2026-12-02 — earlier △ was details). There is no quick button for the
  game's launcher (user decision): it is the second button. The strip leaves out the individually hidden games
  (`sidebarGameTiles(…, gamesHiddenGames)`), so details → Hide drops the game from here too (e2e "details → Hide").
- **Launcher grids** (`sidebarGridView`): the groups of a view (`sidebarGridGroups`: Launchers = `launcher` + `emulator`,
  Multimedia = `media`, a user section = its id) → `sidebarGridLines` (each group's launchers by `l.category` + a closing
  "＋" tile, wrapped at `SB_GRID_COLS` = 5) → `sidebarGridStep` (◀▶ in the line, ▲▼ keep the column / clamp, across
  groups). Both pure and tested; the focus is kept per view (`sbGridFocus`). A card: the launcher icon on an accent-tinted
  tile, name, `hint` (or "● RUNNING"). **✕ on a launcher / emulator = the popup** (`openCardMenu(id, 'actions')`: Launch /
  Its games / Launcher settings ▸), **✕ on a media / user-section card = launch** (user decision, after the two
  mockups), **□ = its settings** everywhere (user decision 2026-12-03 — earlier △; △ only undoes a removal); ✕ on "＋" = Settings → Launchers with the add wizard open and the group's
  category preset (`openLauncherAddFor`). The grid views are cached per id (`sbGridViews` — the input asks for the view on every
  frame); `homeView.render()` drops them (`forgetSidebarGridViews`).
- **User-made sections and game collections** (`sidebar-sections.js`): "＋ Custom section" and □ on such a menu row open one form
  popup (`#sbSectionOverlay`, own `createOverlay`, reached by gamepad.js through `homeView.overlays`): Name (on-screen
  keyboard — opens at once for a new one), for a new one **Content** (✕: Programs = a launcher section ↔ Games = a game collection;
  an untouched default icon follows: star / folder), Icon ▸ (a 5-column grid of `SB_SECTION_ICONS`, shared by both), Create / Save,
  Delete (armed). The kind picks the IPC (`save-custom-section` / `save-game-collection`, …); an existing row's kind is fixed.
  Programs go into a section with the launcher settings' Category ▸, games into a collection in their details. A deleted section's
  launchers return to their default category (main); a deleted collection only drops its list; either on screen falls back to Games.
  Main side: `lib/ipc/launcher-sections-ipc.js` (`set-launcher-category`, `get-custom-sections`, `save-custom-section`,
  `remove-custom-section`; the "a default category is not stored" rule is `withLauncherCategory` of `lib/launcher-list/launcher-list.js`,
  also used when adding a launcher with a preset category).
- **Home registration** (`sidebar-home.js`): `setHomeView({ … })` (the contract in `state.js`) — `renderSidebar()` (`sidebar-render.js`) =
  menu + view (title, `body[data-sb-section]` for the ambient glow color) + hints. The hint rows (home, shot viewer, the docked
  Settings) are built by `hintChipsHtml(rows, cls)` (controller-labels.js).
- **Shared elements**: the clock and the controller badge are the shared `#clock` / `#controllerStatus`, re-positioned into
  the header row (`styles/02-home.css`).
- **Screenshot viewer** (`renderer/sidebar/sidebar-shot-viewer.js`, `#sbShotOverlay`; a `homeView.overlays` entry, so gamepad.js dispatches it and `sidebarKey` feeds it the keyboard): the focused thumbnail's ✕
  opens ONE screenshot over the whole screen (opaque, the home hint row steps back), ◀▶ / the left stick step over **all** of the
  game's screenshots — the details' `screenshots.full` (`sidebarShots` / `sidebarShotSlots`: a thumbnail opens its own full copy, "+N"
  opens the 4th; "+N" is focusable only when `full` is longer than the thumbnails), counter `i / n`, □ / △ = the shown screenshot
  becomes the game's manual cover / background (`set-art-from-screenshot`, the strip tile's `entry` passed in by `openShotViewer`;
  the chips only for a game with an override key and a `.png/.jpg/.webp` that loaded — [../games-panel.md](../games-panel.md#covers);
  a toast, then `refreshSidebarGames()`), ✕ / ○ close (`syncOnClose` =
  `HOME_EDGE_KEYS`, so the closing ○ is not a home tap). The list is only the files the launcher / emulator saved itself (nothing is
  downloaded — [../games-panel.md](../games-panel.md#details-view)); a file that no longer loads (deleted since the details were read)
  shows `sidebar.shotFailed` instead of the image (the `<img>` `error` event).

## Input

- Menu open: ▲▼ (repeat, no wrap on repeat) = step, ✕ or ▶ = open the row. Content: the view's directions + ✕.
- **A short ○ = back**: content → opens the menu, menu → closes it. It arrives as `homeView.onBack()` from the shared
  `handleHomeCircle()` (gamepad.js): `edgeHold` on `buttonStates.circle` — a tap fires on **release**, a hold is the TV-mode
  exit (`tvExitHold`, the progress bar only appears after `HOLD_MS`). The sidebar handlers never read ○ themselves —
  otherwise the press edge (close) and the release tap (open) would fight.
- The ○ that **closed** a panel must not count as a tap: every overlay closing back to the home screen syncs
  `HOME_EDGE_KEYS` (renderer/state.js) into `buttonStates`, and `edgeHold` ignores a button already held on entry (e2e
  checks it).
- **L2/R2** = previous / next section (wrapping, `sidebarSectionStep`), the menu stays closed. Select = Settings, Start =
  system menu, PS combos, L1/R1 volume: unchanged (global). There is **no quick button for "open the game's launcher"** (user
  decision) — it is reached from the game details / the launcher grid.
- Keyboard fallback (`sidebarKey`): arrows / Enter / Space like the pad, **Esc = back** (consumed, so it does not quit); `t` = △,
  `d` = □, `m` = held □ (the favorites' move).

## Favorites order

The Favorites strip's order is the `favoriteGames` array's order (a new pin goes to the front); the user rearranges it by hand
(backlog Ú9, user decision 2026-12-05 on the buttons):

- **Held □** (`HOLD_MS`) on a game tile **picks it up** (`squareHold` → `sbFavoritesReorder.grab`); a short □ stays the details overlay
  (on release now, `edgeHold`). Its tag reads `◀ Move ▶` and the other tiles dim (`.sb-tile.moving`, `03-sidebar-games.css` —
  **no lift**: the strip's box clips anything above the focus ring, e2e `sidebar-10b-favorites-move`; the `aria-label` says it is being
  moved).
- **◀▶ moves it** one place per step (held = repeat, stops at the ends — no wrap). An **individually hidden** favorite (not on the strip)
  **keeps its slot**: a step swaps with the nearest *visible* neighbor (`stepFavoriteOrder`). ▲▼ do nothing meanwhile.
- **✕ (or □) puts it down and saves**: `gamesPanelFavorites` takes the new order at once, then `set-favorite-order` (keys only) writes
  it (`lib/recent/favorite-games.js` `setFavoriteOrder` — keys validated, an entry the keys do not name stays in front, an unchanged
  order is not written; a failed write → `{ ok: false, list: <stored> }` → the old order back + `toast.favoriteOrderFailed`).
- **A short ○ cancels** (the game goes back where it was; `view.back()` consumes the ○, the menu does not open). **L2/R2 are off** and
  the hint row shows only Move / Drop / Cancel while moving (`view.locked()`); △ (Games panel) is ignored.
- While moving, the strip is a **draft** (`sbFavMove.keys`, every favorite's key incl. the hidden ones) laid over the stored list
  (`applyFavoriteOrder`) — a `refreshSidebarGames()` meanwhile (a `running-changed` / cover push) does not undo the move; a game
  unpinned meanwhile ends it. The draft is in memory only until the drop.
- Only the Favorites strip moves (the `reorder` option of the strip factory); the recent strip and the game collections do not. The
  Games panel's `★ FAVORITE` chip follows its sort mode, not this order.

## Look

Design tokens on `:root` in `styles/01-base.css` (background `#0b0d12`, text `#f2f4f8` / `#a3abba` /
`#c9cfdb`, focus mint `#5ee0b8` as a 5 px ring = `--focus-shadow`, Space Grotesk headings + Inter text — **local** variable woff2 files in `assets/fonts/` (latin + latin-ext, the
Hungarian double-acute letters are in latin-ext; SIL OFL, the licences next to them), so the offline kiosk looks right too). The same tokens color the **shared** surfaces (Settings, Games panel, keyboard, toast, loader); the
panels are flat and rounded (no neon border). **One style layer** (2026-12-06): the shared `styles/NN-*.css` rules carry the final look
themselves — the former override file (`styles/sidebar/01-sidebar-base.css`, which re-set ~80 classic-look declarations of the same
selectors) was merged into them, verified by a computed-style snapshot of 44 scenes × the 5 colour schemes (identical). Sizes are **rem =
the design's 1080p px / 16**. The root size: `clamp(9px, min(1.481vh, 0.8333vw), 34px) × --ui-scale` — the narrower of height and width
(16 px at 1920×1080, 32 px at 4K), with a low floor. A 15 px floor made the layout ~30 % oversized on the 1280×800 laptop panel
(verified 2026-11-30: rem 15 → 10.67 there, the games view's buttons then sit ~170 px above the hint row); the panels' widths (Settings,
game details, keyboard, the Games panel covers) are in rem for the same reason. The
Games panel's source chips (`.games-filter-chip`) are flat pills (Inter 1rem, the active one filled mint like the
primary button, `margin-bottom: 1rem` before the games — user request 2026-12-02). The
page's **scrollbars** are thin rounded light thumbs on a faint track (`::-webkit-scrollbar*` in `styles/01-base.css` — NOT `scrollbar-color`,
which in Chromium switches the `::-webkit-` rules off and gives no rounding; an element with its own `scrollbar-width`, like
`.sb-view: none`, ignores them), and `#gamesPanelContent` keeps `0.75rem` from the bar on the right. The
hint row's button circles are filled per pad family (`data-pad` = `activeControllerType()`: PlayStation colors by default,
the Xbox ones for an Xbox pad); the glyphs follow the controller type like everywhere (`btnIcon`). The hold-○ TV-exit bar
(shared `#exitProgress`) is a flat rounded card in the hint row's place (bottom right, the `.sb-progress` track, red fill, no glow) —
while it shows, the hint row steps back (`body:has(#exitProgress.visible) .sb-hints`; e2e `sidebar-01b-tv-exit-hold`).
The "Shutting down" screen after the hold (shared `#exitLabel`) is the layout's blurred dark scrim with a centred, sentence-case
Space Grotesk title under a red power badge (a `::before` with an inline SVG — the shared markup stays identical), no uppercase
neon (e2e `sidebar-01c-shutting-down`).

## Color schemes

Settings → Appearance → **Colour scheme** (`colorScheme` pref, 2026-12-06): **mint** (the default — the base tokens above), **ocean** (blue),
**amber** (orange), **oled** (true black, no ambient glow) and **light**. One token block each in
`styles/sidebar/06-sidebar-color-schemes.css`, switched by `<html data-color-scheme>` (`renderer/settings/settings-color-scheme.js`
`applyColorScheme`; no attribute = mint); it is a `createPrefSelectSubview`, so ◀▶ in the item list tries the schemes live, and the startup
`load()` of the pref views applies the saved one (behind the boot splash, so there is no flash). The picker's rows carry a **swatch** with
the row's own `data-color-scheme` — the blocks match any element, not only `:root`, and a small `mint` block repeats the base values the swatch
draws (`test/contracts/color-schemes.test.js` keeps it equal to `styles/01-base.css`).

**The rule that makes schemes work: no colour literal in a stylesheet.** Everything derives from the tokens: the translucent lines / fills
are `color-mix(in srgb, var(--ink) N%, transparent)` (`--ink` = white on the dark schemes, near-black on light), the accent / danger tints
`color-mix(… var(--accent|--accent2) N% …)`, the scrims `color-mix(… var(--bg) N% …)`, the UI shadows `color-mix(… var(--shadow) N% …)`
(`--shadow` is a soft translucent blue-grey on light), warnings `var(--warn)`, the section glows `--sb-glow-*` + `--sb-glow-opacity`.
**Exceptions** (they sit on game art / pure black in every scheme): the cover badges and their gradients, the controller button circles of
the hint rows, the screensaver, the MangoHud preview's fake game screen, the boot splash. The contract test fails on a white / mint / cyan
/ scrim `rgba()` literal outside them. A new scheme = a block in the scheme file + `COLOR_SCHEMES` (lib/prefs.js) + `COLOR_SCHEME_ROWS` + its
`sv.colorScheme*` label in both i18n tables. (The classic layout's 15 themes are on the `classic-ui` branch; these schemes are a redesign,
not a restore.)

## Settings and the setup wizard

- **Docked Settings** (`renderer/settings/settings.js` + `styles/sidebar/05-sidebar-settings.css`):
  the shared `#settingsOverlay` fills the content area next to the rail instead of a centered popup — the rail stays visible with its
  Settings row marked, the title sits in the header line (the clock + controller badge stay above it), the categories have icons +
  item counts (`SETTINGS_GROUP_ICONS`), the item list is a card on the right and every row shows its **current value**. Zones:
  categories → items → subview, with location memory; the item list and its input:
  - **Quick actions** of the factory views (`settingsQuick(item)` → the view's `isOn()` / `toggle()` / `summary()` / `step(d)`,
    [overview.md](overview.md#settings-view-factories)): a `createPrefSelectSubview` row = **◀▶** steps the value (held = repeat,
    clamped), a yes/no row = an on/off **switch**, **✕ / ▶** flips it — no subview opens (user decision,
    [settings.md](settings.md#yesno-rows--a-switch-in-the-item-list)). A plain `createSelectSubview` only
    shows its value (choosing may have side effects: the sleep timer re-arms). Any other row: ✕ / ▶
    opens its subview, ◀ = back to the categories. The rows: label · value (mint) · `◀ ▶` / `▸`, or label · switch.
  - **L2/R2** = the previous / next category (wrapping), in the category AND the item list (not inside a subview). ▶ on a category =
    into its item list, like ✕.
  - **○ goes back step by step and finally CLOSES** (user decision: back to where Select / the menu came from — not to the rail menu).
  - A toggle's value is loaded lazily on the first `isOn()` (the list redraws when it arrives); a value changed meanwhile (a main
    push, a quick action) redraws the list through `refreshSettingsItemsIfShown()`.
  - The hint row = `settingsHintRow()` (▲▼ … L2/R2), the filled pad circles of the home hints (`data-pad` is copied onto
    `#settingsPanelHint` by `renderSidebarHints`). The subviews keep their own hints and markup; only their CSS is re-sized.
- Setup wizard: Language → Keyboard → Launchers → Game folder → Monitor → Audio → Controller (+ the button-layout frame step) — [settings.md](settings.md#setup-wizard).

## Polish

- **Game counts** on the launcher cards (the design's "128 games"): `launcherGameCounts` (games-panel-sources.js — the same
  launcher → source table as the launcher popup's "Its games" check, `LIST_GAMES_SOURCES_BY_LAUNCHER`) over the main side's TTL-cached list queries
  (`list-games` → Steam / Heroic's three stores / Lutris, `list-retroarch-systems` summed, `list-emulator-games` per added emulator,
  `list-custom-games` per launcher) — fetched when a grid renders, at most once a minute (`SB_COUNTS_TTL_MS`). No count → the catalog
  hint.
- **The launcher popup sits next to its card** (`openAnchoredCardMenu` → `sidebarPopupPosition`: right of the card, left when it does
  not fit, kept on screen; `#cardMenuOverlay.anchored` with `--pop-x/--pop-y`, a lighter dim) — **only its small `actions` page**
  (`#cardMenuOverlay[data-page="actions"]`). The settings page and its sub-pages open in the middle, 40rem wide with tighter rows
  (user decision 2026-12-06: RetroArch's 10 settings ran ~350 px off the bottom next to a tile of the second row).
- **Startup splash**: the same `#bootSplash` markup + `styles/08-boot-splash.css`; `renderer/boot/boot-splash.js` waits for the rail
  `#sbMenu` to get its rows.
- **First-use tip** `sidebarHome` (renderer/home/tips.js; ○ = menu, L2/R2, □, △, held ○, Start).
- **The "All games" panel (△) is the full list only — no "Recently played" strip at its top** (user decision, 2026-12-02: the
  Games view already is the recently played list).
- The section form popup has the keyboard fallback too (arrows / Enter / Esc as synthetic pad presses, `sidebarKey`).

## Known limits

- No first-paint skeleton (the rail and the views are drawn by the renderer; the splash covers the start).
- **Not verified on the machine yet** (only offscreen e2e): the real pad feel of the ○ tap vs. hold, L2/R2, the anchored popup, the
  game counts on real libraries.
