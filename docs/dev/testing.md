# Testing and development limits

## Running the tests

- **`npm test`** = `node --test --require ./test/helpers/setup.js "test/**/*.test.js"` (Node's built-in runner, no
  dependency) on **Node ≥ 24** — `engines` (22.12 until 2026-12-06; Node 22 is EOL on 2027-04-30). A single
  file: `node --test --require ./test/helpers/setup.js test/x.test.js`. **Never run a bare `node --test`**: it matches
  `test/**/*.js` and would run the helpers as tests — that is why the glob is in the script.
- The developer machine's `/usr/bin/node` is Fedora's `nodejs22` — below the floor; the agent shell's `node` is an nvm v24 (an older
  nvm Node fails the glob with "Could not find 'test/**/*.test.js'"). Without a Node ≥ 24, use the next point.
- **`npm run test:electron`** = the same suite on **Electron's own Node** (`ELECTRON_RUN_AS_NODE=1`, Node 24 with Electron 45 — what
  the main process runs on in production: its V8 / BoringSSL build). `lib/` is Electron-free (its deps are injected), so the whole suite
  runs there unchanged; the CI e2e job runs it too (the binary is downloaded there anyway). Node 24's runner prints the `spec` report when
  piped (no `# pass` TAP lines — look for `ℹ fail 0`).
- **The Node major is one number, `engines.node`:** the CI's `node-version` and the `@types/node` major follow it
  (`test/contracts/node-version.test.js`); `install.sh` (its own-Node download) and the git hooks read it themselves. A Node 24 process's
  `comm` is `MainThread` (it names its main thread), not `node` — a test that looks for its own process reads `/proc/self/comm`.
- **Everything is English** (2026-10-28): code, comments, log lines, error reasons, test titles and fixtures, and the docs. Hungarian lives
  only in the program's own UI table (`renderer/i18n/i18n-hu.js`). `test/contracts/english-only.test.js` enforces it (the Hungarian-specific letters and a
  word list); a file that must hold Hungarian *samples* (a Hungarian-locale command output, legacy log lines, the HU UI table) is listed in
  its `ALLOWED` map with the reason. A new test is titled in English from the start.
- **`npm run typecheck`** ([architecture.md](architecture.md#typing-without-a-build-step)); **`npm run lint:shell`**
  (a pinned shellcheck through the npx cache, for a machine without one — deliberately not a devDependency).
- **Git hooks** (`.githooks/`, switched on automatically at every `npm install` by `prepare`; manually `npm run setup-hooks`):
  pre-commit runs `test/contracts/` (~5 s, including the typecheck), pre-push the whole test (+ `lint:shell` only
  without a local shellcheck — the `shell` test already ran it). They look for
  the `engines` Node major themselves (`/usr/bin/node`, `/usr/bin/node-<major>`, `PATH`, the install's own Node, finally Electron's
  Node — `.githooks/lib.sh`). On a failure they print the failing tests' `not ok` lines, so `run_tests` uses the TAP reporter
  (Node 24 prints the spec report even into a pipe; `test/contracts/git-hooks.test.js`). Escape hatch: `--no-verify`. The agent's commits pass through them too.
- What is **not** tested: GUI/Electron logic (`main.js` and `bootstrap.js` cannot be `require`d in a sandbox because of their
  `electron` dependency — which is why logic is extracted into `lib/*.js`, the testable layer; `node --check bootstrap.js` /
  `main.js` at least checks syntax). Changing a data file, schema, IPC channel, `preload.js`, `lib/*.js` or `renderer/*.js`:
  run and extend the tests; GUI behaviour the unit tests do not cover must be validated on real data/commands, not by eye.

## Structure

The test tree mirrors `lib/` and `renderer/` subfolders ([architecture.md](architecture.md#folder-organisation-rules) rule 6).

- **`test/helpers/`** — not test files. `setup.js` (preloaded into every test process): a fresh temp `HOME` and the
  `XDG_CONFIG_HOME`/`XDG_DATA_HOME`/`XDG_CACHE_HOME` cleared, so a test **never** reads or writes the machine's real
  `~/.config/launchers-launcher/` or `~/.local/share/launchers-launcher/` (cover cache, scan cache) — skipped inside a worker thread (a
  `terminate()`d worker's `exit` handler would not run and the temp folder would stay); the scan child processes are forked with
  `execArgv: []` (no preload — they inherit the parent's already temp env). `fs.js`: `tmpDir(prefix)` (auto-removed at
  process end — **do not call `fs.mkdtempSync` directly**, it would linger in `/tmp`), `withTempHome(fn)` (sync or async, then
  restores; lib modules' call-time `os.homedir()` sees it — **never monkey-patch `os.homedir`**), `useTempConfigHome()` (before
  `lib/config/config.js` is required; `reset()`), `mkdirp`, `writeFile(dir, rel, data)`, `writeRawConfigKey` (a hand-broken
  config). `source-tree.js`: the repo's file inventory for the source-level tests — `listFiles(dir, '.js' | /re/, { skip, skipBlobs })`
  (recursive, sorted, repo-relative `/` paths; `node_modules` / `.git` / `.claude` never), `sourceFiles('js' | 'css' | 'sh', …)` (**the
  one definition of what counts as source** — `file-size`, `line-length`, `dead-exports`, `shell` take theirs from it; two hand-written
  walkers once disagreed), `readRepoFile(rel)`, `ROOT`; **a new contract test lists through it, not with its own `readdirSync` walk**.
  `fixtures.js`: synthetic binary fixtures — `buildFakeIso(tree, { noMagic, rawSectors })` (an ISO9660 from a tree
  description, plain 2048 or raw 2352/Mode2-Form1 sectors), `isoDirRecord`, `buildFakeParamSfo`, `serialToBootLine(serial, { ps2,
  subdir })`, `inflatePngPixels`, `buildFakeZip(entries)` (stored/deflate); look here before writing a new launcher fixture.
  `ipc.js`: `fakeIpcMain()` (`channels()`, `invoke`/`send`/`sendSync`) + `fakeLog()` (collects lines, `.warn`/`.error`
  marked). `proc.js`: `spawnNamed(name, t)` — a real, live process under a chosen `comm` (Node renaming itself via `/proc/self/comm`;
  **not a symlink to `sleep`**: Ubuntu 26.04's uutils coreutils refuses to run under a foreign name and exits at once).
  `launcher-list-deps.js`: `fakeDeps()` for the launcher-manage/flatpak-install/variant IPC tests. `entry-pages.js`: `ENTRY_PAGES` — every
  renderer entry page (`index.html`) parsed once: scripts in evaluation order (the module graph resolved), boot scripts, stylesheets,
  ids, markup. `renderer-env.js`: `requireRenderer('<path under renderer/>')` — a renderer ES module (+ its whole import graph) in a
  page-like global scope (the `dom-stub.js` DOM / browser surface, a `window.launcher` Proxy;
  `stubLauncher({ x() {} })` for a spy) — the rules: [renderer/overview.md](renderer/overview.md#file-layout-and-modules).
- **`test/contracts/`** — repo-level, source-text contract tests (not unit tests of one module): `ipc-channels` (preload ↔ main; the
  main-side scan takes EVERY `lib/**/*.js` that calls `sendToRenderer(` — recursive, no hand list), `dom-ids`, `i18n-keys` (every
  `'<i18n-prefix>.<name>'` literal + `tr('…')` + the `group.*`/`menu.*` keys exist in `I18N.hu`, and every key of it is referenced), `settings-views`, `launcher-tables` (the game-source tables' mutual consistency: `EMULATOR_SOURCES` ↔
  `GAMES_SOURCE_IDS` ↔ `GAME_LOADERS`/`GAME_WARMUP_ORDER` ↔ the `startGameLaunch` kind map ↔ the descriptor's `launch` ↔
  `NETWORK_COVER_SOURCES`/`ensure-*-covers`/`COVER_LAUNCHERS` ↔ `LAUNCHER_ID_TO_GAMES_SOURCE` — **for a new emulator this tells you which
  table was missed**), `renderer-smoke` (the entry page's modules in evaluation order, their `import` / `export` stripped, compiled with `vm.Script` as one scope, plus a DOM-stub run that calls the main render
  functions on fake data — the shared infra + the `HOME_DRIVER` part for the sidebar; it catches an `undefined.map`), `entry-pages`
  (one `homeView` registrar between `state.js` and `gamepad.js`, every renderer file loaded, the `styles/sidebar/` numbering),
  `pref-keys` (the preload's `PrefKey` union = `PREFS`, the renderer's literal pref keys, the toggles' toast keys), `node-version` (the CI's
  `node-version` and `@types/node` = the `engines` major), `require-smoke` (every `lib/**/*.js` required
  in a sandbox), `typecheck` (`tsc`, `t.skip()` without `typescript`), `shell` (`bash -n` + `shellcheck`, `t.skip()` without it), `install-sh`,
  `host-packages-mirror` (install.sh `pkg_for()` ↔ `PACKAGE_MAP`), `desktop-entry`, `docs-links`, `claude-md` (**CLAUDE.md ≤ 120 KB** — a
  module detail belongs in docs/dev, not there), `data` (catalog schema
  + existing icons), `timings`, `window-hardening`, `csp`, `css-links`, `html-escape`,
  `flatpak-ids`, `file-size` (300 lines per JS, 400 per CSS, no exceptions), `file-growth` (a staged file over 200 lines grows by at most 40 lines
  per commit; nothing staged = nothing checked; `FILE_GROWTH_OK=1` for a real exception), `dead-exports` (a `lib/` /
  `shared/` export or a `renderer/` ES export used neither by the app outside its module nor inside it — kept alive only by its test —
  fails: delete it and point the test at what the app calls; "outside" follows the imports — only a file that requires / imports the
  module, or reaches it as a property, counts, so a same-named function elsewhere or a re-export keeps nothing alive; nor does the
  module's own use of a name it IMPORTED — re-exporting `translateFlatpakDocPath` / `encodePng` / `parsePlaytime` from a library only
  for a test was the gap, 2026-12-09; a renderer `setX`
  of a module with `let` state is the state seam; a deliberate test seam / the bt-trigger's shell-mirror parser is allow-listed with the
  reason; comments do not count as a use), `tv-mode-enter-trust`, `user-guide`, `english-only`. Repo root from there: `path.join(__dirname, '..', '..')`.
- **`test/launchers/shared/`** — the single test of the shared format parsers (imported from the shared module itself — a library
  does not re-export them); the launcher tests only check launcher-specific wiring.
- **Table-driven where the source is a table** (e.g. `test/ipc/launch-ipc.test.js` `EMULATOR_CASES`: every path-based flatpak
  emulator × missing path / OK / id-less path hash — a new emulator = one row).
- **Notable regression guards:** `melonds-library.test.js` monkey-patches `fs.readSync` to **measure bytes read** on a > 6 MB zip entry
  (a whole-file read fails it) and `fs.openSync` to count calls on an unchanged second scan; the `playtime.dat` /
  `persistent_settings.dat` launchers' `lastLaunchedAt` ISO-string assertion; `cemu-library.test.js`'s fixture **writes the
  `iconTex.tga` itself** — the test once passed only because the machine's real cover cache held the same title id; the `setup.js`
  isolation exists against such hidden machine dependencies.
- **Deliberately live, machine-dependent calls:** `detectLauncherInstall` in `launcher-list/launcher-list.test.js` (the live PATH /
  `flatpak info`) and
  `host-deps/selftest.test.js` (`which node`).
- Tests that use the network are mocked (`download` injected); a live `systemctl`/`cec-ctl`/`bluetoothctl` call is never tested —
  only the pure parsers and state machines (the `cec.js`/`bluetooth.js` pattern); every timer test ends with an immediate clear so no
  `setTimeout` stays alive in the runner's event loop.
- The end-user guide has its own contract: `test/contracts/user-guide.test.js` — a new scene = an image + a reference in the guide.

## End-to-end smoke

**`npm run test:e2e`** loads the **real** `index.html` into an offscreen `BrowserWindow` with a `window.launcher` Proxy stub
(`test/e2e/preload-stub.js`; fake data in `test/e2e/fixtures.js`, shaped like the real handler replies — **for a new invoke channel
add a row there**, or the renderer gets `undefined`; a preference = one key in the `getPref` fixture function; the renderer's `setPref` calls are in `__e2e.calls` as
`c.name === 'setPref' && c.args[0] === '<key>'`; a reply that changes mid-scenario — a device that appears — is
`__e2e.overrides.<method> = (...args) => reply`, deleted by the same scenario — also the way to spy on a renderer action: an imported
function cannot be replaced). A scenario body (`ev()`) sees every renderer module's exports as live, read-only `window` getters
(`test/e2e/renderer-scope.js`); it writes state through the owner's setter (`setGamesPanelMemory(null)`). **The stub's `navigator.getGamepads` returns no pad, and the real pads'
`gamepadconnected`/`gamepaddisconnected` events are swallowed**: Chromium sees the machine's own controllers even in the offscreen
window, and a DualSense in use during a run stepped lists through the live `pollGamepad` loop — 6–7 scenarios failed at random
(2026-12-05). A scenario that needs the real input path swaps in its own fake pad and restores the stub (the left-stick scenario).
Order: the logo splash,
the sidebar boot (it expects the startup state), the idle home's animation guard, the shared-infra scenarios (Settings + **every**
sub-view opening, the Games panel with 16 000 RetroArch ROMs — virtualisation + deep focus visible + the DOM bound —, search with the
docked keyboard, UI scale `large`, the screen-reader announcement, game details, …), then the rest of the `SIDEBAR_SCENARIOS` (rail + header geometry, ○ tap → widened menu, ▼ ✕ / L2 / R2
section switches, the docked Settings' quick ◀▶ / ✕ (asserted on the `setPref` calls), the ○ that closes a panel is not a tap, the
launcher grid → popup → Settings ▸ → Category ▸ → `setLauncherCategory`, the "＋" tile's preset add wizard, a user-made section
created from the menu, the games view: selected landscape card + backdrop + lazy details + buttons zone + △ details overlay
whose closing ○ is not a home tap, the buttons above the hint row, "All games" → Games panel), the
[performance guards](#performance-guards) last. **`shot()` forces a repaint (`invalidate` + two frames) before
capturing** — the offscreen window otherwise hands back the PREVIOUS painted frame (a popup looked half-transparent / missing on
the image while its computed style was fully opaque). It fails on any
renderer error (`error`/`unhandledrejection`/`logClientError`/`console.error`). It is **not** part of `npm test` (`e2e.spec.js`, not
`*.test.js`; ~1.5 min, starts an Electron binary; the child env drops `ELECTRON_RUN_AS_NODE`, so it runs from the agent sandbox too).
**It runs with `--ozone-platform=headless`**: no display server is needed or touched (without it Electron picks the session's
Wayland / X11 and dies on a machine that has none — "Failed to connect to Wayland display"); Chromium then renders in software and logs
a few harmless `eglInitialize … Could not open the default X display` / "Exiting GPU process" lines on stderr. With `CI` set, a missing
Electron binary **fails** instead of skipping. Options:
`E2E_WIDTH`/`E2E_HEIGHT` (e.g. 3840×2160, 2560×1080) and `E2E_SHOTS=<folder>` (PNG screenshots, for before/after an Electron upgrade).
Directly: `env -u ELECTRON_RUN_AS_NODE node_modules/electron/dist/electron test/e2e/harness.js --headless --no-sandbox --ozone-platform=headless`
→ an `E2E_RESULT <json>` line (with each scenario's `details` and `ms`). **In e2e, any scenario that assumes a fresh Games panel starts
with `gamesPanelMemory = null;`.** The steps shared by the scenario files (`ev`, `waitFor`, `animationsDone`, `FAKE_PAD`) are in
`test/e2e/e2e-helpers.js`.

### Performance guards

The kiosk screen stays on for hours, so the e2e also guards what it costs while nothing happens (`test/e2e/perf-guards.js`, 2026-12-08):
an infinite animation wakes the compositor and the GPU process every frame, a node / listener / interval kept per opened overlay adds up
over a day.

- **No running animation when nothing moves.** `runningAnimations(win, coverSel)` lets the finite animations end (fades,
  transitions; at most 5 s), then lists what `document.getAnimations()` still has `running` — that runs every frame —, marking a
  target that is hidden (`opacity: 0` / `visibility: hidden` on it or an ancestor: still animated,
  [renderer/overview.md](renderer/overview.md#loading-indicators-and-empty-states)) or outside an open full-screen, opaque cover.
  - **The idle home screen** — right after the boot scenarios **and** once more after the whole run (every overlay opened and
    closed many times): nothing may run. An exception (an infinite animation on the idle home screen) needs a documented design
    decision, named in a comment where the guard lets it through; the screensaver's motion is one, but it never starts in these checks.
  - **Behind a game:** `launchLauncher('steam')` + an `active-session` push — the offscreen window never has the focus, so
    `gameHoldsScreen()` is true at once and the input loop parks (`body.behind-game`). Checked on the loading screen, its "returning"
    state and the home screen with the session still running (the launch ended by a `launcher-revealed` push): nothing may run; the
    loading screen's paused wave + blinking text prove the check sees them.
  - **The home screen's infinite indicators** (the warm-up spinner, a download chip's sliding bar) under Settings, the Games panel
    and the screensaver: not hidden, not covered while they run. This one found both of them animating unseen (fixed the same day).
- **The Games panel's DOM bound** — in its 16 000-ROM scenario (`harness.js` `GAMES_PANEL_MAX_ELEMENTS`): the element count of
  `#gamesOverlay` at the top, at item 12 000 and after walking back up (a render per 250 items), in the list and in the grid.
  Measured 2026-12-08: list 273 / 513 / 273, grid 514 / 1030 / 550 (the fixture ROMs have no cover file — a real cover adds its
  `<img>`); bounds list 1000, grid 2000. The window is counted in items (`VIRT_HALF_WINDOW` = 120 each side of the focus), so
  `E2E_WIDTH`/`E2E_HEIGHT` do not change it.
- **Overlay leak rounds:** 50 rounds of open + close — Settings with 7 sub-views (Launchers, Accessibility, Diagnostics, Log, Startup
  display and audio, Wi-Fi, BT controller), the Games panel (16 000 ROMs, the focus deep, the filter popup, the details card), the
  system menu, the launcher menu anchored as from the sidebar, the sidebar menu, the keyboard, the screensaver. After round 5 and round
  50: a full GC (`HeapProfiler.collectGarbage` over `win.webContents.debugger.attach('1.3')`), then `Memory.getDOMCounters` (`nodes`,
  `jsEventListeners`, `documents`), `document.getAnimations().length` and the intervals started since the scenario began and still
  live (a `setInterval` / `clearInterval` wrapper). Allowed growth: nodes 20, listeners 2, documents 1, animations 2, intervals 0.
  Measured 2026-12-08 (1080p, at the end of the run): nodes 2770 → 2770, listeners 20 → 20, documents 9 → 9, animations 5 → 5 (the
  loading screen's paused ones), intervals 1 → 1 (the audio-device refresh of the Startup view, replaced on each open); a deliberately
  injected one node + one listener + one interval per round showed +45 each and failed. ~160 ms a round → ~8 s; on two cores with
  software rendering (as on a CI runner: `taskset -c 0,1 … --disable-gpu`, see below) ~230 ms → ~11 s. A round waits for one frame
  only (after the Games panel's deep render) and runs at 120 fps (set for the scenario, then back to 30): with six frame waits the
  software-rendered round took ~500 ms.
  - The JS heap (`Runtime.getHeapUsage`) is only reported: it grows ~3–5 KB a round, and a heap-snapshot diff (rounds 60 → 160) showed
    only V8 code objects — every `ev()` compiles a new script —, no page objects.
  - Count only after a short pause + two frames: an `<img>` whose load is pending keeps its detached element alive (the node count
    wobbled by ~25 between two counts without it). The stub's own logs (`__e2e.calls` / `heartbeats`) are cleared every round.
  - A new overlay / panel with its own state, timers or listeners: one open + close in the round (`LEAK_ROUND`).

### CI (GitHub Actions)

`.github/workflows/ci.yml`, on every push to `main` and every pull request, two jobs on `ubuntu-latest`: **`test`** (`npm ci` with
`ELECTRON_SKIP_BINARY_DOWNLOAD=1` → `npm run typecheck` → `npm test`) and **`e2e`** (`npm ci` with the binary, `~/.cache/electron`
cached by the lockfile → `npm run test:e2e`; on failure the `E2E_SHOTS` screenshots are uploaded as the `e2e-shots` artifact). No
xvfb — see the headless note above. The runner has `shellcheck` (Ubuntu's, older than the npx one of `npm run lint:shell`), so
`test/contracts/shell.test.js` is not skipped there. It runs where the workflow file is: the public repository (one run per
release; `tools/publish-public.sh` runs the same tests as its gate before pushing) and the development repository if Actions are on.
**The checkout is shallow** (`actions/checkout` fetches only the pushed commit): a test that reads git history past `HEAD` (an older
commit's existence, a diff against it) checks `git rev-parse --is-shallow-repository` and skips that part there — green locally, red in CI.
**Bumping an action** (`actions/checkout` …): read its release notes for a breaking input change first. First runs confirmed on
the public repository: v1.1.0 (2026-10-29) and v1.1.1 (2026-11-02), both green; the `e2e` job was added 2026-12-04 (verified
locally without any display variable and in a clean Ubuntu 24.04 container, see [testing in a container](#ci-in-a-container)).

### CI in a container

Before a release, the next CI run can be predicted locally (2026-12-04: both jobs as on the runner). `podman run --rm -v <dir>:/ci:ro,Z
docker.io/library/ubuntu:24.04 bash /ci/run.sh`, where `<dir>` holds the working tree as a tar (`git ls-files -co --exclude-standard -z
| tar --null -T - -cf tree.tar` — uncommitted changes included, `node_modules` not) and a copy of `~/.cache/electron/<hash>/` (saves
the ~110 MB download). The script: `apt-get install` `git xz-utils shellcheck unzip` + Chromium's runtime libraries (`libgtk-3-0t64
libnss3 libgbm1 libasound2t64 libxss1 libxtst6 libatk-bridge2.0-0t64 libcups2t64 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1
libxrandr2 libpango-1.0-0 libcairo2 libxshmfence1 fonts-dejavu-core` — the runner has them through its preinstalled Chrome), the
official Node tarball of the `engines` major checked against `SHASUMS256.txt`, then **as a non-root user** (root ignores file modes — the `0600` /
trust tests would lie) in a fresh `git init` of the tree with `CI=true`: `ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci` → typecheck →
`npm test`, then `npm ci` with the binary → `npm run test:e2e`. No display variable exists in the container — that is the point.

**⚠️ Do not measure an animated element after a fixed `sleep()`:** the offscreen window gets frames less often on a loaded machine and an
animation advances with frames (after 700 ms of wall clock a 0.42 s transition was still at 300 ms) — wait for the animations'
`finished` — the harness's `animationsDone(win, selector)`. **A CI-only e2e failure of this kind reproduces locally with software
rendering** (the runner has no GPU; a loaded CPU or a 4K run alone did not show it, 2026-12-07): `env -u ELECTRON_RUN_AS_NODE taskset
-c 0,1 node_modules/electron/dist/electron test/e2e/harness.js --headless --no-sandbox --ozone-platform=headless --disable-gpu` (the
`E2E_RESULT` line on stdout lists the failures) — there the docked-Settings scenario's fixed 300 ms wait saw the rail still mid-collapse.

### Install smoke test in containers

`tools/install-smoke.sh` runs the real installer on clean distro images — **by hand, not in CI** (podman + network). Default:
Debian 13, Fedora (`latest`) and Arch, in parallel, one log each (`ubuntu` = 26.04 LTS is also known; `name=image` for any other).
About a minute per distro on the development machine. **Run it after changing `install.sh`, `pkg_for()` / `PACKAGE_MAP` or
`engines.node`.**

- **Host:** the working tree as a tar (as in [CI in a container](#ci-in-a-container), uncommitted changes included; a copy
  without `.git` — a release archive, the release gate's export — is tarred whole, without `node_modules`) + the
  lockfile's Electron zip from `~/.cache/electron` (its folder name is a hash of the URL, so it is found in the container too);
  `podman run --pull=newer --cap-add=AUDIT_WRITE` (sudo writes to the audit log; rootless podman leaves the capability out).
- **In the container, as root — only what a desktop install already has:** `sudo` + a non-root user with passwordless sudo
  (root ignores file modes, and `install.sh` must call `sudo` itself). Debian: the apt lists are removed again, so
  `install.sh` runs its own `apt-get update`; Arch: `pacman -Syu` (the image ships without package databases, a real system
  has synced ones). The tree goes to the default `~/launchers-launcher`.
- **As the user:** `install.sh --yes --no-autostart`, then the checks (`SMOKE ok|FAIL` lines, summed up per distro): every
  `PACKAGE_MAP` command is present — the one the run did not install (`cec-ctl`, no CEC device) is installed now from its
  mapped package, so a wrong name fails —, the launcher's own `selftest.checkCommands()`, the Flathub user remote, the
  `.desktop` `Exec=`, and `npm test` with the Node the install left (the per-user one if it downloaded it).
- **Not covered:** the auto-start chain (no user systemd), starting Electron / the GUI, a KDE or Wayland session, Bluetooth
  and CEC hardware — for those, a VM per distro: [vm-testing.md](vm-testing.md).
- **First run (2026-12-05):** every package name right on all three. Debian 13 (Node 20) and the Fedora image (no Node) took the
  per-user Node download. Finding: a minimal Fedora has no `which`, which the launcher's command lookups need — `install.sh`
  now requires it ([infrastructure.md](infrastructure.md#host-dependencies)).
- **Second run (2026-12-07, all four):** Debian and Arch passed. The Fedora image has no `ps` either (procps-ng) — the launcher's
  running-program detection and the `bin/` scripts' `pgrep` / `pkill` need it — so `install.sh` now requires it. Ubuntu 24.04 failed:
  it ships Plasma 5.27, whose `kscreen-doctor` is in `libkf5screen-bin`; `libkscreen-bin` (Plasma 6) is not there, and apt aborts the
  whole install. The KDE path needs Plasma 6 anyway ([platforms.md](platforms.md#distros)), so `ubuntu` now means 26.04 LTS (Plasma 6.6).
- Test without a container: `test/tools/install-smoke.test.js` (`--help`, target check before the engine, the `install.sh`
  flags it uses exist).

## Reproducing CSS/layout bugs without a GUI: offscreen Electron render

The agent shell has `ELECTRON_RUN_AS_NODE=1` (so `electron .` / `npm start` runs as plain Node, with no window — presumably a deliberate
guard); a real GUI/gamepad test must be done by the user from a normal terminal (`npm start`). The restriction can be bypassed for
**layout debugging** with a separate **agent-written** script (kept in the scratchpad, **not in the repo**) that starts the *real*
Electron binary with `env -u ELECTRON_RUN_AS_NODE node_modules/electron/dist/electron <script.js> --headless --no-sandbox`, creating
`new BrowserWindow({ show: false, webPreferences: { offscreen: true } })` — this runs the real Chromium layout engine without GPU or a
display. `win.loadFile(...)` loads the real `index.html` (read-only from the repo) with its own `webPreferences.preload`
(`contextIsolation: false`) installing a Proxy-stubbed `window.launcher` (every call returns `Promise.resolve(...)`; the real
`preload.js` `contextBridge` cannot work without IPC). The renderer is ES modules, so their names are not
page globals: import them in the `executeJavaScript(...)` body (`const m = await import(new URL('renderer/x.js', document.baseURI).href)`
— the same, already loaded instance) or prepend `test/e2e/renderer-scope.js` `RENDERER_SCOPE` (every export as a live, read-only
`window` getter, as the e2e `ev()` does); state is written through the owner's setter, and `element.getBoundingClientRect().toJSON()` returns exact pixel data (**a raw `DOMRect` is not structured-cloneable**, `.toJSON()` is
needed). **Gotcha:** do not measure a CSS-`transition`ed property (e.g. `.settings-overlay.visible .settings-panel { transform: scale(1) }`)
in the same synchronous `executeJavaScript` call in which you added `.visible` — the measured value is still the transition's *start*; use a
second, separate call with a real `setTimeout` in the main process (≥ the transition duration) between the two. This is how the `.games-grid`
`flex: 1` collapse-to-zero-height bug was found.

## A visible window without taking over the screen: a nested compositor

When something needs a real, mapped window (window reveal, VRAM, multi-monitor logic), run it inside a nested, virtual compositor
on its **own** D-Bus and its **own runtime dir**, both set **before** `dbus-run-session`, inside a throwaway scope:

```sh
RT=<short private dir, mode 0700>   # the Wayland socket path is limited to 108 bytes
systemd-run --user --scope --unit=<name> -- env XDG_RUNTIME_DIR="$RT" timeout -k 5 90 dbus-run-session -- \
  kwin_wayland --virtual --width 1920 --height 1080 --socket <name> --exit-with-session <script> > out.log 2>&1 < /dev/null
systemctl --user stop <name>.scope   # the portals the nested session started outlive it
```

- **⚠️ Never `dbus-run-session -- env XDG_RUNTIME_DIR=… <compositor>`, and never without a private `XDG_RUNTIME_DIR`.** The private `dbus-daemon`
  then keeps the real `/run/user/<uid>`, and the nested session D-Bus-activates a second `xdg-document-portal` on it. That portal
  unmounts the session's live FUSE mount at `/run/user/<uid>/doc` when it starts ("a stale mount"), and on exit it removes its own.
  The session's portal goes on without a mount, and **every `flatpak run` fails at once** (`bwrap: Can't find source path
  /run/user/1000/doc/by-app/<app id>`). In the launcher this showed as "… exited immediately (code 1)" for every flatpak game
  (2026-12-07, after three VRAM probes). Repair: `systemctl --user restart xdg-document-portal`, then `findmnt /run/user/$UID/doc`.
- No pipe on the output (`> out.log`, not `| grep`): the orphaned `xdg-desktop-portal-kde` keeps the pipe open, and the command hangs.
- Electron inside: `--ozone-platform=wayland` (a scratch run only; `WAYLAND_DISPLAY` = the `--socket` name). GNOME Shell works the
  same way (`gnome-shell --headless --wayland --no-x11 --virtual-monitor 1920x1080 …`, [platforms.md](platforms.md)).

## Measuring the live launcher's resource use

Measure before optimizing — the agent can read the user's running launcher from `/proc` (same user, read-only), no GUI needed:

- **Start** it as `bash bin/start.sh` (not `npm start`: npm would stay as an extra parent process and blur the memory numbers).
- **`npm run measure-resources -- [--seconds 10] [--threads] [--json] [--pid <n>]`** (`tools/measure-resources/`) does the
  sampling: it finds the launcher's Electron main process (an npm-installed Electron whose app folder's `package.json` is
  `launchers-launcher` — wherever the folder is, the symlinked live install included; `--pid` overrides; more than one running
  instance → it lists them), walks its tree and prints per process the CPU % of one core over the window (`/proc/<pid>/stat`
  utime + stime), the `Pss:` of `smaps_rollup` (memory without double-counting shared pages), with `--threads` the busiest threads
  (renderer main thread = `electron`, `Compositor`; main has a `WorkerThread` while the scan worker lives), the GPU process's VRAM /
  GTT, the **reaped child processes' CPU** (the delta of main's `cutime + cstime` — the external commands it ran; a game that exits
  inside the window lands there too), the excluded processes and the orphans. Labels by `--type=` / `--utility-sub-type=`
  (gpu-process, renderer, `utility network` / `audio`, zygote). A child of main that is **not** an Electron helper (a launched game /
  launcher / a running command) is listed as excluded, with its subtree, never measured. `--json` for scripts. Exit 1 = nothing to
  measure, 2 = a bad option.
- **Chromium rewrites the command line of all its processes** (setproctitle — the main one too): `/proc/<pid>/cmdline` is one
  space-joined string with the resolved Electron path (`…/gaming-launcher/node_modules/electron/dist/electron`, not the symlinked
  folder it was started from), not NUL-separated arguments — a `/proc` reader must split it (`proc-parse.js` `parseCmdline`).
  The GPU process is a child of the unsandboxed zygote, the renderer of the other zygote, the network service of main
  (2026-12-08, Electron 45). Tests on fixture text and a fake `/proc` folder: `test/tools/measure-resources/`.
- **In-app trend:** the hourly `[resources]` log line ([infrastructure.md](infrastructure.md#diagnostics-log-startup-timeline-format-drift))
  and Diagnostics → Version's "External commands" row (the spawn rate since start, from `lib/exec.js` `getExecStats`).
- **What is the renderer doing:** start with `bash bin/start.sh --remote-debugging-port=9222` (localhost only — restart normally
  afterwards), then over CDP (`http://127.0.0.1:9222/json/list` → the page's `webSocketDebuggerUrl`, Node's global
  `WebSocket`): `Profiler.start`/`stop` for a JS profile (mostly `(idle)`/`(program)` = native work, not JS), and `Runtime.evaluate`
  of `document.getAnimations()` for animations ticking on hidden elements.
- **Baseline (2026-12-03, this machine, idle home screen):** ~2 % of one core, ~330–380 MB PSS; while a game runs ~1 % and
  ~330–340 MB (main ~110, renderer ~95, GPU ~65, network ~24, audio ~21, zygotes ~26). **Where the in-game 1 % went (2026-12-06,
  measured in isolation):** ~0.7 % the UI sounds' never-suspended `AudioContext` — fixed, it is suspended after 4 s of silence
  ([overview.md](renderer/overview.md#navigation-feedback)) —, ~0.25 % the PS + Select evdev watcher (`lib/evdev/evdev-pads.js`: the 50 ms
  drain + the 2 s `/sys/class/input` rescan). **2026-12-08:** hotplug is an inotify watch on `/dev/input` now (+ a 30 s safety
  rescan), and the watcher measured in isolation went ~0.15 % → **~0.10–0.12 %** of a core — the 50 ms drain alone (~0.11 %), which
  stays (a slower drain risks the kernel's evdev buffer overflowing under constant stick events;
  [devices.md](devices.md#which-pad-pressed-the-ps-combo-evdev)). Behind the game (2026-12-07: the launcher stays mapped, [launching.md](launching.md#the-launch-state-machine)) the renderer parks its pad loop and pauses every animation, so it should paint nothing and the GPU process stay idle — **the CPU not re-measured yet** ([open-items.md](open-items.md)).
- **GPU memory (VRAM):** amdgpu reports it per DRM client in `/proc/<gpu-process pid>/fdinfo/*` (`drm-memory-vram:` / `drm-memory-gtt:`,
  sum once per `drm-client-id`; newer kernels also print the generic `drm-resident-*`, the tool's fallback) — the tool's "GPU memory"
  line. Without taking over the screen: the real `index.html` with the user-guide sample data
  (`tools/user-guide/user-guide-preload.js`) in a **visible** window inside a nested, virtual KWin
  ([recipe](#a-visible-window-without-taking-over-the-screen-a-nested-compositor): its own D-Bus **and** runtime dir — else the
  host's flatpaks break), the GPU pid from `app.getAppMetrics()`. **2026-12-07, 1080p,
  generated covers:** home ~144 MiB; behind the game with the loading screen ~152 MiB before, **~93 MiB** since the covered UI is
  `visibility: hidden` there (`styles/01-base.css`); a hidden window ~99 MiB. Real JPEG covers and 4K cost more.
  **2026-12-08, same setup, CPU of all Electron processes over 10 s:** idle home 0.8 % (1080p and 4K; 4K VRAM ~307 MiB); the
  screensaver (7 sample launchers) 5.2 % / 5.0 % at 1080p / 4K since its motion is compositor animations — the rAF loop before it
  ~16 % / ~15 % ([home.md](renderer/home.md#screensaver)).
- **Look for orphans** before and after a measurement (the tool's last line): npm-Electron `--type=` processes with no Electron main
  above them (adopted by `systemd --user`). On 2026-12-06 a killed instance had left its GPU, network and audio processes running for
  1.5 h (~165 MB PSS); a `kill -9` of a scratch instance's main on 2026-12-08 took its helpers down with it — so it does not happen on
  every kill.
- **Systemd's per-scope numbers include the game:** a launched program is a child of the launcher, inside its
  `app-launchers\x2dlauncher-<pid>.scope`, so the journal's "Consumed … CPU time, … memory peak" line (and the KDE System Monitor's
  per-application view) count the game as the launcher's.

## The end-user guide screenshots and clips

`npm run user-guide-shots` (`tools/user-guide/`) renders the real UI offscreen with invented sample data into `docs/user-guide/img/`.
**After a visible UI change, run it again and commit the images.** A new scene = an image + a reference in the guide
(`test/contracts/user-guide.test.js`). Tests: `test/tools/`. **The output is byte-for-byte reproducible:** the sample data has fixed
dates and the preload (`user-guide-preload.js`) fixes the page's clock at 20:30 (a `Date` subclass, time running on from there; every
scene loads the page anew) — so a re-run changes only the images whose UI really changed; a changed image without a UI change means a
new source of nondeterminism (a real `Date`, random data) to pin down.

`npm run user-guide-clips` records the animated clips of the README and the guide (`docs/user-guide/clips/*.webp`, `--only=<name>`
for one) on the same page (`user-guide-harness.js`): one `CLIPS` row in `user-guide-clips.js` = its preference overrides (the page's
`?prefs=` query, read by the preload), an optional `crop` region + output width (the wizard is a small popup) and its button steps.
- **The input is the app's own:** a fake DualSense behind `navigator.getGamepads` (`user-guide-pad.js`), read by the running
  `pollGamepad` loop — edge triggers, holds, the idle-throttled poll (a tap is held 140 ms for it) all real. The pressed button is shown
  in a badge (the app's glyphs, `btnGlyph`; "HOLD" on a held press); the badge and the hidden tip bubble exist only in the recording.
- **Recording without ffmpeg:** the offscreen window's `paint` frames are sampled on a steady 15 fps clock (`framesDue`), each sample
  keeps only the changed rectangle (`changedRect`, exact pixels), and at the end Chromium's canvas encoder (`OffscreenCanvas`
  `convertToBlob('image/webp')`, in the page) makes each rectangle a lossy still that `user-guide-webp-mux.js` joins into one looping
  animated WebP — every frame replaces its rectangle (no blending), so no lossy error carries over. Real time is kept: a pause in the
  steps is a pause in the clip. A ~17 s clip at 960 px is ~0.3–0.6 MB.
- **Not byte-for-byte reproducible** (wall-clock sampling): re-run and commit a clip only after a notable visible change — every
  committed version stays in the git history. A clip should end where it started (a seamless loop) and show its result for ~1 s.
- Checking a clip: ffmpeg cannot decode an animated WebP — `magick clip.webp -coalesce f_%03d.png` (ImageMagick) gives the frames,
  `magick identify -format "%T\n"` their durations (ms).

## Documentation upkeep

`test/contracts/docs-links.test.js` keeps the documentation honest: every internal link and `#anchor` in `docs/dev/` resolves, every
`lib/**` module is mentioned in `docs/dev/`, every `docs/dev/<page>.md#anchor` referenced from the code exists, and the repo contains
no reference to the retired planning-notes folder.
