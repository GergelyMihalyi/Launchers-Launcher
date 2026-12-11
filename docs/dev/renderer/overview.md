# Renderer — shared rules

Code: `renderer/**/*.js` (ES modules; `renderer/boot/` = classic scripts), `index.html`, `styles/*.css` + `styles/sidebar/*.css`. Companion pages:
[sidebar.md](sidebar.md), [home.md](home.md), [input.md](input.md), [settings.md](settings.md), [../games-panel.md](../games-panel.md).

## Contents

- [File layout and modules](#file-layout-and-modules)
- [Home screen (`homeView`)](#home-screen-homeview)
- [Errors and fire-and-forget promises](#errors-and-fire-and-forget-promises)
- [HTML building and i18n](#html-building-and-i18n)
- [Sizing](#sizing)
- [Overlays: `createOverlay` and `OVERLAY_STACK`](#overlays-createoverlay-and-overlay_stack)
- [Boot scripts and first paint](#boot-scripts-and-first-paint)
- [Loading indicators and empty states](#loading-indicators-and-empty-states)
- [Navigation feedback](#navigation-feedback)
- [Accessibility](#accessibility)
- [First-use tips](#first-use-tips)
- [Settings-view factories](#settings-view-factories)

## File layout and modules

The renderer is **native ES modules** (since 2026-12-06; no bundler, no build step): every `renderer/**/*.js` except
`renderer/boot/` has its own `import` / `export`, and `index.html` lists each with a `<script type="module" src>` tag — the list of
what the page loads (a file that only registers itself, e.g. a `settings-<id>.js` view into `SETTINGS_VIEWS`, is imported by
nobody). The order of the tags does not decide anything: a module evaluates once, after its imports (depth first, from the first
tag that reaches it). `renderer/package.json` says `"type": "module"`, `renderer/boot/package.json` `"commonjs"`. The rules:

- **A new file** = `export` what others use, `import` what it uses, + its `<script type="module">` line in `index.html`
  (`test/contracts/entry-pages.test.js` checks that every renderer file is reachable). **Top-level names stay unique across the
  renderer** (`renderer-smoke` runs every module in one scope, see below).
- **An imported binding is read-only.** State another file writes is an exported `let` with its setter next to it
  (`export let settingsView = null; export function setSettingsView(v) { settingsView = v; }`) — the importers read the live
  value as before and write through the setter. `state.js` keeps the state SEVERAL files write; the home screen is set once with
  `setHomeView({ … })`. The sidebar's menu state is an object instead (`sbState.section`).
- **Import cycles are normal** (the panels call each other): at a module's TOP level only call a hoisted `function` or read your
  own names — another module's `const` / `let` may still be in its TDZ. A table that holds other modules' functions wraps them in
  closures (`OVERLAY_STACK` in `overlay-stack.js`). `main.js` (startup, timers, DOM listeners) and `ipc.js` (the
  `window.launcher.on*` wiring: it calls the `wire*Pushes()` of `renderer/ipc/`) are pure entries: nothing imports them.
- **The unit tests** load a module with `requireRenderer('<path under renderer/>')` (`test/helpers/renderer-env.js`, Node's
  `require(esm)`): it brings the module's whole import graph — the REAL implementations — so before the first one it puts on
  `globalThis` what the page has before the renderer: an inert DOM / browser surface
  (`test/helpers/dom-stub.js`: `document`, `window === globalThis`, `navigator`, `requestAnimationFrame`, …) and a
  `window.launcher` that answers every call with `undefined` (a spy: `launcher = stubLauncher({ x() {} })`). **A test does not
  swap a dependency through `globalThis`** (the module would not see it): it sets the state through the owner's setter, reads what a
  render wrote from the stub DOM (`document.getElementById(id)` gives the same stub element per id), and its timers through
  `test.mock.timers`. **Once a file's tests are done, the "page closes"**: `renderer-env.js` clears the timers set since it was
  installed (a toast queue, a settle poll, a wait budget kept the test process alive for seconds after its last test — in a page a
  timer holds nothing open). The stub has **no `AudioContext`** (`feedback.js` stays silent; a sound arms its 4 s idle-suspend timer): a
  test that listens to the sound sets its own spy and mocks the timers (`test/controller/controller-edge.test.js`).
- `renderer-smoke` (`test/contracts/renderer-smoke.test.js`) builds one script from every module in evaluation order with the
  `import` / `export` syntax stripped (`test/helpers/entry-pages.js` resolves the graph), so a top-level TDZ read fails there too,
  and runs the main render functions on fake data against the same DOM stub. The e2e / user-guide `ev()` bodies see every module's
  exports as live, read-only `window` getters (`test/e2e/renderer-scope.js`); a write goes through the setter there too.
- The payoff: `noUnusedLocals` flags a dead top-level name (a classic script's was invisible to it), and a file's dependencies are
  its import lines.

Folders: the root holds entry points and shared infra (`main`, `ipc`, `util`, `format`, `toast`, `state`, `errors`, `feedback`,
`gamepad` — the whole input dispatcher — + `overlay-stack` (its table: which open popup gets the input; it names every popup, so
it sits next to the dispatcher, not in `controller/`), `launching` — starting a launcher / game, the launch watchdog, the held-○ cancel —,
`heartbeat` — the input loop's liveness beat to main, [input.md](input.md#heartbeat) —, `overlays`, `a11y`) plus two lonely overlays
(`changelog`, `launcher-install`, deliberately not in an "overlays/" folder: "popup" is a technical type, not a domain);
`renderer/setup-wizard/` = the first-start wizard (`setup-wizard` core: state, loading, stepping, input, commit · `wizard-steps` the
pure step sequence · `wizard-render` the drawing · `wizard-choice-steps` the language / monitor / audio rows · `wizard-keyboard` ·
`wizard-launchers` the launcher step · `wizard-games-folder` the game folder step · `wizard-controller` · `wizard-done` the summary + the
batch install). `renderer/i18n/` = `i18n.js` (the `tr()` logic) + one data-only table per
language (`i18n-hu.js` = `I18N_HU`, `i18n-en.js` = `I18N_EN`; a new language = one new table file +
`LANGUAGES`/`LANG_LABELS` + its import in `i18n.js`); `renderer/home/` (the helpers around the home screen: card-menu
(+ `card-menu-rows`, `launcher-remove-undo`, `card-menu-covers`, `card-menu-pick-pages`), quick-power, idle, warmup, idle-power, tips, the startup toasts `host-commands-toast` + `config-recovery-toast`); `renderer/sidebar/` (the home screen itself: menu, games [+ `strip-html` the strips' HTML], views, sections, shot viewer,
home); `renderer/settings/` (`settings.js` frame + `settings-columns` its two columns + the shared kit in the root; the sub-views by topic in
`launchers/`, `games/`, `devices/`, `interface/`, `output/`, `system/` — [settings.md](settings.md); the one-call preference views share `settings-simple-prefs.js`);
`renderer/games-panel/` (`sources` tables · `covers` lazy covers · `search` · `chips` source chips · `nav` the grid / list
navigation math · `render` the main dispatcher + the RetroArch system view · `cells` the sections' HTML (grid cells, list rows) · `unified` ALL list + virtualization · `favorites` (+ `focusedGameEntry`, the focused item's entry) · `collections` ·
`filter` source-filter popup · `details` the game details view (+ `details-facts` its fact rows, `details-input` its input) · its per-game rows: `frame-gen`, `mangohud`, `proton`, `steam-env`
(the Steam launch-option line), `feature-rows` (their table: load / rows / ✕ / badge), `variants` (the RetroArch "Versions" row) ·
`badges` the cover badges · `cover-picker` manual cover ·
`game-features` which game gets which per-game feature + its key · `restart` a launch held until its running launcher restarts fresh ·
`data` load/refresh · `games-panel` the core: state, overlay, location memory, drill-down · `launch` the shared `startGameLaunch` ·
`input` the gamepad dispatch);
`renderer/controller/` (`controller-edge` — the button primitives —, reading the pads, the PS combos, labels, icons, status badge, help,
the popup lifecycle `overlay-lifecycle`, the startup splash's input gate
`splash-gate`, the arm-to-confirm list `armed-action-list`);
`renderer/keyboard/` (the on-screen keyboard: `keyboard` the overlay + input, `keyboard-grid` the pure grid + its preview);
`renderer/ipc/` (the main → renderer pushes `ipc.js` subscribes, one `wire*Pushes()` per domain: `launch-pushes` the launch's course,
`home-pushes` the home screen's data, `settings-pushes` the Settings answers, `bt-pushes` Bluetooth, `pref-pushes` the `pref-changed`
dispatch + the preferences' initial loads);
`renderer/boot/` (first-paint scripts).

Selected helpers (all in `util.js` unless noted): `$(id)` (`getElementById`; its literals are checked
by `test/contracts/dom-ids.test.js`), `esc`, `safeHtml` / `rawHtml`, `launcherLoaderHtml`/`loadingBlock`,
`emptyState`, `fileUrl` / `bumpFileUrl`, `FALLBACK_ICON`, `wireCoverFallback`, `ignoreError`;
`formatClock`/`formatDate`/`formatBytes`/`formatDuration` (+ the header clock's `tickClock`) in `format.js`; `createOverlay` in
`controller/overlay-lifecycle.js`, `createArmedActionList` in `controller/armed-action-list.js`; the button primitives `BTN`, `edge`,
`edgePressed`, `syncEdge`, `edgeRepeat`, `edgeHold`, `stepIndex`, `navList` in `controller/controller-edge.js`;
`showStatus` / `dismissStatus` (+ the toast FIFO) in `toast.js`; `currentTag` (`<span class="audio-current-tag">`
"this is the active one" — lives in `i18n.js` because it calls `tr`). `state.js` is the inventory of the state written from
several files (`launchers`, `isLaunching`, `buttonStates`, `feedbackState`, `customSections`, `homeView`, …; the header comment says
which file writes each). The shared main + renderer files (`shared/controller-id.js`, `shared/launcher-registry.js`,
`shared/facet-vocabulary.js`, `shared/game-key.js`, `shared/tri-state.js`, `shared/favorite-order.js`) are ES modules too (`shared/package.json`): a renderer
module imports them (`import { gameKey } from '../../shared/game-key.js'`), the main process `require()`s them (Node's
`require(esm)`). A new one needs no `<script>` tag and no global declaration — the import graph brings it in (the renderer-smoke
bundle and `requireRenderer` included); its top-level names join the one-scope bundle, so they stay unique across the renderer.

**Testability rule:** a module must not touch `window` / `document` at top level (DOM listeners live in `main.js`) — the unit
tests evaluate the whole graph against the stub DOM.

## Home screen (`homeView`)

One entry page, `index.html` (`lib/window/main-window.js` `ENTRY_PAGE`); the home screen is the sidebar layout
([sidebar.md](sidebar.md)). The earlier classic carousel page (`uiLayout`, two entry pages, themes) lives on the `classic-ui` git
branch, frozen — [history.md](../history.md).

- **`homeView`** (declared in `state.js`, set ONCE by `renderer/sidebar/sidebar-home.js`) is the only way the shared files
  (settings, Games panel, overlays, gamepad, ipc, main) reach the home screen — never a sidebar function directly; the home screen
  stays one replaceable unit. The contract (every method exists, a no-op is fine) is in the `state.js` header: `tipId`, `init`,
  `render` (no-op before `init`), `refreshRunning`, `refreshContinue`, `onLaunchStart`, `onSessionChanged`, `onFavoritesChanged`,
  `renderHints`, `applyStaticLabels`, `overlays`, `handleInput(gp)`, `onBack()` (a short ○), `handleKey(e)` (true = consumed).
  **A shared file that needs something new from the home screen = a new contract method**, not a `typeof` guard.
- The global home-screen buttons stay in `gamepad.js`: Select = Settings, Start = system menu, ○ tap / hold
  (`handleHomeCircle`), PS combos, L1/R1. `launchLauncher(id)`, `launchRecentGame(entry)`, `resumeRunningGame()` are shared launch
  helpers (`launching.js`).
- `test/contracts/entry-pages.test.js`: every renderer file is loaded, exactly one file registers `homeView` (after `state.js`, before
  `ipc.js` / `main.js` run), the sidebar stylesheets come last in numeric order; `dom-ids` / `renderer-smoke` / `csp` read the page through
  `test/helpers/entry-pages.js`.

## Errors and fire-and-forget promises

`renderer/errors.js` (loaded right after `util`, before everything else, so it catches load- and run-time errors
of later files): `window` `error`/`unhandledrejection` → `reportClientError(context, errLike)` → (1) the
`log-client-error` IPC writes `[renderer] <context>: <message>` to the main log (throttled: same message 2 s,
≤ 30 per session, against error loops; fields are capped to 4000 chars), (2) the `#fatalOverlay`
(✕ = `location.reload()`, ○/PS = `window.launcher.quit()`), driven by its **own** `requestAnimationFrame` loop that
reads `navigator.getGamepads()` directly — *not* `controller-read.js`'s `aggregatePad`, which could be the broken file. While a
**game holds the screen** (`gameHoldsScreen()` of `state.js`, a leaf module: a launch / session AND the window unfocused or hidden — the
launcher waits behind the game and its Gamepad API still sees the game's presses) the loop reads nothing and counts both buttons as
held, so after the game a press needs a fresh release (an in-game ○ quit the launcher with exit 0 — no watcher restart, the kiosk gone
after the game). Focus alone does not park it: an unfocused kiosk with no game (KWin kept the focus elsewhere) still answers. The
overlay markup uses **inline `style`** (a fail-safe if the stylesheets did not load).

**Gotcha, verified on the machine (2026-09-12): every unhandled promise rejection brings up `#fatalOverlay`.** A
`try/catch` catches only synchronous throws, so a promise-returning API (e.g. the Gamepad API's
`vibrationActuator.playEffect()` in `rumble()`) rejecting asynchronously made the launcher show an "unknown error"
on **every button press**. **Every fire-and-forget promise gets `.catch(ignoreError)`** (`util.js`; a named no-op).

## Clock

**A duration, a deadline or a throttle in the renderer is measured with `performance.now()`** (monotonic): `Date.now()` jumps
with an NTP correction / a manual clock change / a resume, and a jump made the idle timer suspend the machine at once (fixed
2026-12-08). A "never yet" start value is `-Infinity`, not `0` (`performance.now()` starts at the page load, so `now - 0 < limit`
would hold in the first seconds). `Date.now()` stays only where the value is compared with a wall-clock time from main or from a
stored timestamp (the sleep timer's `endsAt`, "last played"); `test/contracts/monotonic-clock.test.js` lists those places (the same
rule holds in main's `lib/`, [infrastructure.md](../infrastructure.md#timeouts)).

## HTML building and i18n

- **Every HTML template is a `safeHtml` tagged template** (one style since 2026-12-08): every `${…}` is escaped
  automatically, so a forgotten escape cannot let a ROM name, an SSID or a BT name through as raw HTML. Code-built
  markup (a button icon, a nested `safeHtml` result, a `.map(…).join('')` of rows) goes in as `rawHtml(...)`; a class
  name, a number or a `file://` URL goes in bare (escaping it changes nothing). `esc()` is only the "plain text → HTML
  string" primitive OUTSIDE a template (`body = esc(tr('…'))`). `test/contracts/html-escape.test.js` enforces it: an
  untagged template with a tag and a `${…}` fails (static markup whose every value is a CONSTANT_CASE name excepted),
  so does `esc()` inside `safeHtml` (double escape) and `rawHtml()` around a data-like name (`name`, `label`, `path`,
  `ssid` …; a code-built exception = a justified `RAW_ALLOWLIST` line).
- **Every user-visible string goes through `tr(key, params?)`**, into **both** tables (`i18n-hu.js`, `i18n-en.js`;
  `test/contracts/i18n-keys.test.js` checks that every `'<prefix>.<name>'` literal, `tr('…')` call and the
  `group.*`/`menu.*` keys exist — and the reverse: a key no code references fails, so a removed string goes from both tables).
  A key built at runtime counts as referenced through its template / concatenation (`` `proton.sw.${id}` ``); a template from
  the bare namespace (`` `sidebar.${viewId}` ``) would hide every dead key of it, so it needs an `OPEN_NAMESPACES` line with the reason
  — prefer a narrower head. Fallback chain: active → hu → key; `{param}` interpolation. The `language` config
  key drives it (`get-language`/`set-language`, `language-changed` push); **`applyLanguageEverywhere()`** redraws the
  bottom bar, the open Settings view and the wizard — any new `tr()`-based surface must be refreshed by it. Main →
  renderer error messages travel as `app-error { errorKey, params }` → `err.*`. `<html lang>` follows the language.

## Sizing

- Font sizes are `rem`; padding/gap `em`; fixed pixel anchors (bar widths, icon boxes) `vh`-`clamp()`.
  `html { font-size: clamp(9px, min(1.481vh, 0.8333vw), 34px) * var(--ui-scale) }` (styles/01-base.css): 16 px at 1920×1080 and 32 px
  at 4K — the narrower of height and width, so the whole `rem` UI scales with the screen (an 55" 4K TV vs a 1080p monitor). No `px` where
  readability or layout is affected.
- **`rem` is bound to the root.** An element that must scale with its parent's font size needs `em`.
- The non-modal bubbles above the bottom hint row (`.no-pad-hint`, `.tip-bubble`) sit on the `--hint-row-h` token
  (`styles/01-base.css`), in `rem` like the row (`.sb-hints`) — at `60px` the bubbles covered the row on a 4K screen (2026-12-09).
- **Never** compute a zoom ratio as `scale(calc(var(--a) / var(--b)))` from two *length* values: `<length>/<length>`
  → `<number>` in `calc()` is silently invalid in some Chromium versions and the whole `transform` is dropped.
- Standard CSS replaced the `-webkit-background-clip: text` and `-webkit-mask` prefixes; what **stays** prefixed (no standard equivalent in Chromium) is
  `-webkit-text-fill-color` and the `display: -webkit-box` + `-webkit-line-clamp` + `-webkit-box-orient` trio. There is no `webkitAudioContext` fallback.
- New popup CSS is scoped by its own id (`#xyzOverlay …`) — the `.settings-panel` base rule is shared by many
  overlays. `#settingsOverlay` and `#gamesOverlay` get the fixed/fullscreen sizes ([settings.md](settings.md)).

## Overlays: `createOverlay` and `OVERLAY_STACK`

`createOverlay({ elementId, enterStates, syncOnClose, onOpen, onClose })` (`controller/overlay-lifecycle.js`) → `{ states, isOpen(),
open(...args), close(gp), reset() }`. The 10 controller-driven popups use it: `settingsPanel`, `gamesPanel`, `gamesFilter`,
`gamesDetails`, `cardMenu`, `quickPower`, `changelogPanel`, `launcherInstall`, `keyboardPanel`, `setupWizard` — plus the sidebar's
`sectionPopup` and `shotViewer`, which gamepad.js reaches through `homeView.overlays`.
- `open()` → flag on + a **fresh** `states` (the opening button may still be held) → `onOpen(...args)` (render) →
  `.visible`. `close(gp)` → flag off → `.visible` off → `syncEdge` of the **parent's** state (only with `gp`) →
  `onClose(gp)`. Already open/closed = a no-op (`false`). `reset()` closes without callbacks (the games panel uses
  it for the filter popup).
- `enterStates` per overlay (e.g. `{ cross: true }` when ✕ opened it; `{ square: true }` for the filter; settings
  `{}`), `syncOnClose` maps to the parent's keys (the table is in the source).
- **A manual `*Open` flag / `classList.add('visible')` on an interactive overlay is forbidden**
  (`renderer-smoke` enforces it); only the non-interactive ones (`overlays.js` loading / TV-exit / volume,
  `home/idle.js` screensaver) set `.visible` by hand. The open check is `x.isOpen()`, the edge state `x.states`;
  the usual `openX()`/`closeX(gp)` stay as thin wrappers.
- **`OVERLAY_STACK`** (`overlay-stack.js`, walked by `gamepad.js`'s `pollGamepad`): a table of `{ isOpen, handle }`
  closures — only the **topmost open** overlay gets input. The fields are **closures**, not the bare identifiers, because the table
  is built at the module's top level, and `settings.js`/`setup-wizard.js`/`keyboard.js`/… may evaluate after it (import cycles); a
  direct reference would hit their TDZ at construction. `main.js`'s keydown fallback
  does not read this table (it keeps a narrower list of overlays that have keyboard handling).

## Boot scripts and first paint

`renderer/boot/` holds the scripts that run **before first paint**: today `boot-splash.js` (after `#sbMenu`; dismisses the startup
logo animation — see [home.md](home.md#startup-splash)). They use the DOM at top level, inside an IIFE, and are **not part of the
renderer bundle** (`renderer-smoke` skips them). The preload's synchronous `get-boot-state` (`sendSync`) carries the safe-mode
reason (`window.launcher.initialSafeMode`, the banner) and a corrupt-config rescue of this start (`initialConfigRecovery`, a toast —
`renderer/home/config-recovery-toast.js`; main hands it to the first page load only, so a reload does not repeat it).
**An inline `<script>` is forbidden** (the CSP has no `'unsafe-inline'` in `script-src`; `test/contracts/csp.test.js`
guards it — `'unsafe-inline'` remains only in `style-src` for leftover inline `style` attributes). A new boot step =
a new file there.

The CSP admits no external origin: `'self'`, `file:` and (images) `data:` only — `img-src 'self' file:` admits the repo's assets
**and** the `file://` covers / art. The fonts are local (`assets/fonts/`, `@font-face` in `styles/01-base.css`; a
web font would make the offline kiosk look different). A new external resource needs the CSP extended.

## Loading indicators and empty states

**One shared loading indicator everywhere the launcher may load:** the active launchers' icons in a row, glowing
in a wave (`.launcher-loader`, `@keyframes launcher-loader-wave`, `--i` = icon index → staggered
`animation-delay`; with `.empty-state` in `styles/12-loading-states.css`). **Use it for any new loading state — don't write a spinner/skeleton.**
`launcherLoaderHtml(list, { size, activeId, immediate })` is pure: `size` ∈ `sm`/`md`/`lg`, `LOADER_MAX_ICONS = 7`
(the `activeId` icon always stays in), an empty list → 3× `FALLBACK_ICON`, a missing `icon` → `FALLBACK_ICON`,
the path escaped. `loadingBlock(size, opts)` passes the `launchers` global (default size `md` — the loading state of every awaiting view;
the former `skeletonList(n)` alias with its dead `n` merged into it 2026-12-08).
- **Flash guard:** it fades in from `opacity:0` with a 150 ms delay (pure CSS), so a few-ms `await` doesn't flash.
  `immediate: true` (`.launcher-loader-now`) skips the delay — for long/fullscreen places. `data-motion="off"`'s
  global `animation: none !important` would leave it stuck at `opacity:0`, so a dedicated
  `:root[data-motion="off"] .launcher-loader { opacity: 1 }` forces it visible.
- Where it lives: `#loadingOverlay` (`showLoading(name, action, launcherId, cover)` — the launched launcher's icon is
  highlighted; **the old fake 2 s `.loading-bar` is gone**), the Update progress, the flatpak installer's `running`
  state (the % bar stays; the dense progress pushes only patch the bar/%, never redraw the block, or the wave would
  restart on every %), BT scanning, every awaiting view (`loadingBlock()`), the startup skeleton.
- **An infinite animation in a container hidden only by `opacity: 0` keeps ticking every frame** (it is still in the layout;
  `document.getAnimations()` lists it as `running`). The faded-out `#loadingOverlay` kept its blinking text + icon wave going for
  the rest of the run after the first launch: ~5 % renderer CPU on an idle home screen (measured live 2026-12-03, 6.1 % → 0.8 % once
  paused). So a fading container pauses its children when it is not shown (`.loading-overlay:not(.visible) * {
  animation-play-state: paused }`), or it removes / `display: none`s them. **Every popup frame too** (`.settings-overlay:not(.visible)
  *`, styles/04-panels.css, review 2026-12-09): a popup closed before its list / details arrived keeps its `loadingBlock()` (the late
  answer is dropped), which kept 10 waves running on the idle home screen. Checked by the e2e scenarios "loading overlay: hidden →
  none of its animations keep running" and "closed popups: a loader left in a closed popup does not animate"; on a live launcher, list the running animations over CDP (`--remote-debugging-port`, see
  [testing.md](../testing.md)).
- **…and so does one covered by a full-screen, opaque overlay.** Found by the e2e performance guards
  ([testing.md](../testing.md#performance-guards), 2026-12-08): the warm-up spinner (`#warmupSpinner`) is faded to `opacity: 0` under
  every overlay and the screensaver but kept rotating; a download chip's sliding bar (`.dl-fill`, in the header) kept sliding under the
  Games panel, which covers the header — and a cover download runs exactly while the panel is open. Both are paused there now
  (`styles/02-home.css`). A new infinite indicator on the home screen: pause it wherever its rule hides it, and under
  `#gamesOverlay.visible` / `#idleOverlay.visible` / `#sbShotOverlay.visible` (the screenshot viewer, added 2026-12-09).
- A broken icon: one delegated capture-phase `error` listener in `main.js` (`img.loader-icon` / `img.dl-icon` → `FALLBACK_ICON`,
  `data-fallback` against loops). A component that re-sets the `src` on an update compares with the **wanted** source
  (`data-want`, the download chips), not the attribute — else every push put the broken file back, and the `data-fallback` mark kept
  the listener from swapping it again.
- **Narrow container:** `.loader-icon { flex: 0 1 var(--loader-size); min-width: 0; aspect-ratio: 1 }` +
  `.launcher-loader { max-width: 100% }` (icons shrink in the Settings right column instead of causing a
  horizontal scrollbar); `.launcher-loader:only-child { margin: auto }`.
- Other states: `emptyState(title, hint)` for empty lists (don't hand-write `<div class="settings-empty">`);
  `renderSubviewError()` for a failed query (the `{ ok, items }` reply shape); toast = `showStatus(msg, isError,
  { ms })` (a longer one for undoable toasts; a misleading, still-visible toast can be closed with
  `dismissStatus(msg)`; **a startup notice = `showStatusAfterSplash(msg, isError, { ms })`** — the boot splash (z 340) covers the
  toast layer, so it waits until `#bootSplash` is gone, at most 20 s; **a warning that must be seen while the screensaver is up** —
  the automatic suspend's and the sleep timer's — passes `{ overIdle: true }`: `.status.over-idle` paints at z 310, above the
  opaque idle screen (300), where the plain toast layer (260) was never seen); a **dangerous list action** = an arming first ✕ (`.armed`, `sv.powerConfirm`) and, where
  possible, an undo (the launcher-removal pattern: a one-element main-side trash + △ during the toast).

## Navigation feedback

`feedback(kind)` (`'nav'` | `'launch'` | `'back'`) = `playSfx(kind)` + `rumble(kind)`, throttled at
`FEEDBACK_THROTTLE_MS` (55 ms). **Sound is synthesised** (Web Audio `OscillatorNode` + `GainNode`, a short
exponentially decaying blip; the `SFX` table) — no asset, no CSP change; autoplay via the
`autoplay-policy: no-user-gesture-required` switch. **The context is suspended after `SFX_IDLE_SUSPEND_MS` (4 s) of silence**
(`createIdleTimer`, re-armed by every sound), and a sound on a suspended context is scheduled only after its `resume()` resolves (its
clock stands still while suspended). Why: a running `AudioContext`, even a silent one, keeps an uncorked "Electron" stream open in
PipeWire and Chromium's audio thread ticking — ~0.7 % of a core (renderer + the audio-service utility process), measured 2026-12-06 —
and the launcher window is only hidden during a game, so it ran for the whole session. On `suspend()` the stream is corked at once and
Chromium closes it ~5 s later; the audio-service process itself stays alive (`close()` does not end it either). **Rumble:**
`gamepad.vibrationActuator.playEffect('dual-rumble', …)` on **the pad in use only** — the merged aggregate isn't a real pad, so
`pollGamepad` tells `feedback.js` the Gamepad API index of the pad with the last fresh input (`trackActivePad`, controller-read.js →
`setRumblePad`); with none (no pad used yet / it disconnected) nothing rumbles. **Never every connected pad** — that made an idle
DualShock 4 buzz under another controller's presses (fixed 2026-12-10). `rumble(kind, padIndex)` is also the PS + □ `identify`
effect on the pressing pad (not gated by the switch). **Call sites are centralised in
`navList()`** (`move` → `nav`, `onSelect` → `nav`, `onBack` → `back`; on ✕ `onSelect` runs first, so a launch
from the games panel keeps its own `feedback('launch')` and the throttle swallows the following `nav`); manual
calls for the main card navigation, `launchApp()`, △/Select/□/Start (`nav`, if they actually open something), PS
(`back`) and the launcher-order grab. A new list view gets feedback automatically through `navList`; a hand-rolled
`edge()` must call it. During a held repeat only the sound plays (`{ repeated: true }`).

## Accessibility

- **Slow repeat** (`feedback.slowRepeat`): `setRepeatScale(2.5)` multiplies both the initial delay and the rate of
  `edgeRepeat` (list ▲▼, grid ◀▶, letter jump); `applyRepeatPref()` sets it.
- **Screen reader** (`feedback.screenReader`): focus is *visual* (the `.focused` class; DOM focus does not move).
  When on, `renderer/a11y.js` puts a MutationObserver on `body` and writes the label (`a11yLabelOf`: `aria-label`,
  else the text) of the element that gains `.focused` into the invisible `#srAnnounce` (`aria-live="polite"`,
  `.sr-only`) with a 150 ms debounce. Off = no observer. Main adds `force-renderer-accessibility` from the next
  start (on Linux Chromium also builds the tree when Orca runs; Electron's `setAccessibilitySupportEnabled` is
  macOS/Windows only). **A new focusable element whose visible text is not descriptive (an icon/cover) gets an
  `aria-label`.**
- Always on: the sidebar's menu rows / tiles / cards (`aria-label` = the name), `.game-cell` (name + source), toast
  `role="status" aria-live="polite"`, `<html lang>`.
- **Motion:** `<html data-motion="off">` (global `animation: none !important; transition: none !important`) = the user's
  "Animations = Off" (`applyMotionPref`, settings-accessibility.js). **Contrast:** `<html data-contrast="high">`
  (`applyContrastPref`): it pulls `--dim` toward `--text` with `color-mix` and adds an `outline` on
  focused items.

## First-use tips

`renderer/home/tips.js`: a `TIPS` table (`home` / `gamesPanel` / `settings`), `showTipOnce(id)`, `resetSeenTips()` —
a non-modal bubble (`#tipBubble`, ~8 s) about hidden gestures, shown the first time the surface opens (home 4 s
after startup if no overlay is open; the panel/settings `onOpen`). Seen tips live in the `seenTips` key
(`get-seen-tips`/`set-seen-tips`, replaces the whole list); Settings → Appearance → Tips → "Show tips again" clears it.
**A new tip = one `TIPS` row + `tip.<id>` in both i18n tables.**

## Settings-view factories

In `renderer/settings/settings-toggle.js` (the on/off switches + `PREF_VIEWS`) and `settings-select.js` (the "pick one" selectors):

- **Preferences go over ONE generic channel** (`window.launcher.getPref(key)` / `setPref(key, value)` / `onPrefChanged(cb)`; the
  keys are `PREFS` of lib/prefs.js, typed by the preload's `PrefKey` union — a mistyped key fails the renderer typecheck;
  [infrastructure.md](../infrastructure.md#preferences)). The push `{ key, ok, value }` carries the STORED value (on a failed write
  the old one). `renderer/ipc/pref-pushes.js` dispatches it: a factory view in `PREF_VIEWS` handles its own key, the rest is in
  `PREF_PUSH`.
- `createToggleSubview({ id, pref, defaultOn, warning?, apply? })` — one on/off `PREFS` key, registered in `PREF_VIEWS[pref]`. By default a
  **quick switch only**: `{ isOn, toggle, onPrefPush }`, no subview (✕ flips it in the item list). With `warning: { hintKey,
  onLabelKey, offLabelKey }` it is `{ open, handle, summary, onPrefPush }` instead: the row shows the value as text and ✕ opens an
  On / Off subview under the warning — for a switch whose effect needs a word before it is changed (user decision 2026-12-06: the
  force close, "unsaved progress may be lost"). `onPrefPush(value, ok)`
  aligns the view to the value main **confirmed** (a failed write reverts the optimistic UI) and toasts `toast.<pref>On` / `Off` /
  `Failed` (`test/contracts/pref-keys.test.js` checks the three keys exist). `apply(on)` (2026-12-10) = the switch's renderer-side
  effect: run on a change, a push and from a startup `load()` the view then gets (`pref-pushes.js` runs every `PREF_VIEWS` `load`) — the
  "game strip at the bottom" switch keeps its value and redraws the home through `homeView.render()`. (History: before the factories the per-view
  `renderXView()` names went missing while the push handlers still called them — a `ReferenceError` + the fatal overlay on every toggle.)
- `createMultiToggleSubview({ id, hintKey, rows, getState, setState, persist, afterToggle?, preload? })` — N
  independent switches in one list (feedback, accessibility, output-behavior); the caller exposes
  `function renderXxxView() { xxxView.render(); }` because the push handlers (`renderer/ipc/`) refer to that name and to the
  caller's own state variable (`feedbackState`/`obConfig`). Its `render()` only draws the sub-view
  while it is open — otherwise it just refreshes the item list (`refreshSettingsItemsIfShown()`), so a push may call it any
  time. Its rows show the `settingsSwitch(on)` switch.
- `createSelectSubview({ id, subheadKey?, rows, getCurrent, onSelect, tagFor? })` (`settings-select.js`) — the N-option generalisation
  (ui-scale, sleep-timer; `tagFor` for a live countdown); and **`createPrefSelectSubview({ id, pref, subheadKey, rows,
  defaultValue, apply? })`** — a numeric selector on a `PREFS` key (holds its own current value, `load()` at startup from
  `ipc/pref-pushes.js`, `onPrefPush` → the "<MENU ITEM>: <VALUE>" toast; see [config-keys.md](../config-keys.md#look-and-language)).
- **`renderer/settings/settings-simple-prefs.js`** holds every view that is nothing but one factory call (the six switches + five
  numeric pickers); a new simple setting = a `SETTINGS_MENU` row + one call there + the `PREFS` row in main.
- **Quick actions in the item list** ([settings.md](settings.md#yesno-rows--a-switch-in-the-item-list),
  [sidebar.md](sidebar.md#settings-and-the-setup-wizard)): `isOn()` + `toggle()` make a row a **switch in the item list**
  (`createToggleSubview` without `warning` — lazily loaded, `null` until then; `createMultiToggleSubview` only while one row is visible,
  `undefined` otherwise); the docked look also uses `summary()` (the current value as text — the select factories) and
  `createPrefSelectSubview`'s `step(d)` (◀▶, clamped). A value set outside the open subview (`setCurrent`) redraws the item list via `refreshSettingsItemsIfShown()`. A
  hand-written subview may expose the same optional methods to get a value / quick action in the list.
- **⚠️ In every one of these, `onBack: () => backToSettingsMenu(gp)` is the right form** (closing over the outer
  `gp`), **not** `onBack: (g) => backToSettingsMenu(g)`: `navList` calls `onBack()` with *no argument*, so the latter
  would run `backToSettingsMenu(undefined)`, skip the `syncEdge`, and a ○/PS hold would jump two levels (to the
  category list).
- `createArmedActionList({ rows, isRowArmed?, onImmediate?, onConfirm, rerender, isStillOpen, armMs? })`
  (`controller/armed-action-list.js`) is the render + arm + 3 s reset timer mechanism shared by the quick power menu and the
  Settings lists whose action needs a confirmation (power, frame generation, save restore, `createListSubview`'s `armed` rows). Its
  arming is **`createArm({ ms?, onExpire? })` → `{ arm(key), isArmed(key), clear() }`** (one armed key + the reset timer, `ARM_MS` 3 s) —
  a hand-drawn list with a 2-step action (the Launchers removal, the Wi-Fi forget, the Couch-mode program removal, the MangoHud fixes)
  uses it too, never its own `setTimeout`.
- Shared render helpers in `settings-subview-kit.js` (loaded before `settings.js`): `renderFlatSections(sections, focusIndex, renderItem)` /
  `flatSectionItemCount(sections)` (the common core of Statistics/Diagnostics: section headers + a flat focus index
  + empty/error branches; the item shapes differ so the caller supplies `renderItem`).
