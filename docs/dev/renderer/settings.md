# Settings panel, setup wizard, shared pickers

Code: `renderer/settings/*` (`settings.js` = the frame — state, zones, the input dispatcher —, `settings-columns.js` = the two columns' drawing (the
category list + the item list with the quick values, `settingsQuick`), `settings-columns-input.js` = the two columns' gamepad input, `settings-subview-kit.js` = the shared sub-view building blocks —
`setSubviewFrame`, the hint chips, `renderSubviewError`, `renderFlatSections`, `settingsSwitchRow` —, `settings-list-subview.js` = the list
sub-view factory, the other shared pickers / factories (`settings-select`, `settings-toggle`, `settings-dir-browse`,
`settings-simple-prefs`), `settings-menu.js`, `settings-search.js` — the frame and the kit stay in the folder's root; `<topic>/settings-<id>.js`
= one sub-view each, by topic: `launchers/` (the launcher list, the add wizard, variants, ROM folders, order, updates), `games/` (view,
frame generation, MangoHud, Proton, playtime, the emulator setup, ROM folder access), `devices/` (Bluetooth, controllers, Wi-Fi),
`interface/` (look, language, keyboard layout, screen filter, tips, accessibility, feedback), `output/` (audio, the startup display,
TV mode), `system/` (update, backups, transfer, diagnostics, log, power)),
`renderer/setup-wizard/*` (`setup-wizard.js` core + one file per bigger step).

## Contents

- [Panel structure](#panel-structure)
- [Adding a sub-view](#adding-a-sub-view)
- [List subviews](#list-subviews)
- [Navigation and edge gotchas](#navigation-and-edge-gotchas)
- [Panel size](#panel-size)
- [Search and descriptions](#search-and-descriptions)
- [Notable sub-views](#notable-sub-views)
- [Setup wizard](#setup-wizard)
- [Directory browser and manual launcher path](#directory-browser-and-manual-launcher-path)

## Panel structure

Three zones: the left column (`#settingsMenuList`) always lists **only the categories**; the right column
(`#settingsContent`) alternates between the focused category's **item list** and the actual **sub-view**. The state
`settingsZone` ∈ `'categories'` | `'items'` | `'content'` (+ `'search'`) decides which dispatcher
`handleSettingsInput()` calls (not `settingsView`, which is a sub-view id in `'content'` and `null` otherwise).
`settingsGroupIndex` is the previewed category; the left list and the right item list always mirror it regardless
of the zone — only the `.focused` frame goes to the zone's side (`.settings-item.active` marks the previewed
category even after focus moved right).

- **Eight categories** (`SETTINGS_GROUPS`; ordered by expected frequency; reorganised 2026-12-05, user decision): `sound`
  Sound (output, BT audio devices, volume step/limit, navigation sound) · `games` Games · `apps` Launchers · `devices`
  Controllers (BT controllers, main controller, controls, the on-screen keyboard layout — moved here from Appearance 2026-12-10 to make
  room —, rumble, idle disconnect, turn off on quit, PS + Select) · `tv` TV mode (startup display
  & audio, displays & TV/CEC, exit hold, start on controller, apps to close on controller start — right under its switch —,
  start at login, always on top, do not disturb) · `look` Appearance (size, colour scheme, game strip at the bottom, language, brightness, night mode, accessibility, tips — brightness / night mode only
  filter the launcher's own surface) · `energy` Power and network (Wi-Fi, Power management, Sleep timer, Auto sleep,
  Screensaver — the screensaver stays next to auto sleep: the two idle steps are set together) · `system` System (+ Clear
  cache: maintenance). Place a new item **by its role**; **at most 8 items per category** (`settings-views.test.js`).
  A per-launcher setting does not get a Settings item at all: it is a row of the launcher menu (melonDS ROM folders too). The panel is **docked** next to the sidebar's rail (icons, item counts, values in the list,
  quick ◀▶ / ✕, L2/R2 — [sidebar.md](sidebar.md#settings-and-the-setup-wizard)).
- Menu labels are `tr('group.'+id)` / `tr('menu.'+id)`; the `label` fields in the tables are only an HU fallback;
  sub-view bodies use the `sv.*` prefix; the common `▲▼ nav / <verb> / back` hint is `subviewHint(confirmKey)`.
- **Navigation:** categories ▲▼ = switch category (the right side previews the item list live, without entering —
  the user's wording: "when I land on a main item, all its settings appear on the right"); ✕ = items zone (+
  `settingsItemsButtonStates = { cross: true }`, because the entering ✕ is still down and would otherwise enter the
  sub-view too — fixed 2026-09-14; ▶ likewise: `{ right: true, heldRight: true }` — the held ▶ that entered does not
  step the focused row's quick value ◀▶, not even past the repeat delay, until released); ○/PS = `closeSettings()`.
  Opening the panel (`enterStates: { cross: true, right: true }`) treats the sidebar menu's still held ✕ / ▶ the same way. Items ▲▼ = focus, ✕ = `enterSettingsItem()` — **or, on a
  yes/no row, flips its switch in place** (see below) —, ○/PS =
  `backToCategories()` (not closing). Content: the view's own handler, ○/PS = `backToSettingsMenu()` (back to the item
  list, not closing). **Only from the category list does ○/PS close the panel.** There is no live preview at
  sub-view level (only category level).
- Every sub-view has its own `renderXxx()` (writing into the shared `#settingsContent`/`#settingsPanelTitle`/
  `#settingsPanelHint`) and its own `handleXxxInput(gp)` with its own `*ButtonStates` (never share), the latter calling
  `navList(gp, states, { count, move, onSelect, onBack })` — **a list sub-view gets all of the below from `createListSubview`**
  ([List subviews](#list-subviews)); the rules here are for the views with their own logic.
- **Opening a sub-view = `setSubviewFrame({ title, hint?, skeleton? })`** (title + `subviewHint` + loading indicator in
  one call). A hint that differs from the list's is written by the view itself.
- `openXxxView()` async functions: after each `await`, (a) `if (settingsView !== '…') return` (a stale-render
  guard), (b) `if (!res.ok) { renderSubviewError('…'); return; }` — `list-*` handlers return `{ ok, items }`. Before the
  `await`: `loadingBlock()`. At 0 items: `emptyState(title, hint)`.
- **Long lists scroll:** `.settings-panel { max-height … }` and `.settings-list { flex: 1; min-height: 0; overflow-y: auto
  }` (without `min-height: 0` a flex column would not shrink below its content); every `renderXxx()` ends with
  `scrollSettingsFocusIntoView()` (`requestAnimationFrame` + `scrollIntoView({ block: 'nearest' })` on
  `.settings-item.focused`) — **a new sub-view's render must call it**.
- **HTML escape:** `renderXxx()` builds `innerHTML` from strings — any non-code text (device name, sink description,
  launcher name) is escaped — markup is built with `safeHtml` (icon/SVG markup as `rawHtml(...)`, renderer/overview.md).
- **Related views share code:** `bt-headset` and `bt-controller` use one generic `openBtDeviceView(kind)` /
  `renderBtDeviceList(kind)` / `toggleBtDevice(kind)` / `handleBtDeviceInput(gp, kind)` quartet with per-kind state in
  `btState = { headset: {…}, controller: {…} }` (so edge states don't collide) — follow this when two views are 90 % the
  same. Pairing from the UI: `btNavRows(kind)` = paired devices → "🔍 Find new device" → found devices; `startBtScan`
  (`bt-scan`, resolved by the `bt-scan-result` push, input locked while `scanning`) / `pairBtFound` (`bt-pair`,
  `busyMac`).
- **Place memory:** Settings keeps its category + item focus within a run (`onOpen` does not reset); it never
  re-enters a sub-view by itself.

## Adding a sub-view

Two places: (1) a `SETTINGS_MENU` row `{ id, label, group }` in `settings-menu.js` (the menu tables; `settings.js` is the frame) (`group` an existing category; also the
i18n keys `menu.<id>` **and** `menu.<id>.desc`), (2) **a simple preference view = one factory call in
`renderer/settings/settings-simple-prefs.js`** (`createToggleSubview` / `createPrefSelectSubview` with `pref:` —
[overview.md](overview.md#settings-view-factories)); anything with its own logic = `renderer/settings/<topic>/settings-<id>.js` (the folder of its topic, above) + its `<script src>` (after
`settings.js`, before `ipc.js`) that registers `SETTINGS_VIEWS['<id>'] = { open: openXxxView, handle: handleXxxInput }`
(the registry is declared empty first in `settings.js`; the registering line stays a **literal**, which
`test/contracts/settings-views.test.js` matches at source level). `enterSettingsItem()` / `handleSettingsInput()` work
from the registry — there are no id branches. The test fails if a menu id has no registration (or vice versa) or a
`group` does not exist.

## List subviews

**A list subview = one `createListSubview({ … })` call** (`renderer/settings/settings-list-subview.js`, loaded right after
`settings-subview-kit.js`); its file keeps only what differs — the rows, a row's inner HTML, what ✕ does — and registers
`SETTINGS_VIEWS['<id>'] = { open: view.open, handle: view.handle }`. The factory owns the skeleton every hand-written list repeated (and
where the small bugs came from: a missing `.catch`, a wrong hint, no stale guard):

- **the frame**: `tr(titleKey || 'menu.<id>')` + the hint (`hint`: the confirming verb's tr key, default `hint.select`; `null` = ▲▼ +
  back only, a read-only list; a function = the whole hint HTML) + the loader while `load()` is pending;
- **the entry edge state** `{ cross: true }`, ▲▼ (`navList`, held = repeat), ○/PS = `backToSettingsMenu`; a ▲▼ step only **moves the
  `.focused` class** (`moveFocusedRow`, `settings-subview-kit.js`) — a full `render()` only when the row count no longer matches, a row is
  armed or `busy()` (the add-launcher wizard's list steps do the same);
- **`load()`** (also on `reload()`, e.g. "✕ = refresh"): after the `await` a **stale guard** (`settingsView !== id` → nothing is drawn);
  `{ ok: false }` **or a rejection** → `renderSubviewError(tr(errorKey))` (a rejection also goes to the log as `settings:<id>`);
- **rows** (`rows(data)`, default `data.items`) or **`sections(data)`** (titled sections with one flat focus, `renderFlatSections`); no rows
  → `empty` (a tr key or the whole HTML); `head` / `foot` around them;
- **the focus**: `initialFocus(rows, data)` after every load (the current language / the default sink / the newest log line), and
  `keyOf(row)` keeps it on the same row when `setData(data)` replaces the data (a push, the live sink refresh) — the pure rule is
  `listFocusAfter`;
- **✕** = `onSelect(row, ctx)` — the focused row, or `null` on an empty / failed list (a refresh view reloads then too); `ctx` = `{ gp,
  data, render, reload, setFocus }`; **`armed: { onConfirm, onImmediate?, isRowArmed? }`** turns the rows into 2-step ones
  (`controller/armed-action-list.js` `createArmedActionList`: the 1st ✕ arms, the 2nd executes — power, settings backups, transfer,
  ROM permissions, clear cache); `busy()` ignores ✕ while an action runs and shows `busyHtml()`; `input(gp, states, ctx)` = the view's extra buttons (the log's L2/R2 /
  □). The returned object: `open`, `handle`, `render`, `reload`, `setData`, `setFocus`, `data()`, `rows()`, `focusedRow()`, `armed`.

On it: language, main controller, grid or list, playtime, log, audio output, button layout, launcher updates, power, settings backups,
transfer, ROM folder permissions, clear cache. **Not** on it (their own multi-mode logic, they use the row helpers only): Wi-Fi, Bluetooth,
TV mode, launchers, MangoHud, frame generation, emulator setup, startup outputs, save backups, diagnostics.

## Navigation and edge gotchas

- **Back is three levels** (view → items → categories → close). The target zone's key watcher
  (`settingsCategoryButtonStates` / `settingsItemsButtonStates`) did not run while focus was elsewhere, so the held back
  button/✕ is aligned with `syncEdge(…, ['cancel','cross'])`; **every sub-view's back branch must pass `gp`** to
  `backToSettingsMenu(gp)`, and `handleItemsInput`/`handleCategoriesInput` pass it on too. Selecting an item inside a
  view (e.g. ✕ on an audio device) closes the whole panel.
- **Forward needs it too:** every `open*View()` sets its own `xxxButtonStates = { cross: true }` on entry (as
  `startupOutputButtonStates` / `launchersViewButtonStates` do). Four views (`audio-sink`,
  `diagnostics`, `stats`, `log`) once forgot it, so the entering ✕ immediately triggered a second "select/refresh".
  A sub-zone **inside** `#settingsContent` that keeps reading *its own* edge object (e.g. `variantPick`/`customFlow` on
  `launchersViewButtonStates`, the games panel root↔retro-system on `gamesPanelButtonStates`) needs no reset — only
  switching to a *new/different* edge object does (like `flatpakBrowse.buttonStates`); on **leaving** such a
  separate-object sub-zone, `syncEdge` the object you return to (`closeFlatpakBrowse(gp)` does).

## Panel size

`#settingsOverlay .settings-panel` has a **fixed** `width`/`height` (`min(92vw, clamp(760px, 70.4vh, 1180px))` ×
`clamp(560px, 76vh, 960px)`) so switching views doesn't make the box jump with content length (lists scroll
inside), and `.settings-body` is **always a row** (menu left `flex: 0 0 32%`, content right `flex: 1`) — no `@container`
threshold, no single-column fallback, no user switch (the old `feedback.wideSettings` is gone; `data-pane` now only
mirrors input dispatch). **The `.settings-panel` base rule (`max-height: 82vh`, content-driven) is unchanged** because
8+ other popups reuse that class; the fixed size is scoped to `#settingsOverlay` and `#gamesOverlay` (the latter
**fullscreen**: `100vw × 100vh`, `max-height: none`, no border/radius/shadow — no darkened margin like the home screen).
**Scope any new popup's CSS by its own id.**

## Yes/no rows = a switch in the item list

User decision (2026-12-02): a yes/no setting is changed **right in the item list** — no On/Off sub-view to
step into. `settingsQuick(item)` (`settings-columns.js`) asks the row's view for `isOn()`: `undefined` = not a switch (▸ sub-view),
`null` = a switch still loading (dimmed `.pending`), `true`/`false` = its state. Such a row is drawn by `settingsSwitchRow()`:
label + **`settingsSwitch(on)`** (`settings-toggle.js`) at the end; ✕ (and ▶) calls the view's `toggle()`, the
hint says "Toggle". Which rows: every `createToggleSubview` without `warning` (start on login / controller connect, always on top,
do not disturb, cover download) **and a `createMultiToggleSubview` while exactly ONE of its rows is visible** ("Displays & TV" on a machine without CEC — the row is then named after that one switch, `quickLabel()`, e.g.
"Keep the other monitors on", not the group). A group with several switches (sound & rumble, accessibility,
CEC) stays a sub-view, but its rows show the same switch. A quick switch has **no** sub-view (`enterSettingsItem` skips a view
without `open`; a search hit on it lands on its row, items zone). **Exception, user decision (2026-12-06): a switch whose effect
needs a warning** (`warning:` — today only "Force close with PS + Select": the app may lose unsaved progress) shows its value as text
and ✕ opens its On / Off sub-view under the warning, so it is never flipped without the note being on screen.

The switch is **token only** (`styles/04-panels.css` `.settings-switch`): `--accent` fill when on, `--dim` outline when off,
`border-radius: calc(var(--card-radius) * 99)` (a pill); in a focused row the outline takes `currentColor`. The state is spoken via
a hidden `.sr-only` "On"/"Off" (the a11y announcer reads the row's text).

## Search and descriptions

- Every `SETTINGS_MENU` row has `menu.<id>.desc` (both tables, tested): a faint one-line description under the focused
  row (`.settings-item-desc`), `aria-description` for screen readers.
- **Search** (`renderer/settings/settings-search.js`): a "🔍 Search" row at the end of the category list (✕; Select still
  opens the regular settings) opens a docked live on-screen keyboard (`#settingsOverlay.kb-docked`, the games-search
  pattern); matches over menu titles + descriptions + the category name (`settingsSearchMatches`: accent- and
  case-insensitive, every word must match, title hits first); ✕ opens the sub-view (a yes/no hit: lands on its row in the
  item list instead) (`settingsZone === 'search'`, ○ = back
  to the opening zone). Its edge state `settingsSearchButtonStates` opens as `{ search: true, cross: true }` (the still-held
  Select/✕ must not reopen it).

## Notable sub-views

- **Startup output** (`startup-output`): one virtual combined list — monitors on top (`listMonitors()`), sinks below
  (`listAudioSinks()`), `settings-subhead` headers; the row `type` decides `setStartupMonitor` vs `setStartupSink`. Does
  not close the panel on selection. Monitors are identified by connector + resolution (`"DP-3 — 2560×1080"`) because
  `kscreen-doctor -j` gives no friendly names (`model`/`manufacturer` null).
  **"Keep this display?"**: if the chosen monitor was **not active** before the switch (the picture may go dark — a
  turned-off TV), `setStartupMonitor` puts `confirmMs` (15 s) into the `monitor-config-changed` payload and starts a
  **main-side** timer (the renderer may be on a dark screen, so the decision cannot depend on it); the renderer
  (`startMonitorConfirm`) shows a countdown bar and while it is open **only** ✕ (`confirm-startup-monitor`) /
  ○·PS (`revert-startup-monitor`) work. Expiry/○ → the previous `display.monitor` is written back (null → delete)
  + **`startupOutputs.maybePowerOnTv()`** (the previous one may be the CEC TV, which could have been turned off
  during the countdown — it stayed dark live, 2026-09-24) + `displays.restoreActiveMonitors(prevActive)` (pure core
  `activeLayoutPlan`); if the previous output is not connected, `revertRetryMs` (4 s) later one more try, then the
  visible monitor stays (also in the config; `monitor-config-reverted { kept: true }`). During a pending switch a
  newer choice keeps the **first** (proven visible) state as the restore target; `forceQuitCleanup` →
  `abandonPendingMonitor()` restores only the config, synchronously. **Serialised switching** (a live bug, 2026-09-24:
  repeated ✕ during a slow switch started 7 parallel `kscreen-doctor` chains within 1.5 s → several monitors stayed active):
  `setStartupMonitor` runs one switch at a time (`switchRun`), only the latest queued request runs after (`queuedMonitor`),
  an already reached state makes no kscreen/CEC call, and `verifyLayout()` reads the active monitors back and re-applies
  once (logged) on a mismatch; the renderer shows "SWITCHING…" and sends nothing until the reply.
  **The audio list refreshes while open** (`startSinkRefresh`, in `settings-audio.js`, shared with the Audio output view): the
  TV's HDMI speaker only appears once the TV woke — seconds after switching to it, or after its own remote — and it was missing
  until the view was reopened (live, 2026-12-05). The open view asks `listAudioSinks()` again every `SINK_REFRESH_MS` (2 s; not
  while `document.hidden`), re-renders only when the devices or the default changed (`sinkListKey`), keeps the focus on the same
  device, and stops by itself once `settingsView` is another view.
- **Launchers**: one combined list — active launchers on top (`(ADDED)` badge, all removable), the catalog's not-yet-active
  entries below (`common` first; `(INSTALLED)` / `NOT INSTALLED` from detection). ✕ on an active one: the 1st only arms
  (`launchersRemoveArmedId`, `.armed` + "ONCE MORE ✕…", `CARD_REMOVE_ARM_MS`; moving / □ / ○ disarms), the 2nd calls
  `removeLauncherWithUndo` (card-menu.js) → △ undoes while the toast is up — before 2026-12-02 a single stray ✕ removed
  instantly (it silently took Steam/Heroic/RetroArch); `launchers-changed` honours `suppressLaunchersToast` here too, so
  the generic "LAUNCHERS UPDATED" toast does not hide the undo toast. A
  catalog row: not installed + `flathubId` → `#launcherInstallOverlay` (in-app `flatpak install`, a progress bar, success
  → auto-add; the IPC first runs `flatpak remote-add --user --if-not-exists flathub …` — on Fedora flathub is often only a
  system remote and a `--user install` would fail otherwise; `LC_ALL=C` + `flatpakErrorLine`; `flatpak-install-progress` /
  `-done` pushes; **on entry every edge key of `launcherInstall.states` is `true`** (`enterStates`)); otherwise `addLauncher(id)`. Detection
  (`listLauncherCatalog()`, `{ ok, items }` — a failed one shows `err.launcherCatalog`) runs once on entry; `launchers-changed` rebuilds the
  rows from the **cached** catalog (focus restored by id; "LAUNCHERS UPDATED" toast, else "ORDER SAVED"). The list's HTML is the pure
  `launchersListHtml` (`settings-launchers-list.js`); the sub-flows over it (folder path, □ row menu, add wizard, ROM flows, variant pick)
  are ONE `LAUNCHERS_SUBFLOWS` table — the topmost open one both draws and takes the input. **"＋ Add other program…"** =
  `createLauncherAddFlow({ isActive, scroll, onClose })` (`settings-launcher-add.js`, lazily, own `buttonStates`; each step's title / hint /
  HTML is one `LAUNCHER_ADD_STEP_VIEWS` row in `settings-launcher-add-views.js`; the pure rules — id, filter, name guess, icon / category
  choices, payload, the step tables — are `settings-launcher-add-rules.js`): `source`
  (installed app / type a command / pick a program from a folder) → `apps` (`list-installed-apps`: flatpak + native
  `.desktop`, icon thumbnails, `FLATPAK`/`SYSTEM` + `(ADDED)` badges; **△ = filter** with the docked live keyboard, ○
  clears the filter first) **or** 3 `openKeyboard` steps (name → command → arguments; `askTypedLauncher`, `settings-launcher-add-typed.js`) **or** the folder source
  (`createLauncherAddFolderSource`, `settings-launcher-add-folder.js` — its own `browse` / `exec` state behind the wizard's one `folder`
  step): `createDirBrowser` → `find-launcher-executables { dir }` (no id: every executable in the folder) → pick → name (guessed from
  the file name) → `preview`: a card preview (icon + name + command line, `--preview-accent` frame) + rows Add / Name / Icon (the
  program's own icon / none / `assets/icons/*`) / Category (◀▶ or ✕: Automatic = the main-side default, the built-in
  ones, the user sections — `launcherAddCategoryChoices`; the sidebar's "＋" tiles preset it via `openLauncherAddFor(category)`
  → `open({ category })`; the payload's `category` is stored by main only when it differs from the default) / Colour (◀▶
  or ✕ over `CARD_ACCENT_PALETTE`). ○ steps back one
  step. Payload `launcherAddPayload(draft, launchers)` (pure) → `add-launcher` — a flatpak gets id `flatpak-<appid-slug>`,
  otherwise `customLauncherId(name)`; the own icon travels as `iconFile` and the main process imports it. A new
  add-source = a new step in this flow, not a new menu item. **□ on a row** opens the per-row menu
  (`settings-launcher-row-menu.js`: `launcherRowMenu` + the lazily created flows; `launcherRowHasMenu`): "Switch variant" (only
  if both are present) · "Set folder manually…" · "Clear manual folder" (a `nativeCmd` entry) · the custom ROM source
  (`launcherCanHaveRomSource`) · "ROM folders…" (melonDS: `launcherHasRomDirs` → `createRomDirsFlow`,
  `settings-melonds-rom-dirs.js`, the `melondsRomDirs` list); the catalog row shows the manual path. Both-installed → `openVariantPick(entry)` (`settings-launcher-variant-pick.js`; Flatpak (RECOMMENDED) / Native,
  `VARIANT_PICK_ORDER`) on the same `launchersViewButtonStates`.
- **Launcher order** (`launcher-order`): grab-and-drop. A grabbed element is moved by ▲▼ in the `orderList` array (no
  wrapping); ✕ grabs/drops; ○/PS drops a held item, with empty hands `commitOrder()` (IPC only on a real change) +
  `backToSettingsMenu(gp)` — the order is written when you go back, not on every move. A hand-rolled `edge()`, not `navList`.
- **Language** (`language`): ✕ = `setActiveLanguage(lang)` + `setPref('language', lang)` + a toast + `applyLanguageEverywhere()`.
- **Feedback** (`feedback` key) is three items: "Navigation sound" (`nav-sound`, Sound) and "Controller rumble" (`rumble`,
  Controllers) — each a ONE-row `createMultiToggleSubview` (`settings-feedback.js` `createFeedbackSwitch`), so the item list
  shows a plain switch that ✕ flips in place — and "Accessibility" (`settings-accessibility.js`:
  `motion`/`contrast`/`slowRepeat`/`screenReader`). One `feedbackState`; the `feedback` push redraws all of them
  (`renderFeedbackViews` + `renderAccessibilityView`). Rows are `{ key, labelKey }` with `sv.fb*` keys.
- **Statistics** (`stats`, `system`): read-only; `get-usage-stats` → resolved `usage` rows `{ key, kind, name, count, totalMs,
  lastSessionMs, lastLaunchedAt }` (`buildUsageStats()` names the `steam-game-*`/`heroic-game-*` ids from the cached library
  lists; then — and for every other `<source>-game-<id>` — the entry's own `name` booked at launch, the config's lists
  (recent / favorites / collections), finally "<launcher> · <id>"; a non-game key stays raw); sections "Launchers" + "Games" (top 15 by `totalMs`); `formatDuration()`; ✕ = refresh;
  **no reset** (the key can only be emptied by hand-editing). RetroArch is one aggregate row (the shared appId); Steam's time
  is the whole Big Picture client session (a note says so).
- **Diagnostics** (`diagnostics`): first a "Bug report" section with one action row, **"Save a bug report package"** (✕ →
  `export-bug-report` with the view's own query results as `devices` → a toast with the zip's path, 8 s;
  [../infrastructure.md](../infrastructure.md#bug-report-package)) — focused on entry, so it is found. Then read-only, 7 sections
  (Version / System commands / Displays / Audio devices / BT headset / BT
  controllers / Launcher catalog) — plus "Last start", "Graphical platform", "Desktop environment", "ROM folder access". The action
  rows are a table (`DIAG_ACTIONS`: glyph, "running" badge, what ✕ does), not branches. Version
  = `get-app-info` (`{ version, electron, node, chrome, gpu, ozone, desktop, formatDrift, backgroundErrors, execStats, … }`; the
  "External commands" row = `execStatsSummary(execStats)`: the spawn rate per minute since start + the three most spawned,
  [../infrastructure.md](../infrastructure.md#process-execution-and-logging); the "Installed copies" row = `installedCopiesRows(installedCopies)`:
  UP TO DATE / NOT INSTALLED (neutral) / a `tag-warn` "DIFFERS: <names>" followed by one plain row per fix command — the copy names
  through the `INSTALLED_COPY_KEYS` table, [../install-update.md](../install-update.md#installed-copies-the-drift-check));
  System commands = `get-selftest`, a missing row is a red `tag-warn` badge and the section ends with a **"＋ Install the
  missing ones"** row (✕ → `runHostPackageInstall()`; the wizard's "Done" step does the same with □ — `wizInstallMissing()`);
  the rest re-call the existing `list*` IPCs. Sections are `{ ok, items }` ("QUERY FAILED" on `ok:false`), built from the query
  results by `diagnosticsSections()` (`settings-diagnostics-sections.js`, with `execStatsSummary` / `installedCopiesRows`; the view's
  state, actions and input stay in `settings-diagnostics.js`). A new query = a new section object there. Version history is the root
  `CHANGELOG.md`.
- **Log** (`log`): see [../infrastructure.md](../infrastructure.md#process-execution-and-logging); on entry the **newest** line
  is focused, ✕ = refresh; on a terminal-less kiosk it is the only way to see why something did not start.
- **Update** (`update`, `system`): on entry `check-update` (`git fetch` + `status`/`rev-list HEAD..@{u}`/`diff --name-only`,
  `GIT_FETCH_TIMEOUT_MS` 25 s) → `deriveUpdateStatus`; UI "UP TO DATE" / "N NEW COMMITS" (+ an `npm install` notice if
  `package*.json` is touched) / "LOCAL CHANGES — update disabled" / "NO INTERNET"; ✕ (only `available`) → `apply-update`
  ([../install-update.md](../install-update.md)). Does **not** run at startup, only when the view is entered. After a pull,
  `pendingChangelog` shows a one-off "What's new" panel from the top of `CHANGELOG.md`
  (`renderer/changelog.js` `maybeShowChangelog()`, `get-changelog`, `dismiss-changelog`; only on a set-up install, after the wizard).
- **Power** (`power`, `settings-system.js`) — Power off / Reboot / Sleep with the two-step ✕ (`powerArmTimer` 3 s,
  `.settings-item.armed` red `--accent2`; ▲▼ or ○/PS disarm; a hand-rolled `edge()` through `createArmedActionList`); the main
  `system-action` handler calls `dispatchSystemAction`. **⚠️ `systemctl`, not `loginctl`** (`loginctl` has no
  `poweroff`/`reboot`/`suspend` subcommands, not even in systemd 259; both hit the same logind polkit action). The user's
  active local seat session + `wheel` lets polkit allow `org.freedesktop.login1.{power-off,reboot,suspend}` without a
  password **even to the launcher process** (`pkcheck --action-id … --process <launcher pid>` → `rc=0`, verified
  2026-09-10 although the launcher is started by the `systemd --user` watcher, not directly from the seat session — Fedora's
  logind policy authorises by any active local session of the user). On a machine without that, `systemctl` fails and the
  error toast says so. No success feedback (the machine is about to go down).
- **Sleep timer** (`sleep-timer`): Off/30/60/90 min through `navList`; **deliberately not in `config.json`** — it is a
  session-only state in the `createSystemPower()` closure (an auto-arming sleep timer at startup would be wrong on a kiosk;
  cleared on relaunch/crash-restart — accepted). A warning push (`sleep-timer-warning`) in the last minute; the reply
  `sleep-timer-changed { minutes, endsAt }`, pushed at its end too (also when a suspend outlived the deadline: no second suspend,
  `lib/system-power.js`). A persisted timer would be a separate decision.
- **Setup re-run** (`setup-rerun`): not a real view — its `open()` closes Settings and opens the wizard.
- **Bluetooth devices** (`settings-bt.js` + its list HTML in `settings-bt-list-html.js` + the pairing questions in `settings-bt-pair.js` + △ forget in
  `settings-bt-forget.js`): [../devices.md](../devices.md#bluetooth), [PIN pairing](../devices.md#pin-pairing), [forgetting](../devices.md#forgetting-a-device). **Wi-Fi** (`settings-wifi.js` + connecting in `settings-wifi-connect.js`): [../devices.md](../devices.md#wi-fi-nmcli); **Save backup** (`settings-save-backup.js`, in System since 2026-12-06 — Games was full): see
  [../launchers/README.md](../launchers/README.md#save-backup); **Emulator setup** (`settings-emu-setup.js`, Games; also the
  launcher menu's "Emulator setup…" row of an emulator): game folder, BIOS folder, BIOS copy, RetroArch scan, the checklist — the
  actions are the `EMU_SETUP_ACTIONS` table, the checklist words the `EMU_CHECK_TEXT` literal-key table
  ([../emu-setup.md](../emu-setup.md#checklist)); **ROM-folder permissions** (`settings-rom-access.js`, in the Launchers
  category since 2026-12-03 — it is a per-emulator flatpak setting); **Performance overlay** (`settings-mangohud.js` + its pure rows `settings-mangohud-rows.js` + its preview,
  value rows with ◀▶ and a second in-view list for the Custom elements: [../mangohud.md](../mangohud.md#settings-view)); **Proton**
  (`settings-proton.js`: the switch defaults on `createMultiToggleSubview`, rows from the pref's keys: [../proton.md](../proton.md)); **Games
  cache** (`settings-games-cache.js`, two-step confirm via `createArmedActionList`, whose `rows` may be a function and
  whose row `label` overrides `labelKey`); **Config backups**, **Settings transfer** (`settings-transfer.js`, import with a
  two-step confirm); **Games view** (`settings-games-view.js`: fixed rows — not narrowed to the detected launchers, so a
  not-yet-installed launcher's view can be set ahead — ▲▼ row, ✕ instant switch + persist, no close).

## Setup wizard

On first start (`get-setup-state` → `{ done: false }`, asked by `main.js` `initLaunchers()` afterwards) a standalone fullscreen
wizard (`#setupOverlay`, reusing `.settings-*` CSS) runs: **welcome → language → keyboard → launchers → game folder → startup monitor →
audio device → main controller → controls → done** (`WIZ_SEQ`). Files: `renderer/setup-wizard/setup-wizard.js` (the core: state,
overlay + loading, stepping, commit, input), `wizard-steps.js` (the pure step sequence: `WIZ_SEQ`, `wizStepInfo`, `wizStepFrom`,
`wizListNote`), `wizard-render.js` (`renderWizStep` + the hint row), the steps' rows: `wizard-choice-steps.js` (language, startup
monitor, audio device), `wizard-keyboard.js`, `wizard-launchers.js`, `wizard-games-folder.js`, `wizard-controller.js` (the controller
step's rows), `wizard-done.js`. A step's rows come from `wizRows()` (one `WIZ_STEP_ROWS` builder per list step); a step may add a note
above them (`WIZ_STEP_NOTE`) and a preview below them (`WIZ_STEP_PREVIEW`, called with `wizFocus` — redrawn with every focus move). `wizStepInfo(i, skipped)` (pure, tested) returns
`{ id, counter }` — only the "k / n" counter, **without `tr()`** (the label is resolved
by `wizStepLabel(id) => tr(WIZ_LABEL_KEY[id])`); the "real" steps are `WIZ_REAL`. A step can be **skipped by the state**
(`wizSkippedSteps()`): it is jumped over both ways and not counted (`wizStepFrom(from, dir, skipped)`, pure). (The Layout and Theme steps went with the
classic layout, 2026-12-02.)
- **Loading:** the lists, the stored choices and the catalog come in one `Promise.all` (`base`), `get-emu-setup` apart (`emu` — its
  game-folder probe waits up to 8 s on a sleeping NAS, and it held every list back). A step needs its queries (`WIZ_STEP_NEEDS`:
  launchers / games / done both — the game-folder step's skip depends on `emu` —, monitor / sink / controller `base`): until they
  answer it shows the loader and takes no ✕ / □ (`wizStepReady`), so the late answer can never overwrite a choice, and a ✕ click-through
  cannot commit empty lists (it sent `mainController: null` and erased the stored main controller, 2026-12-09). A reopened wizard's
  load counter drops the answers of the earlier opening.
- The `controls` step shows only the
`controlsHelpGridHtml()` grid (no focus; the panel is wider there via `:has(.controls-help)`, the e2e checks it fits without
scrolling). The **"Done" step checks**: `wizCheckSummary(wizChoices, wizData)` → ⚠ rows for chosen-but-not-installed launchers
and the self-test's missing commands (`WIZ_CMD_PURPOSE` says what each is for); □ installs the missing ones — the system commands
first, then the chosen launchers from Flathub in ONE transaction (`install-flatpaks`; the launchers are added by `finish-setup`,
[../emu-setup.md](../emu-setup.md#batch-install-in-the-wizard)).
- **Game folder step** (`wizard-games-folder.js`, only when a chosen launcher reads it — `wizGamesRelevant`): the current / suggested
  (an existing ES-DE / EmuDeck / RetroDECK folder, else `~/ROMs`) folder, "Another folder…" (`createDirBrowser` into the `#setup*`
  elements) or Skip; `finish-setup` applies it after the launchers ([../emu-setup.md](../emu-setup.md#the-game-folder)).
- **Launchers step:** the `list-launcher-catalog` rows with ☑/☐ (common first, then installed); **✕ toggles** (does not advance),
  a "▸ Next" row advances. **Default ☑:** the installed `common` ones + the already active launchers. `wizData.addLaunchers`
  (catalog ids) → `finish-setup` → copied into `customLaunchers` (the renderer silences the `launchers-changed` toast with
  `suppressLaunchersToast`; `finish-setup` answers an `addLaunchers` array with EXACTLY ONE push, even when nothing was new — a
  re-run that added nothing used to leave the flag on, and it swallowed the next "order saved", 2026-12-09). A not installed one has **two ways, side by side** (`wizard-launchers.js`, 2026-12-06): ☑ = the "Done"
  step installs it from Flathub (the sub-line says "can be installed at the end"), or **□ = the path of a copy already on the
  machine** (AppImage, own build — the shared `createLauncherPathFlow`, see below); the **focused** not-installed row spells its □
  action out in its sub-line (`wizLauncherSub`, pure — test/setup-wizard/wizard-launchers.test.js), the hint bar too; the step note
  and the "Done" step's ⚠ line (`wizard.checkHavePath`) say it as well. □ per row state: `wizLauncherAlt` (both variants → switch,
  a native variant → the path, an added launcher → none: Settings → Launchers). **After a path is saved the row's variant is set to
  native** (`wizReloadCatalog`): with the flatpak also installed the row turns `'both'`, and the default (flatpak) would ignore the
  path just given. The sub-line shows where: `manualPath` / the found AppImage (`foundAppImage`,
  [../launchers/README.md](../launchers/README.md#native-vs-flatpak-variant)).
- **Language step:** ✕ = `setActiveLanguage` + `setLanguage` + `wizNext()` (live switch); the `finish-setup` `language`
  field persists; a cancelled re-run reverts to `wizLangAtOpen`.
- **Keyboard step** (`wizard-keyboard.js`, user request 2026-12-06): the on-screen keyboard's layout (`KEYBOARD_LAYOUT_ROWS` of
  `settings-keyboard-layout.js`), the **focused** row's layout previewed under the list (`keyboardPreviewHtml`,
  [input.md](input.md#on-screen-keyboard)); ✕ = `setKeyboardLayout` + `setPref('keyboardLayout')` at once + `wizNext()` (not
  through `finish-setup`, and not reverted by a cancelled re-run — it is harmless).
- Every step is skippable; ▲▼ navigate, **✕ = choose + next**, ○/PS = previous step (re-run: ○ on welcome exits). On entry the
  focus jumps to the current setting (`wizInitialFocus`), at the controller step to the **connected** one (connected-first list,
  `● connected`, a MAC tail on name clashes, a type icon — like `settings-main-controller.js`). The language and the keyboard layout
  apply at once; the other choices only **record**. `finish-setup` writes the monitor **without applying** (an erroneous choice
  must not black out the first start), applies the sink at once, and sets the main controller, language and finally
  `setupDone`.
- Queries are **per-promise `.catch`ed** (one failing `list-*` must not blank everything); an empty/failed monitor/sink/
  controller list → `wizListNote()` (pure) gives an explaining line distinguishing "empty" from "query failed —
  kscreen-doctor/pactl/bluetoothctl?", and every step has a "Skip" / "Any" row, so the wizard cannot get stuck on a
  headless/non-KDE start. `pollGamepad` reaches the wizard through `OVERLAY_STACK`, before settings/games; closing runs
  `syncEdge(buttonStates, gp, HOME_EDGE_KEYS)`. Keyboard fallback `wizKey()` (Esc = back, not `quit()`).

## Directory browser and manual launcher path

- **`createDirBrowser({ viewId, isPicked, pickedTagKey, onPick, onClose })`** (`settings-dir-browse.js`) →
  `{ open(path), render(), handle(gp), close(gp), reset(), isOpen() }`: "✓ choose this folder" / ".. up" / subfolders /
  "⌨ Manual entry…" over the `browse-dir` IPC. It draws into the caller's `#settingsContent` with its own edge state; the
  caller branches on `if (browser.isOpen()) { browser.handle(gp); return; }` and syncs its own state in `onClose(gp)`. Users:
  melonDS ROM folders (Launchers □ menu; the browser stays open so several folders can be added), the saves target folder (`onPick` then
  `close(null)` — closing without `gp` sets the still-held ✕ to `true` in the caller), the launcher-add flow and the manual
  launcher path. Optional `ui: { content, title, hint }` (DOM ids), `isActive()`, `scroll()` — the default is the Settings
  panel; the wizard supplies its own `#setup*` elements. **Do not write a new browser.**
  **A listing is one request** (the `browse-dir` probe waits up to its timeout on a sleeping NAS): `isOpen()` is already true
  while it is out (the loader stays, only ○ acts — it cancels the browser, `onClose(gp)`), an answer superseded by a newer
  listing / `reset()` / `close()` is dropped (a load counter), and the fresh edge state is `{ cross: true, cancel: true }` (the ✕
  that opened it or the ○ that came back from a caller's list — the launcher-path pick list — is inert until released). A caller
  whose own data arrives while the browser is open **stores it and only skips its drawing** (`loadEmuSetup`, `openSaveBackupView`):
  the browser's ○ then draws it — a view re-entered during a slow listing has nothing else.
- **`createLauncherPathFlow({ viewId, ui, isActive, scroll, apply, onDone, onClose })`** (`settings-launcher-path.js`) →
  `{ open(entry), handle(gp), clear(entry, onCleared), isOpen(), reset() }`: `createDirBrowser` → in the chosen folder the main
  process looks for the program (`find-launcher-executables`) → one (name) match is taken at once, several / a `guess` → a
  chooser list → `set-launcher-path`. **Created lazily** (on first use) in both users: the Launchers sub-view (`apply: true` — the added launcher switches at once / a not-yet-added one is
  added natively; then `reloadLaunchersCatalog()` re-detects) and the wizard's launcher step (`apply: false` — only stores, the
  `finish-setup` adds it; then `wizReloadCatalog(id)` + tick). In the wizard □ = variant switch if both exist, else the
  folder flow (`altKey` for the hint).
