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
  Node — `.githooks/lib.sh`). Escape hatch: `--no-verify`. The agent's commits pass through them too.
- What is **not** tested: GUI/Electron logic (`main.js` and `bootstrap.js` cannot be `require`d in a sandbox because of their
  `electron` dependency — which is why logic is extracted into `lib/*.js`, the testable layer; `node --check bootstrap.js` /
  `main.js` at least checks syntax). Changing a data file, schema, IPC channel, `preload.js`, `lib/*.js` or `renderer/*.js`:
  run and extend the tests; GUI behaviour the unit tests do not cover must be validated on real data/commands, not by eye.

## Structure

The test tree mirrors `lib/` and `renderer/` subfolders ([architecture.md](architecture.md#folder-organisation-rules) rule 6).

- **`test/helpers/`** — not test files. `setup.js` (preloaded into every test process): a fresh temp `HOME` and the
  `XDG_CONFIG_HOME`/`XDG_DATA_HOME`/`XDG_CACHE_HOME` cleared, so a test **never** reads or writes the machine's real
  `~/.config/launchers-launcher/` or `~/.local/share/launchers-launcher/` (cover cache, scan cache) — skipped inside a worker thread (a
  `terminate()`d worker's `exit` handler would not run and the temp folder would stay). `fs.js`: `tmpDir(prefix)` (auto-removed at
  process end — **do not call `fs.mkdtempSync` directly**, it would linger in `/tmp`), `withTempHome(fn)` (sync or async, then
  restores; lib modules' call-time `os.homedir()` sees it — **never monkey-patch `os.homedir`**), `useTempConfigHome()` (before
  `lib/config/config.js` is required; `reset()`), `mkdirp`, `writeFile(dir, rel, data)`, `listJsFiles(dir)`, `writeRawConfigKey` (a hand-broken
  config). `fixtures.js`: synthetic binary fixtures — `buildFakeIso(tree, { noMagic, rawSectors })` (an ISO9660 from a tree
  description, plain 2048 or raw 2352/Mode2-Form1 sectors), `isoDirRecord`, `buildFakeParamSfo`, `serialToBootLine(serial, { ps2,
  subdir })`, `inflatePngPixels`, `buildFakeZip(entries)` (stored/deflate); look here before writing a new launcher fixture.
  `ipc.js`: `fakeIpcMain()` (`channels()`, `invoke`/`send`/`sendSync`) + `fakeLog()` (collects lines, `.warn`/`.error`
  marked). `launcher-list-deps.js`: `fakeDeps()` for the launcher-manage/variant IPC tests. `entry-pages.js`: `ENTRY_PAGES` — every
  renderer entry page (`index.html`) parsed once: scripts in evaluation order (the module graph resolved), boot scripts, stylesheets,
  ids, markup. `renderer-env.js`: `requireRenderer('<path under renderer/>')` — a renderer ES module (+ its whole import graph) in a
  page-like global scope (the `shared/*.js` names, the `dom-stub.js` DOM / browser surface, a `window.launcher` Proxy;
  `stubLauncher({ x() {} })` for a spy) — the rules: [renderer/overview.md](renderer/overview.md#file-layout-and-modules).
- **`test/contracts/`** — repo-level, source-text contract tests (not unit tests of one module): `ipc-channels` (preload ↔ main; the
  main-side scan takes EVERY `lib/**/*.js` that calls `sendToRenderer(` — recursive, no hand list), `dom-ids`, `i18n-keys` (every
  `'<i18n-prefix>.<name>'` literal + `tr('…')` + the `group.*`/`menu.*` keys exist in `I18N.hu`), `settings-views`, `launcher-tables` (the game-source tables' mutual consistency: `EMULATOR_SOURCES` ↔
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
  `flatpak-ids`, `file-size` (450 lines per JS, 600 per CSS; the older big files as ratchet exceptions), `tv-mode-enter-trust`, `user-guide`, `english-only`. Repo root from there: `path.join(__dirname, '..', '..')`.
- **`test/launchers/shared/`** — the single test of the shared format parsers; the launcher tests only check launcher-specific
  wiring (the re-export identity is checked by the shared test).
- **Table-driven where the source is a table** (e.g. `test/ipc/launch-ipc.test.js` `EMULATOR_CASES`: every path-based flatpak
  emulator × missing path / OK / id-less path hash — a new emulator = one row).
- **Notable regression guards:** `melonds-library.test.js` monkey-patches `fs.readSync` to **measure bytes read** on a > 6 MB zip entry
  (a whole-file read fails it) and `fs.openSync` to count calls on an unchanged second scan; the `playtime.dat` /
  `persistent_settings.dat` launchers' `lastLaunchedAt` ISO-string assertion; `cemu-library.test.js`'s fixture **writes the
  `iconTex.tga` itself** — the test once passed only because the machine's real cover cache held the same title id; the `setup.js`
  isolation exists against such hidden machine dependencies.
- **Deliberately live, machine-dependent calls:** `isLauncherInstalled` in `launcher-list/launcher-list.test.js` (`which`/`flatpak info`) and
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
the sidebar boot (it expects the startup state), the shared-infra scenarios (Settings + **every** sub-view opening, the Games panel with
16 000 RetroArch ROMs — virtualisation + deep focus visible —, search with the docked keyboard, UI scale `large`, the screen-reader
announcement, game details, …), then the rest of the `SIDEBAR_SCENARIOS` (rail + header geometry, ○ tap → widened menu, ▼ ✕ / L2 / R2
section switches, the docked Settings' quick ◀▶ / ✕ (asserted on the `setPref` calls), the ○ that closes a panel is not a tap, the
launcher grid → popup → Settings ▸ → Category ▸ → `setLauncherCategory`, the "＋" tile's preset add wizard, a user-made section
created from the menu, the games view: selected landscape card + backdrop + lazy details + buttons zone + △ details overlay
whose closing ○ is not a home tap, the buttons above the hint row, "All games" → Games panel). **`shot()` forces a repaint (`invalidate` + two frames) before
capturing** — the offscreen window otherwise hands back the PREVIOUS painted frame (a popup looked half-transparent / missing on
the image while its computed style was fully opaque). It fails on any
renderer error (`error`/`unhandledrejection`/`logClientError`/`console.error`). It is **not** part of `npm test` (`e2e.spec.js`, not
`*.test.js`; ~40 s, starts an Electron binary; the child env drops `ELECTRON_RUN_AS_NODE`, so it runs from the agent sandbox too).
**It runs with `--ozone-platform=headless`**: no display server is needed or touched (without it Electron picks the session's
Wayland / X11 and dies on a machine that has none — "Failed to connect to Wayland display"); Chromium then renders in software and logs
a few harmless `eglInitialize … Could not open the default X display` / "Exiting GPU process" lines on stderr. With `CI` set, a missing
Electron binary **fails** instead of skipping. Options:
`E2E_WIDTH`/`E2E_HEIGHT` (e.g. 3840×2160, 2560×1080) and `E2E_SHOTS=<folder>` (PNG screenshots, for before/after an Electron upgrade).
Directly: `env -u ELECTRON_RUN_AS_NODE node_modules/electron/dist/electron test/e2e/harness.js --headless --no-sandbox --ozone-platform=headless`
→ an `E2E_RESULT <json>` line. **In e2e, any scenario that assumes a fresh Games panel starts with `gamesPanelMemory = null;`.**

### CI (GitHub Actions)

`.github/workflows/ci.yml`, on every push to `main` and every pull request, two jobs on `ubuntu-latest`: **`test`** (`npm ci` with
`ELECTRON_SKIP_BINARY_DOWNLOAD=1` → `npm run typecheck` → `npm test`) and **`e2e`** (`npm ci` with the binary, `~/.cache/electron`
cached by the lockfile → `npm run test:e2e`; on failure the `E2E_SHOTS` screenshots are uploaded as the `e2e-shots` artifact). No
xvfb — see the headless note above. The runner has `shellcheck` (Ubuntu's, older than the npx one of `npm run lint:shell`), so
`test/contracts/shell.test.js` is not skipped there. It runs where the workflow file is: the public repository (one run per
release; `tools/publish-public.sh` runs the same tests as its gate before pushing) and the development repository if Actions are on.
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
Debian 13, Fedora (`latest`) and Arch, in parallel, one log each (`ubuntu` = 24.04 is also known; `name=image` for any other).
About a minute per distro on the development machine. **Run it after changing `install.sh`, `pkg_for()` / `PACKAGE_MAP` or
`engines.node`.**

- **Host:** the working tree as a tar (as in [CI in a container](#ci-in-a-container), uncommitted changes included) + the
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
  and CEC hardware.
- **First run (2026-12-05):** every package name right on all three. Debian 13 (Node 20) and the Fedora image (no Node) took the
  per-user Node download. Finding: a minimal Fedora has no `which`, which the launcher's command lookups need — `install.sh`
  now requires it ([infrastructure.md](infrastructure.md#host-dependencies)).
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

## Measuring the live launcher's resource use

Measure before optimizing — the agent can read the user's running launcher from `/proc` (same user), no GUI needed:

- **Start** it as `bash bin/start.sh` (not `npm start`: npm would stay as an extra parent process and blur the memory numbers).
- **Per process:** walk the tree from the Electron main PID (`pgrep -P`), and sample `/proc/<pid>/stat` utime+stime over a window
  (CPU %) + the `Pss:` of `/proc/<pid>/smaps_rollup` (memory without double-counting shared pages). Label the processes by their
  `--type=` (gpu-process, renderer, utility `network`/`audio`, zygote). A launched game is a child of the main process — leave its
  subtree out. Per thread: `/proc/<pid>/task/*/stat` + `comm` (renderer main thread = `electron`, `Compositor`; main has a
  `WorkerThread` while the scan worker lives).
- **What is the renderer doing:** start with `bash bin/start.sh --remote-debugging-port=9222` (localhost only — restart normally
  afterwards), then over CDP (`http://127.0.0.1:9222/json/list` → the page's `webSocketDebuggerUrl`, Node's global
  `WebSocket`): `Profiler.start`/`stop` for a JS profile (mostly `(idle)`/`(program)` = native work, not JS), and `Runtime.evaluate`
  of `document.getAnimations()` for animations ticking on hidden elements.
- **Baseline (2026-12-03, this machine, idle home screen):** ~2 % of one core, ~330–380 MB PSS; while a game runs ~1 % and
  ~330–340 MB (main ~110, renderer ~95, GPU ~65, network ~24, audio ~21, zygotes ~26). **Where the in-game 1 % went (2026-12-06,
  measured in isolation):** ~0.7 % the UI sounds' never-suspended `AudioContext` — fixed, it is suspended after 4 s of silence
  ([overview.md](renderer/overview.md#navigation-feedback)) —, ~0.25 % the PS + Select evdev watcher (`lib/evdev-pads.js`: the 50 ms
  drain + the 2 s `/sys/class/input` rescan; a 10 s rescan would make it ~0.1 %, the drain interval stays — a slower drain risks the
  kernel's evdev buffer overflowing under constant stick events). A hidden window renders nothing, so the GPU process is idle.
- **Look for orphans** before and after a measurement: `--type=` Electron processes whose parent is `systemd --user` (no main process
  any more). On 2026-12-06 a killed instance had left its GPU, network and audio processes running for 1.5 h (~165 MB PSS).
- **Systemd's per-scope numbers include the game:** a launched program is a child of the launcher, inside its
  `app-launchers\x2dlauncher-<pid>.scope`, so the journal's "Consumed … CPU time, … memory peak" line (and the KDE System Monitor's
  per-application view) count the game as the launcher's.

## The end-user guide screenshots

`npm run user-guide-shots` (`tools/user-guide/`) renders the real UI offscreen with invented sample data into `docs/user-guide/img/`.
**After a visible UI change, run it again and commit the images.** A new scene = an image + a reference in the guide
(`test/contracts/user-guide.test.js`). Tests: `test/tools/`.

## Documentation upkeep

`test/contracts/docs-links.test.js` keeps the documentation honest: every internal link and `#anchor` in `docs/dev/` resolves, every
`lib/**` module is mentioned in `docs/dev/`, every `docs/dev/<page>.md#anchor` referenced from the code exists, and the repo contains
no reference to the retired planning-notes folder.
