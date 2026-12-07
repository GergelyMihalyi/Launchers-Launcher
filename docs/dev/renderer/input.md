# Input: gamepad, PS combos, on-screen keyboard

Code: `renderer/gamepad.js` (the whole dispatcher), `renderer/controller/controller-read.js` (reading the pads: merge-all +
the left stick as D-pad), `renderer/controller/controller-edge.js` (`BTN` + the edge helpers), `renderer/keyboard.js`,
`renderer/controller/*`.

## Contents

- [Button map](#button-map)
- [PS combos](#ps-combos)
- [Polling model](#polling-model)
- [Left stick](#left-stick)
- [Edge-trigger gotchas](#edge-trigger-gotchas)
- [Held directions and held buttons](#held-directions-and-held-buttons)
- [Button labels per controller type](#button-labels-per-controller-type)
- [On-screen keyboard](#on-screen-keyboard)
- [Controls help](#controls-help)

## Button map

Standard Gamepad API indexes (DualSense). **If a button's role changes, also adjust `CONTROLS_HELP`**
([below](#controls-help)).

| Index | Button | Role |
|---|---|---|
| 0 | ✕ Cross | launch / select; **long hold on a real card → card quick menu**; short press acts **on release**; in the Games panel only launch (on the press) |
| 1 | ○ Circle | **held (default 5 s, `tvExitHold`) → TV-mode exit**; short → "cancel/back" in panels |
| 2 | □ Square | on a launcher tile its settings (the card menu's settings page); on a game strip the details; in the Games panel **game details** (on release), **held = favorite on/off** |
| 3 | △ Triangle | open the Games panel (undo a launcher removal during its toast); in the Games panel the filter popup (platform / genre / players / not played yet + the sources of ALL) |
| 4/5 | L1/R1 | PC volume down/up (`pactl`), always, in any mode |
| 6/7 | L2/R2 | unused on the home screen; Games panel: source chip cycle / letter jump in a ROM list |
| 8 | Select/Share/View | opens **Settings** (`BTN.select`); in the Games panel: live **search** |
| 9 | Start/Options/Menu | quick power menu; in the Games panel root view: manual **Refresh** (`refresh-games`) |
| 12–15 | D-pad | navigation |
| 16 | PS/Home | **alone it is deliberately a no-op on the main card view** (since 2026-09-22); in an open popup it is still "back" (the `'cancel'` pseudo-key = Circle **or** PS, which the combo layer does not mask); held together with Select for 2 s during a game it closes the launched app (main-side, [../launching.md](../launching.md#force-close-combo-ps--select)) |

The TV volume/mute over CEC dropped off the main menu; its IPC went too (2026-12-06) — the `cec-ctl` line for a rebind is in
[../history.md](../history.md).

## PS combos

PS alone closes nothing; instead three two-button combos (press the other button while **holding PS**):

- **PS + ○** → quit the launcher (`window.launcher.quit()`); works **everywhere** (main view and any popup),
  except during a launch (`isLaunching`).
- **PS + △** → disconnect the pressing physical controller over Bluetooth (`btDisconnect('controller', mac)`). The
  target is **exact**: the renderer asks the main process's evdev watcher (`lib/evdev-pads.js`,
  [../devices.md](../devices.md#which-pad-pressed-the-ps-combo-evdev)) which MAC is holding PS
  (`resolve-combo-pad`) → `disconnectDecision(res, ctrlBtItems)`: a connected BT controller's MAC → that one; a hit
  without a MAC / not BT → `toast.controllerDisconnectWired`; no unambiguous evdev hit → the old strict
  `resolveDisconnectTarget` rule (0 BT → nothing; 1 → that; 2+ → only with a unique type, else
  `toast.controllerDisconnectAmbiguous`).
- **PS + □** → the pressing pad rumbles (`rumblePad(padIndex)`) and its badge on the top-right battery strip flashes
  (`flashControllerChip(padIndex, mac)`: the BT chip by evdev MAC `chipIndexForMac`; without a MAC the old
  order-based guess `chipIndexForPad`).
- **PS + Select, held 2 s** → force close the app launched from the launcher. This one is **not**
  in the renderer: it has to work with the launcher hidden, so main detects it from evdev
  ([../launching.md](../launching.md#force-close-combo-ps--select)). The renderer only masks Select
  in `maskChordButtons` while PS is held, so that the combo does not open Settings.

**Architecture** (`renderer/controller/ps-combo.js`, loaded before `gamepad.js`): the merge-all `aggregatePad()` discards
*which* physical pad pressed, which the combos need, so a per-pad layer works on the raw `getPads()` at the **very start of the `!isLaunching` branch** of
`pollGamepad()` (before any popup branch, so it is reachable from everywhere like L1/R1): `detectPsCombos(pads)`
tracks each pad's previous ○/△/□ state (keyed by `pad.index`) and, while that pad's PS is held, fires a `{ padIndex,
padId, combo }` event on the **rising edge** of the other three (`handlePsCombo()` processes it).
`maskChordButtons(pads, heldIndices)` masks the ○/△/□ of the pad(s) holding PS to "not pressed" **before**
`aggregatePad()` — otherwise PS+△ would also open the Games panel, PS+□ the card menu and PS+○ would start the 5 s
TV-exit hold. **PS itself is not masked**. The idle detector's aggregate (at the top of `pollGamepad()`) uses the
raw, unmasked pads. Tested pure helpers: `detectPsCombos`, `maskChordButtons`, `resolveDisconnectTarget`,
`disconnectDecision`, `chipIndexForPad`/`chipIndexForMac`.

## Polling model

- **Merge-all:** `pollGamepad()` follows **no** distinguished pad. Every frame it builds one synthetic pad from all
  `connected` pads in `getPads()` (`aggregatePad()`, `renderer/controller/controller-read.js`): `buttons[i].pressed` =
  pressed on any pad, `axes[i]` = the largest absolute value, then folds the left stick into the D-pad
  (`foldLeftStick`, [below](#left-stick)). That single `gp` goes to every call site, which reads
  `gp.buttons[i]?.pressed` only. So **several controllers drive the UI at once**, and after a launcher/game
  closes every pad works again as soon as Chromium re-exposes them — no dependence on `gamepadconnected` firing
  again. `gamepaddisconnected` has **no** handler for navigation (another pad is unaffected; `main.js` only re-renders
  the controller badge); `gamepadconnected` only shows the "CONTROLLER CONNECTED" toast. A "poke" against a Chromium
  quirk that sometimes withholds pads until a button press after returning: `navigator.getGamepads()` is called in
  the `window` `focus` event and in `onAppClosed`.
- **A popup that blocks the main navigation:** branch in `pollGamepad()` with its own open check and its own
  `handle*Input()`; **don't share the `buttonStates` keys with the main nav** (in practice via `createOverlay` +
  `OVERLAY_STACK`, [overview.md](overview.md#overlays-createoverlay-and-overlay_stack)). L1/R1 volume runs at the very
  top of `pollGamepad()`, before the main/panel branching — that is the pattern for any button that must react at any
  time.
- **Throttle:** see [home.md](home.md#screensaver).
- **Keyboard fallback for testing without a controller** (`renderer/main.js` → `homeView.handleKey`): arrows / Enter / Space like the
  pad on the home screen, Esc = back (the sidebar consumes it; otherwise quit); in Settings `settingsKey(btnIndex)` feeds a
  synthetic pad push (▲▼◀▶ / Enter / Esc); the on-screen keyboard accepts direct typing. The home screen's
  Select/Start/△/□ have no keyboard fallback (test with a controller).

## Left stick

**The left stick works in every view because no view reads it.** `pollGamepad()` folds it into the D-pad once
(`foldLeftStick(aggregatePad(maskChordButtons(…)))`, `renderer/controller/controller-read.js`) before the pad reaches any
overlay or home handler, so a direction is always `gp.buttons[BTN.up/down/left/right]` — `navList`, `edgeRepeat`, the
setup wizard, Settings ◀▶, a new view: all get the stick for free, with the same repeat and slow-repeat behaviour as the
D-pad. A one-off read outside the loop (`syncEdge` on a launcher return) uses `currentPad()`, the same fold.

- **One direction at a time — the dominant axis** (`stickDirection(x, y, held)`): pushing ▼ slightly askew must not
  also step ◀▶ (in Settings that would change a value). A deliberate diagonal stays possible on the D-pad.
- **Hysteresis:** pressed past `AXIS_THRESHOLD` (0.5), released below `STICK_RELEASE` (0.35); a held direction gives way
  to the other axis only once that leads by `STICK_SWITCH_MARGIN` (0.2). Without it a stick resting around the threshold
  (or swept across the diagonal) would flicker and a fresh edge would step twice.
- **Not folded:** the `gpForIdle` aggregate at the top of `pollGamepad()` (idle activity sees the raw axes; the splash
  gate deliberately ignores sticks — a drifting stick must not keep it shut; the launch-cancel input reads ○ only). The right stick and the triggers' axes are not used.
- **Guarded by `test/contracts/stick-input.test.js`:** outside `controller-read.js` no renderer file reads
  `gp.axes[…]` / `AXIS_THRESHOLD`, and every `aggregatePad()` call is wrapped in `foldLeftStick()` (the one
  intentional exception is listed with its reason). **New view: read the D-pad buttons — never the axes.**

## Edge-trigger gotchas

Helpers in `controller/controller-edge.js`: `edge(states, key, pressed, onPress)` (fires only at the press moment), `edgePressed`,
`syncEdge(states, gp, keys)` (the `'cancel'` pseudo-key = ○ or PS), `navList(gp, states, { count, move, onSelect,
onBack })` (the "▲▼ focus, ✕ select, ○/PS back" scheme; the caller keeps the focus index in the `move(delta)`
closure, `count` 0 → ▲▼ no-op), `edgeRepeat`, `edgeHold`. Every new view gets its **own** `*ButtonStates` object (do
not share — the edge states would collide). `BTN` holds the indexes.

- **Panel close:** while a panel is open, the main branch (and with it the main `buttonStates` update) does not run.
  If the closing button (✕) is the same one the main navigation watches, its key in the main `buttonStates` sits at the
  pre-open value (`false`); if the user still holds it on close, the next frame sees a *fresh* press and fires its
  action (e.g. launches the focused card). **On close, sync every affected key with the physical state:
  `syncEdge(states, gp, keys)`** — see `closeSettings(gp)`, `backToSettingsMenu(gp)`, `closeGamesPanel(gp)`,
  `closeCardMenu(gp)`, `closeQuickPowerMenu(gp)`. Every overlay that returns to the **home screen** syncs the whole
  `HOME_EDGE_KEYS` list (`renderer/state.js` — every key either home screen watches, ○ and L2/R2 included), not a
  hand-picked subset: a ○ still held after closing a panel must not become the sidebar layout's "back" tap. Inside a panel, switching views needs no sync (the main branch stays
  skipped); entering a sub-view needs `xxxButtonStates = { cross: true }` (it did not for four views at first, so
  a ✕ entering them triggered a second immediate action).
- **Launcher return:** while a game runs the window is hidden and the rAF loop paused, so the main `buttonStates`
  (+ `circleHoldStart`) can stay stale for hours. If a button
  is physically down at the moment of return (the closing game's own "confirm" press can coincide with the window
  regaining focus — verified with RPCS3 Big Picture Mode), it looks like a fresh press: PS → an unwanted immediate
  `quit()`, ✕ → an unwanted relaunch. **`onAppClosed` therefore runs `syncEdge(buttonStates, currentPad(),
  HOME_EDGE_KEYS)` on return and zeroes the hold timers**, just like a panel close (`currentPad()` = the same read as the
  poll loop, stick included — a stick held at the return must not become a fresh step either).
- A panel's `onBack` must be `() => backToSettingsMenu(gp)` (see [overview.md](overview.md#settings-view-factories)).

## Held directions and held buttons

**Directions repeat while held; action buttons fire once.** `edgeRepeat(states, key, pressed, onPress(repeated), {
delay=380, interval=95, now })`: first press at once as `onPress(false)`, held → `onPress(true)` after `delay`, then
every `interval`; at most one firing per poll and the next time is relative to `now` (**no catch-up** — a slow render
such as the ~16 000-row ALL list does not pile up steps). Timers live in a `WeakMap<states, …>`, so re-assigning
`states = { cross: true }` or `syncEdge` resets them. `navList` (▲▼) uses it, so every menu/sub-view/wizard gets it.
**Wrap-around:** lists call `stepIndex(idx, d, n, repeated)` — a fresh press wraps, a repeat **stops** at the list
end/start (a 3-row list must not spin); **in new `navList` views use `stepIndex`, not `(x + d + n) % n`**. `launcher-install` does not repeat. Repeating places: `navList`,
the sidebar grids and menu, the games panel (▲▼◀▶ in both views + L2/R2 letter jump `LETTER_REPEAT_INTERVAL_MS` = 150),
`keyboard.js`, `settings-order.js`, `settings-system.js`, `quick-power.js`, `changelog.js` (scroll). In a repeat,
`feedback(kind, { repeated: true })` plays only the sound. The slow-repeat accessibility option multiplies delay and
interval.

**Acceleration:** after `REPEAT_ACCEL_AFTER` (10) repeats of one held key (~1.2 s) every further interval is `×
REPEAT_ACCEL_SCALE` (0.6): 95 → 57 ms (≈ 4 frames at 60 Hz instead of 6), the letter jump 150 → 90 ms. It lives in
`edgeRepeat` itself, with no per-call switch: a short list has stopped at its end (`stepIndex`) before the threshold, so
in practice only a long one speeds up (the ~16 000-row ALL list, a RetroArch system, a big folder). The count is per key
and per `states` object, so a release, the other direction or a fresh `states` starts at the normal pace again. **Off
with slow repeat** (`setRepeatScale` ≠ 1) — there a sudden speed-up would overshoot the target.

**Short vs held on the same button:** `edgeHold(states, key, pressed, onTap, onHold)` (`HOLD_MS` 550) — the tap runs **on
release**; `onHold() === false` makes it count as a tap (the Games panel's □: tap opens the details, hold toggles the favorite).

**○ on the home screen** (`handleHomeCircle`, gamepad.js): `edgeHold(buttonStates, 'circle', …, () =>
homeView.onBack(), () => true)` — a short press is the home screen's "back" (open / close the menu), a hold is the TV-mode exit after `tvExitHold`. The exit progress bar only appears after `HOLD_MS`, so a
tap does not flash it. A home screen's own `handleInput` must **not** read ○ (the press edge and the release tap would
fight).

## Button labels per controller type

`renderer/controller/controller-labels.js`: the UI shows glyphs matching the **active controller type** instead of
`✕ ○ △ □ PS` (Xbox → `A B Y X`, generic → `① ② ④ ③`). Every hint builder calls **`btnIcon(action)`** (span markup) /
**`btnGlyph(action)`** (raw glyph); `action` ∈ `confirm`/`back`/`menu`/`alt`/`home`/`view`/`start` (the last two =
the `buttons[8]`/`buttons[9]` pair, `⧉`/`☰`, Nintendo `－`/`＋`); the `.btn-icon` CSS class stays stable (`btn-view`,
`btn-start` too). The type comes from `mainController.type` → the type of the pad that last showed activity
(`detectActivePadType(pads)` → `noteActivePadType`) → `playstation` (default; the DualSense path is unchanged).
A type change makes `main.js`'s `setControllerTypeChangeHandler` re-render the hint row and the home screen. **The
confirm/back branch of `pollGamepad` did not change** — still `buttons[0]`/`buttons[1]`; the Nintendo A/B swap is a
separate hardware-measurement task. Shared with the main process through `shared/controller-id.js`
([../devices.md](../devices.md#controller-identification-and-battery)).

Controller badge on the home screen (`controller-status.js`): `controllerChips(btItems, pads)` + `pickBatteryWarnings(
items, warned, low=15, clear=25)` (pure) + `renderControllerStatus` / `pollControllerStatus` (every 30 s, only when
`!document.hidden`). One toast per device at ≤ 15 % (`toast.controllerBatteryLow`), re-armed only after ≥ 25 %
(hysteresis); zero new IPC.

## On-screen keyboard

`renderer/keyboard.js` — a controller-driven **2D key grid** (alphabetical by default), its own `#keyboardOverlay` above the Settings
panel (`z-index: 250` > the settings overlay's 210). Callback-based (no async UI flow):
`openKeyboard({ title, initial, masked, maxLength, onConfirm(text), onCancel(), ownerStates, layout, dock, live,
onChange(text) })`. Callers: the launcher-add wizard (name/command/arguments chain; the installed-app filter is
`live` + `dock: 'bottom'`), Wi-Fi password (`masked: true`), the games search, the Settings search, launch options.

- The keyboard is the first row of `OVERLAY_STACK` in `pollGamepad()`, before the setup wizard (the keyboard opens above
  a sub-view). Grid model `KB_ROWS` (cells `{ t, v?, w? }`, `t` ∈ `char`/`shift`/`space`/`del`/`ok`/`cancel`; `w` is
  flex styling only — every cell is one navigation step). The pure `nextKeyFocus(rowLens, {r,c}, dir)` does **not**
  wrap at the edges and clamps the column to the last cell of a shorter row (not `navList`, which is 1D).
- Input: D-pad/stick = focus, ✕ = the focused cell (char inserts up to `maxLength`; Shift toggles `kbShift`; Del; OK →
  `onConfirm` + close; Cancel → `onCancel` + close), `masked` shows `•`.
- **`closeKeyboard(gp)`** → `syncEdge(kbConfig.ownerStates, gp, ['cross','cancel'])` on the *caller's*
  `*ButtonStates` (passed as `ownerStates`), so the still-held ✕ is not read as a new press by the caller's `navList`.
- **Optional modes** (built for the games search): `layout: 'compact'` → `KB_ROWS_COMPACT` (5 rows: digits, a–z + space + ⌫
  in the letter row, DONE/CANCEL; no Shift/punctuation) — the active layout is the `kbRows` variable, which
  `renderKeyboard`/`kbActivate`/`handleKeyboardInput`/`kbKey` read, **never `KB_ROWS` directly**; `dock: 'bottom'` →
  `#keyboardOverlay` gets `docked` (transparent background, panel at the bottom edge, title hidden) — the class is
  set **on open** and not removed on close (the 0.15 s fade-out must not jump to the middle); `live: true` +
  `onChange(text)` → called after every edit (grid key, □/△ shortcut, physical key); the caller must reserve space
  behind it (games panel: `--kb-h` + `kb-docked`).
- **DONE/CANCEL buttons:** **Start/Options = DONE** on every keyboard; **○/PS** is DONE too in `live` mode (the text
  stays — the filtering is already visible behind it, and a resetting ○ was misleading: "I close with ○ and all games are
  back"), CANCEL otherwise. A resetting CANCEL in live mode is only the grid's CANCEL button.
- **□ = ⌫, △ = space** on every keyboard (the hint says so).
- **Layouts** (the `keyboardLayout` pref: `abc` / `qwerty` / `qwertz`; user request 2026-12-06): `KB_LAYOUTS` holds only the three
  letter rows (+ `indents` for a typewriter layout); `buildKbRows(layoutId, compact)` builds the whole grid around them (digits,
  punctuation, Shift / space / ⌫, DONE / CANCEL — the same in every layout), so `KB_ROWS` / `KB_ROWS_COMPACT` are just its `abc`
  output. The active layout is the global `kbLayoutId` (`setKeyboardLayout(id)`; the `PREF_VIEWS` load at startup sets it), read at
  **every opening** — a change applies from the next keyboard on. A typewriter layout gets `keyboard-grid-stagger` on the grid: the
  `keyboard-row-letters` rows' char keys are one fixed tenth (`--kb-kw`; the digit / punctuation rows stay flexible — one has 12
  keys) and a row's `indent` (in key widths) becomes a leading `.keyboard-spacer`; the compact layout's last letter row drops its
  indent (space + ⌫ need the room). **The spacer is not a cell** — navigation still runs on the row arrays (`nextKeyFocus`), so the
  column clamps by index, not by screen position.
- **Picking a layout:** Settings → Appearance → *Keyboard layout* (`settings-keyboard-layout.js`, a `createPrefSelectSubview` with
  a `preview`) and the setup wizard's **Keyboard** step (`wizard-keyboard.js`, the same `KEYBOARD_LAYOUT_ROWS`) both show
  `keyboardPreviewHtml(id)` — the real grid, inert (`aria-hidden`, `pointer-events: none`), drawn smaller with `zoom` and at
  most as wide as the real keyboard, so the proportions match.
- **Paste:** Ctrl+V / Shift+Insert → `kbKey('paste')` → `window.launcher.readClipboardText()` (`read-clipboard-text`,
  `lib/ipc/clipboard-ipc.js`, main-side `clipboard` — **since Electron 44 `readText()` is a Promise**) → `sanitizePaste`
  (newlines → space, control chars out, cut at `maxLength` with a toast on truncation). Other Ctrl/Meta combos type no
  letter (AltGr = ctrl+alt keeps its character). Works in masked mode; there is deliberately no controller "Paste"
  button.
- Keyboard fallback: `kbKey(action)` + the `main.js` keydown branch when `keyboardPanel.isOpen()`: direct typing / arrows /
  Enter / Esc / Backspace.

## Controls help

`renderer/controller/controller-help.js` `CONTROLS_HELP` — 3 sections (home / PS combos / Games panel), each row either
`keys` (the `btnIcon()` action names, several for a combo) or a `label` (`L1 / R1`) + a `help.*` i18n key; glyphs follow the
active type. It feeds two views: the setup wizard's `controls` step (`controlsHelpGridHtml()`, a compact grid) and
**Settings → Controllers → "Button layout"** (`settings-controls.js` with `renderFlatSections`, ▲▼ scrolls the rows).
**There is no automatic sync with the code** (the layout is spread over `edge()` calls). Tests: known actions, the PS
combos start with `home`, and the e2e (every sub-view opens; the wizard step fits without scrolling).
