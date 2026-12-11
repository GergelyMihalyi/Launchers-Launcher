# Install, start-up chain, self-update

Files: `install.sh`, `get-launchers-launcher.sh`, `bootstrap.js`, `bin/*.sh`, `systemd/*.service`, `share/`,
`lib/update/*`, `lib/host-deps/*`, `renderer/settings/system/settings-update.js`.

## Contents

- [The start-up chain](#the-start-up-chain)
- [`bin/` scripts and where they run from](#bin-scripts-and-where-they-run-from)
- [systemd user units](#systemd-user-units)
- [Installed copies: the drift check](#installed-copies-the-drift-check)
- [Privileges](#privileges)
- [`install.sh`](#installsh)
- [Self-update and rollback](#self-update-and-rollback)
- [Background launcher updates](#background-launcher-updates)
- [The desktop entry](#the-desktop-entry)
- [Electron major upgrade checklist](#electron-major-upgrade-checklist)

## The start-up chain

```
BT controller connects ─► launchers-launcher-bt-trigger.service (user unit, runs from the repo)
                          └─ guards ─► bin/tv-mode-enter.sh ─► socket ─► launchers-launcher-watcher.sh (/usr/local/bin)
                                                                         └─ bin/start.sh (exec) → electron . → bootstrap.js → main.js
.desktop icon / XDG autostart ─► bin/launchers-launcher-show.sh ─► (running? front it : socket "launch", fallback bin/start.sh)
```

- **`bootstrap.js` is the real Electron entry** (`package.json` `main`), not `main.js`. The single-instance lock lives
  here, **before** `require('./main.js')` (if there is no lock → `app.quit()` and `main.js` is never loaded, so no config
  operation runs; a second start only brings the existing window forward — `main.js`'s `second-instance` handler →
  `bringToFront()` of `lib/window/window-services.js`). It does
  `try { require('./main.js') } catch` because a syntax error **inside** `main.js` throws at `require()` (parse) time,
  which a try/catch *inside* `main.js` could never catch. It also installs global `uncaughtException` / `unhandledRejection`
  handlers for asynchronous start-up errors; **`unhandledRejection` is fatal only in the start-up window**
  (first renderer load + `STARTUP_FATAL_GRACE_MS`; `lib/startup/fatal-policy.js`), afterwards it is `log.error` + a counter in
  Diagnostics; `uncaughtException` is always fatal. **Scope: only the Node main process** — a broken
  `renderer/*.js` syntax error does not throw in main; that case is the renderer start check's (`lib/startup/renderer-start-check.js`:
  no `launchersRendered` within 30 s → rollback / one reload, [below](#self-update-and-rollback)).
- `__dirname`-relative code in `main.js` (handed to `lib/` as `repoRoot`: assets, `CHANGELOG.md`, the `git`/`npm` `cwd`, the `preload.js` path) works from any
  requirer: a module's `__dirname` is its own file's. `electron .` / `npm start` load only `package.json`'s `main`; no
  `bin/*.sh` references `main.js`.
- `postinstall: install-electron` (idempotent, cached in `~/.cache/electron/`): since Electron 35 the binary is **not**
  downloaded by `npm install` but lazily at first launch — which would fail offline right after a self-update on a kiosk. Do
  not remove it. Electron-major upgrades: see [the checklist below](#electron-major-upgrade-checklist).

## `bin/` scripts and where they run from

| Script | Runs from | Edit takes effect |
|---|---|---|
| `bin/launchers-launcher-watcher.sh` | **`/usr/local/bin/`** (a manual copy) | only after the user re-copies it **and** restarts the unit — **always tell the user** (until the copy, Diagnostics shows "Installed copies: DIFFERS", [below](#installed-copies-the-drift-check)) |
| `bin/launchers-launcher-bt-trigger.sh` | the repo (`%h/launchers-launcher/bin/…`) | only after `systemctl --user restart launchers-launcher-bt-trigger.service` (a long-running `while true` — bash reads the whole block at start, so an edit does not reach the running process; this cost a live bug on 2026-09-12) |
| `bin/tv-mode-enter.sh` | the repo | at the **next trigger** (a fresh process each time) |
| `bin/launchers-launcher-show.sh` | the repo | at the next use |
| `bin/launchers-launcher-steam-env.sh` | **`~/.local/share/launchers-launcher/steam-env.sh`** (the launcher copies it at every start — the Steam launch options name this fixed path) | at the next launcher start; never deleted, not even by `--uninstall` ([proton.md](proton.md#steam-games)) |

All `bin/*.sh` and `install.sh` are **`shellcheck -S warning -x` clean** (`test/contracts/shell.test.js`: `bash -n`
always, shellcheck with `t.skip()` when not installed; `npm run lint:shell` runs it via the npx cache — deliberately not a
devDependency, it would pull in 124 packages).

- **The watcher** (`launchers-launcher-watcher.sh`): the socket watcher and launcher lifecycle. **Crash-restart lives in the
  script itself**, not in a systemd unit: `start_launcher()` runs `bin/start.sh` (which `exec`s Electron, so `$!` and the exit code
  are Electron's own; a checkout without it — e.g. after a self-update rollback to an older commit — falls back to `npm start`)
  and records the exit code (`LAUNCHER_RC`); in the
  `while true` loop `LAUNCHER_RC != 0` (a crash) → an immediate restart without waiting for a socket message, with a burst
  limit `CRASH_MAX` (5) / `CRASH_WINDOW` (60 s) (env-overridable), beyond which it `break`s back to waiting on the socket;
  a clean exit (0, e.g. PS+○ / TV-mode exit → `app.quit()`) goes straight back to the top. **Every listen starts with `rm -f` of the
  socket** (ncat leaves the file behind after a message, and a second `ncat -l -U` on it fails at once with "address already in
  use" — before 2026-12-08 that cost a junk "Unknown message" round per launch), and a failing `ncat` (missing, runtime dir not
  writable) waits 5 s per try with one log line per streak instead of spinning. A separate
  `systemd/launchers-launcher.service` was **deliberately not made** (dual life-cycle responsibility). **Relaunch (2026-12-08):** the
  watcher exports `LAUNCHERS_LAUNCHER_SUPERVISED=1`; under it every relaunch (self-update, rollback, config restore / import, the
  safe-mode relaunch — `lib/startup/app-exit.js` `relaunchApp`) is only `app.exit(75)` (`RELAUNCH_RC`), and the watcher starts the next
  run at once, counted in the same burst limit. Before, `app.relaunch(); app.exit(0)` made the new run an orphan: the watcher had
  removed its lock on the clean exit, so a later crash was never restarted, and the BT trigger, seeing no lock, ran
  `tv-mode-enter.sh` (closing the programs of its list) on every controller reconnect while the launcher was up. Without the watcher
  (`npm start`, a direct start) — and under an older installed watcher that does not export the flag — it stays `app.relaunch()` +
  `exit(0)`. The BT trigger also checks the launcher's own Electron process (`pgrep -f <repo>/node_modules/electron`, as
  `launchers-launcher-show.sh` does), for a launcher started without the watcher. Before each start it refreshes `XAUTHORITY` and
  allows X access for **the user's own UID only** (`xhost +SI:localuser:<user>`; until 2026-12-08 `+local:`, which let every local
  user in). **The run lock** (the watcher writes the launcher's
  PID while it runs, the BT trigger and the show script read it) is `$XDG_RUNTIME_DIR/launchers-launcher.lock` — a tmpfs, empty
  after a reboot. Until 2026-12-08 it was `~/.local/share/launchers-launcher.lock`, which survived a power cut: the next boot gave
  the stale PID (always in the session's first ~3100–3200 PIDs) to another process of the user's, `kill -0` said "running", and the
  watcher and the BT trigger skipped every start (the watcher removes the old file at its start). A live PID alone does not count
  either: `launcher_pid_alive` (the same body in the three scripts, `test/contracts/launcher-lock.test.js`) also wants the
  PID's `/proc/<pid>/cmdline` to be a step of the start chain (the watcher's subshell → `bin/start.sh` → Electron, or `npm start`).
  The watcher writes its own log, `~/.local/share/launchers-launcher-watcher.log` (Electron's stdout / stderr lands there
  too).
- **The scripts' own logs are capped** (2026-12-08; until then the watcher log grew without a limit): the watcher, the BT trigger
  `tv-mode-enter.sh` (which writes into the BT trigger's log — its own lines and a `cmd` line's output) and the menu icon's
  `launchers-launcher-show.sh` (which writes into the watcher's log — its lines and a direct start's output) all move their file to
  `.1` (one backup) when it is over `LOG_MAX` (1 MiB), **before** appending (`rotate_log()`; the BT trigger has the same check inline
  in its `log()`). The watcher appends the launcher's output right after a `log` line, so each launcher run starts in a file below
  the cap; a run's own output is not cut mid-run (Electron keeps its open descriptor — if a rotation happens during the run, the
  rest of that run lands in `.1`). `test/contracts/script-log-cap.test.js` checks the four scripts (the watcher's `rotate_log`
  extracted and run, `tv-mode-enter.sh` run for real on an oversized log). The log export and the bug report take each `.1` too.
- **The BT trigger** and `tv-mode-enter.sh`: see [output-tv.md](output-tv.md#the-tv-mode-lifecycle). They read the sidecars
  ([infrastructure.md](infrastructure.md#sidecar-files-for-shell-scripts)).
- **`launchers-launcher-show.sh`**: the `.desktop` icon's `Exec=`. Running → a second `bin/start.sh` → the `second-instance` handler
  brings the window forward (`show()` + the foreground guard's `raise()` — behind a game the window is mapped, `show()` alone does
  not raise it; [launching.md](launching.md#foreground-guard-and-do-not-disturb)); not running → `printf 'launch' | ncat --send-only -U <watcher-socket>` (the `tv-mode-enter.sh`
  pattern), fallback a direct `bin/start.sh`. Both scripts put the installed user-local Node first on `PATH`.
- **The install folder is the user's choice** (default `~/launchers-launcher`). Nothing in the app depends on it (`__dirname`-relative);
  the shell side gets it like this: `launchers-launcher-show.sh` derives it from its own path, the watcher reads
  `LAUNCHERS_LAUNCHER_DIR` (the watcher unit's `Environment=`; default `~/launchers-launcher` — an older unit without the line keeps
  working), the BT-trigger unit has it in `ExecStart`. The `systemd/*.service` templates carry the default `%h/launchers-launcher`,
  which `install.sh` `install_unit()` rewrites (`sed`) to the real folder when copying. Moving the folder = run `install.sh` again
  from the new place (units, `.desktop`, autostart entry are rewritten; the `xdg-autostart` entry is rewritten on the next start too — the resync compares its `Exec=` line with this checkout, `isAutostartEntryCurrent`; until 2026-12-09 it only
  checked that the file existed, so the old path stayed).

## systemd user units

`systemd/*.service` are **versioned templates** — the unit that actually runs is the copy under `~/.config/systemd/user/`,
which the user enables (`systemctl --user enable --now`); see `systemd/README.md`.

- **`launchers-launcher-watcher.service`** supervises the watcher script (`Restart=always`, `RestartSec=3`). The template
  follows the **version that is proven on the machine**: `After=graphical-session.target`,
  `ExecStart=/usr/local/bin/launchers-launcher-watcher.sh`, `WantedBy=default.target`, **no `PartOf=`**. (An abstract example in
  an early plan, with `PartOf=` and a repo-absolute `ExecStart`, was deliberately not followed.) Its default
  `KillMode=control-group` stops everything in the unit's cgroup — the launcher, but not the games: a launched native program runs
  in its own scope ([launching.md](launching.md#the-launch-scope)), a flatpak in flatpak's.
- **`launchers-launcher-bt-trigger.service`**: the root-free BT trigger (`Restart=always`, `After=bluetooth.target`,
  `ExecStart=%h/launchers-launcher/bin/launchers-launcher-bt-trigger.sh` — from the repo, not `/usr/local/bin`). Enable with
  `cp systemd/launchers-launcher-bt-trigger.service ~/.config/systemd/user/ && systemctl --user daemon-reload && systemctl
  --user enable --now launchers-launcher-bt-trigger.service`; a cold start (before login) needs `loginctl enable-linger $USER`
  (not on a kiosk with autologin).

## Installed copies: the drift check

`install.sh` copies four files **out of** the repo, and a `git pull` / self-update does not touch them — so they drifted silently
(2026-12: the `/usr/local/bin` watcher still logged its old, untranslated start line weeks after the repo's was translated).
Settings → System → Diagnostics → Version shows them in one row (`get-app-info` `installedCopies`; the bug report's
`diagnostics.json` carries it too). **Report-only: nothing is copied automatically** (the watcher's copy needs sudo).

- **The table** (`lib/update/installed-copies-drift.js` `INSTALLED_COPIES`, pure; a mirror of `install.sh` —
  `test/contracts/installed-copies-mirror.test.js` checks the destinations, the `install_unit` list and both `sed` lines):
  `bin/launchers-launcher-watcher.sh` → `/usr/local/bin/` (a verbatim `cp`), `systemd/launchers-launcher-watcher.service` and
  `systemd/launchers-launcher-bt-trigger.service` → `~/.config/systemd/user/` (`install_unit()`: `sed` of `%h/launchers-launcher`),
  `share/launchers-launcher.desktop` → `~/.local/share/applications/` (`setup_desktop_entry()`: `sed` of `@REPO@`). A new file
  `install.sh` copies out = one row there.
- **How it compares** (the rendering is reproducible, so the templated ones are compared, not skipped):
  - the watcher script **byte for byte** — it is a plain `cp`, and it is the one that RUNS from its copy;
  - a unit / the desktop entry **rendered** with every spelling of the repo folder an install may have written — the folder the app
    runs from, its real path (`install.sh`'s `REPO_DIR` is `readlink -f`-resolved), and `~/launchers-launcher` when that resolves to the
    repo (this machine: a symlink) — and **without comment and blank lines** (systemd / the desktop-entry reader ignore them; a
    template comment edited later is no drift, a changed or missing directive is). An **unrendered** unit (hand-copied, still
    `%h/launchers-launcher` — systemd expands `%h` itself) counts as up to date when `~/launchers-launcher` is the repo.
- **States:** a copy is `same` / `differs` / `missing` / `unknown` (not readable); the row: any differs → **DIFFERS: <names>** (a
  warning badge) + one row per fix command; one unreadable → UNKNOWN; **none installed** (the repo runs without `install.sh`) →
  NOT INSTALLED, **neutral**; otherwise UP TO DATE — a missing one next to installed ones is neutral too (an install without the
  auto-start chain has only the menu icon). The fix commands (`fixCommand()`): the watcher `sudo cp <repo>/bin/launchers-launcher-watcher.sh
  /usr/local/bin/`, the rendered ones `<repo>/install.sh` (it re-renders the menu icon always, the units with the auto-start step).
- **I/O** (`lib/update/installed-copies-check.js` `checkInstalledCopies({ repoDir })`): async `fs/promises` reads of the sources and
  the copies, a missing file = `missing`, any other read error = `unknown`; the whole check under
  `INSTALLED_COPIES_CHECK_TIMEOUT_MS` (5 s, a home on a stalled network mount); never throws. `registerDiagnosticsIpc` takes
  `repoRoot` (`main.js`: `__dirname`) for it. No cache: four small local files per Diagnostics refresh.
- **Limits:** it compares **files**, not the running process — right after the copy the row says UP TO DATE, but the watcher's bash
  runs the old code until its unit restarts (next login / reboot; `systemctl --user restart launchers-launcher-watcher.service` does
  it now, **but it also stops the launcher**, which runs inside that unit's cgroup — so do it from a terminal, not with the launcher
  in front; a running game keeps running, it is in its own scope); a changed unit needs `systemctl --user daemon-reload` (`install.sh` does it) and applies at the unit's next start. Run
  from another checkout (a dev worktree) every copy shows DIFFERS — they belong to the installed folder, which is correct.
- Tests: `test/update/installed-copies-drift.test.js` (the comparison), `test/update/installed-copies-check.test.js` (a temp repo +
  a temp home, the `~/launchers-launcher` symlink case, a folder in a copy's place), the mirror test above,
  `test/settings/system/settings-diagnostics-sections.test.js` (`installedCopiesRows`), the Diagnostics e2e scenario.

## Privileges

The launcher and all its functions run **without root**; the only root-needing element used to be the old
udev → root trigger chain (a rule in `/etc`, scripts in `/usr/local/bin`, a `sudo -u <user>` drop) — removed in September 2026
(history in [history.md](history.md)). What remains: `usermod -aG video` for CEC (one-off, only with a CEC device, `install.sh`
asks separately, default **no**), `loginctl enable-linger` only for cold starts. `install.sh --dry-run` prints every command that
would change system state. `sudo` is used only by `install.sh` for package installation, with one confirmation.

## `install.sh`

Prerequisite check → **install the missing distro packages with ONE confirmation** (default yes; `apt-get update && apt-get
install -y` / `dnf install -y` / `pacman -S --needed --noconfirm`, with sudo; the `pkg_for()` table is mirrored by
`lib/host-deps/host-packages.js` `PACKAGE_MAP` — `test/contracts/host-packages-mirror.test.js`) → if Node is missing or below
`engines.node` (**Debian 13's `nodejs` is 20.x**), download the official Node into `~/.local/share/launchers-launcher/node` (no sudo:
`nodejs.org/dist/latest-v<major>.x/` → `SHASUMS256.txt` → the `linux-x64`/`arm64` `.tar.xz` → `sha256sum -c` → extract into
`node.new`, swap on success; verified on a scratch HOME with v22.23.3; the major is `engines.node`'s — 24 since 2026-12-06; `curl` +
`xz` then join the package list. **An install from before the bump keeps its Node 22**: the self-update does not check Node, its
`npm install` only warns on the `engines` mismatch, the app runs on Electron's Node — only `bin/start-plan.js` (+
`lib/startup/ozone-platform.js`) runs on the PATH `node`, so that chain stays free of Node 24-only APIs) → `npm install` →
`flatpak remote-add --user --if-not-exists flathub` → for a CEC device the `video` group question → the `.desktop` icon
(`setup_desktop_entry()`: `sed` of the `@REPO@` token in `share/launchers-launcher.desktop` into `~/.local/share/applications/`)
→ optionally (with confirmation) the watcher into `/usr/local/bin` + the two user units + `systemctl --user enable --now`.
**The watcher runs from `/usr/local/bin`: the auto-start step re-copies it.** A unit whose installed file changed (the folder moved,
a new template) gets a `systemctl --user try-restart` after the enable (2026-12-09): `enable --now` does nothing for a RUNNING unit,
which kept the old path (the menu icon and the controller started nothing until the next login). The watcher's restart closes a
running launcher; the BT trigger's does not sweep again in the same session ([output-tv.md](output-tv.md)).

- Required: `git`, `which` (the launcher's command lookup — [infrastructure.md](infrastructure.md#host-dependencies)),
  `kscreen-doctor` (not on GNOME), `pactl`, `bluetoothctl`, `gdbus` (+ `npm` if Node is the distro's); optional: `ncat`,
  `flatpak`, `zstd`, `cec-ctl` (only with `/dev/cec*`). **Every package name is verified by a real install** on Debian 13,
  Fedora 45 and Arch ([install smoke test](testing.md#install-smoke-test-in-containers), 2026-12-05, `cec-ctl` → `v4l-utils`
  included). Not obvious: Debian `kscreen-doctor` → `libkscreen-bin` (`kscreen` is the KCM module), Fedora `pactl` →
  `pulseaudio-utils` (`pipewire-utils` has no `pactl`). `check_node_version`
  enforces `package.json` `engines.node` (`sort -V`) as a hard requirement (Electron's install script fails on older).
- Flags: `--yes` / `-y` (yes to every question, including auto-start), `--no-packages` (print the missing, the old behaviour),
  `--no-autostart` (skip the auto-start chain without asking, also with `--yes` — for a machine without a user systemd, such as the
  [install smoke test](testing.md#install-smoke-test-in-containers)), `--dry-run`, `--uninstall`. An unknown distro only prints. `LAUNCHERS_LAUNCHER_OS_RELEASE` for tests. `check_repo_dir` accepts any folder
  the user can write whose path has no whitespace / `% | & \ " ' $` / backtick (it goes into `sed` replacements, an unquoted
  `ExecStart=` and a systemd `%`-specifier context).
- **`get-launchers-launcher.sh`** is the one-line bootstrap (`curl -fsSL …/get-launchers-launcher.sh | bash`, `| bash -s -- --yes`):
  installs git if missing (one question), asks for the install folder (default `~/launchers-launcher`; `LAUNCHERS_LAUNCHER_DIR`
  skips the question, `--yes` / no tty takes the default; `~`/relative paths are expanded, the same character rule as `install.sh`),
  clones there (or `pull --ff-only`), then
  `exec install.sh "$@" </dev/tty` (the `curl | bash` stdin is the script itself). **⚠️ The GitHub repo is private
  (2026-09-25) — an anonymous HTTPS clone / raw URL does not work; until then
  `LAUNCHERS_LAUNCHER_REPO=git@github.com:<owner>/Launchers-Launcher.git ./get-launchers-launcher.sh`.**
- The launcher itself can install missing commands (Diagnostics / wizard; [infrastructure.md](infrastructure.md#host-dependencies)).
- Tests: `test/contracts/install-sh.test.js` (arg handling + `--dry-run` scenarios with a trimmed `PATH`, a fake os-release and a
  **temporary HOME** — including a `launchers-launcher` → repo symlink; `REPO_DIR` is the resolved path), `shell.test.js`
  (+ `get-launchers-launcher.sh`), and the real install on clean distro images:
  [`tools/install-smoke.sh`](testing.md#install-smoke-test-in-containers) (by hand, not in CI).

## Self-update and rollback

Settings → System → Update (`check-update` / `apply-update`). It **modifies the repo itself** (`git pull --ff-only` in
`main.js`'s `cwd: __dirname`, optionally `npm install`) and `app.relaunch()`: a "lives in the repo but changes the machine"
operation in reverse. **Still to verify on the machine:** that `git fetch/pull` works from the launcher process's environment
(SSH — `SSH_AUTH_SOCK` — not only from an interactive terminal) and that `relaunch` cooperates with the watcher.

**Every git call is non-interactive** (`lib/update/git-run.js`, 2026-12-08): `GIT_TERMINAL_PROMPT=0`, `SSH_ASKPASS_REQUIRE=never`,
no `GIT_ASKPASS` / `SSH_ASKPASS`, `GIT_SSH_COMMAND='ssh -o BatchMode=yes'` — only when the user has no ssh command of their own: `GIT_SSH_COMMAND` / `GIT_SSH`
in the env or the repo's `core.sshCommand` (a set env var overrides that config: a deploy key configured the git way was ignored
until 2026-12-09, the Update view said *offline*). The launcher's
env carries the session's `SSH_ASKPASS=/usr/bin/ksshaskpass`: with the key not in the agent, `git fetch` opened a passphrase dialog
that the foreground guard pushed behind the kiosk window, and the fetch hung for `GIT_FETCH_TIMEOUT_MS` before the view said
"offline". Now it fails at once with git's own error in the log (`check-update: git fetch error: …`); the fix is to load the key
into the agent (or use an HTTPS remote).

- **Status** (`lib/update/self-update.js` `deriveUpdateStatus(raw)` from `fetchOk` / `git status --porcelain` /
  `rev-list --count HEAD..@{u}` + `@{u}..HEAD` / `diff --name-only`): `offline` (fetch failed) / `no-upstream` (the current branch
  has no tracking branch — checked first via `@{u}`, otherwise the `rev-list` failed as a "check-update error") / `dirty` (a dirty
  working tree — update **disabled**) / `up-to-date` / `diverged` (new upstream commits AND local ones: `pull --ff-only` could never
  apply them — no update offered, the view says to rebase on the machine) / `available` (+ `ahead`, `needsNpmInstall`, `dirtyFiles`,
  `branch`).
  `parsePorcelainCount`, `touchesPackageManifest` are pure helpers; `checkForUpdate(repoRoot, log)` and `applyUpdate(repoRoot,
  { log, onProgress })` hold the handler bodies (lazy-requiring config/exec). `check-update` runs only when the Update sub-view
  is entered — no start-up network call.
- **`apply-update`:** first `git status --porcelain` **again** — a file changed since the check (the machine runs from a
  development checkout) stops it as `dirty` (`{ ok: false, status }` → `update-failed { message, status }`, the view shows the
  `dirty` state; 2026-12-08: until then only the check looked, and a later reset could take the change with it). Then
  `git pull --ff-only --quiet` (**only fast-forward** — a merge conflict would leave a half-done repo), then,
  if the pull touched `package.json`/`package-lock.json` (diff of HEAD before ↔ after), an `apply-update-progress`
  `{ phase: 'npm-install' }` push (the UI switches text) and an automatic **`npm install --no-save --no-audit --no-fund`**
  (not `npm ci`: only 3 dependencies, and `ci` would wipe and reinstall the ~280 MB `node_modules` for any manifest touch;
  `--no-save` so a different npm version never rewrites the lock, which would dirty the repo and silently make every later update
  stop at `dirty`). `NPM_INSTALL_TIMEOUT_MS` 5 min (an Electron version change may re-download the binary). Replacing
  `node_modules` under a **running** Electron is safe on Linux (an open/mapped inode stays alive; only the next start sees the new
  tree). On `npm install` failure: `git reset --keep <pre-pull HEAD>` (`GIT_RESET_TIMEOUT_MS`) + `update-failed`, **no relaunch** (the running instance is
  in memory). **Honest limit:** `node_modules/` is git-ignored, so the reset cannot repair it; an `npm install` interrupted midway
  (network) may leave it uncertain until a future start — rare and no worse than the old fully manual instruction.
- **Rollback marker:** after a successful pull (+ npm install) `pendingUpdateRollback = { fromSha, appliedAt }` is written with the
  pre-pull HEAD SHA, then the relaunch (`relaunchApp`, [above](#bin-scripts-and-where-they-run-from)); **a marker that cannot be written
  undoes the pull** (`git reset --keep` + the old packages, `{ ok: false }` → `update-failed`: no update without its rollback net; any
  other rejection of `apply-update` sends `update-failed` too, so the Update view never stays on "UPDATING…"). It is **cleared** (a)
  at the **healthy point** — the new renderer's `launchersRendered` startup mark + 20 s (`lib/startup/renderer-start-check.js`; 2026-12-08
  it moved from the window reveal to the render, 2026-12-09 to the healthy point: at the render, a fatal startup error a moment later
  found no marker), with a guarded read+write (no needless disk write on a normal start), (b) in
  `performPendingRollback()` — only after a **successful** `git reset --keep` (a failed reset keeps the marker and the caller does *not*
  relaunch into a still-broken state, leaving it to the watcher's crash-restart). `isValidRollbackTarget(pending)` checks the marker is a
  hex SHA. If the next start's new code does not come up, the rollback runs from two places: **the main process** — `bootstrap.js` (a
  parse error in `require('./main.js')`, an `uncaughtException`, a startup `unhandledRejection`) calls `performPendingRollback(repoRoot,
  log)`: `git reset --keep` and `relaunchApp(app)` (**the same relaunch as a successful `apply-update`**) — **`--keep`, not `--hard`**
  (2026-12-08): an uncommitted change in a file the update did not touch stays, one in a file it touched stops the reset (logged,
  the marker stays) instead of being thrown away — **if the update had changed
  `package.json` / the lock (`git diff --name-only <fromSha> HEAD`, read before the reset), an `npm install` (the same
  `NPM_INSTALL_ARGS`) puts the old packages back first** (2026-12-08: until then the old code was relaunched on the update's
  `node_modules` — after an Electron-major update, on the new binary; an npm failure is only logged); no valid
  marker → `app.exit(1)` **without** relaunch, left to the watcher's crash restart, as for any unhandled `uncaughtException` today —
  and **the renderer**: a broken `renderer/*.js` stops the whole ES-module graph (no UI, no fatal overlay) while main runs on, so the
  renderer start check rolls back when `launchersRendered` does not come within `RENDERER_START_TIMEOUT_MS` (30 s after the reveal /
  the last page load) and relaunches through `main.js` `relaunch()` (exit 0); without a marker it reloads the page once, then gives up;
  a renderer that keeps crashing (the crash guard's 3 crashes) is rolled back the same way before safe mode
  ([infrastructure.md](infrastructure.md#stability-safe-mode-fatal-errors-gpu-fallback)). `GIT_RESET_TIMEOUT_MS` 15 s.
- **"What's new":** after the pull `pendingChangelog = <HEAD sha>` (a rollback clears it with its marker: the old code must not
  announce the update it undid); the next start shows a one-off panel with the first
  **non-empty** section of `CHANGELOG.md` (`lib/update/changelog.js` `parseLatestSection(md)` → `{ heading, lines }`): a release
  commit starts with a fresh, empty `## [Unreleased]`, and the panel must show the release under it.
- **Dependency report** (Update view's "Dependencies" section): [infrastructure.md](infrastructure.md#diagnostics-log-startup-timeline-format-drift);
  report-only — packages update with the repo's commits.
- Tests: `test/update/self-update.test.js` uses real temp git repos (an `origin` + `work` clone pair with a real `@{u}`), temp
  `XDG_CONFIG_HOME`, `isValidRollbackTarget`, `performPendingRollback`.

## Background launcher updates

Goal (user request, 2026-12-03): no update dialog should pop up when a game is launched, so the launcher updates the **added**
launchers/emulators itself, in the background. `lib/update/app-updates.js` `createAppUpdater` (built in `lib/ipc/update-ipc.js`,
started by `main.js` after the startup warm-up, aborted by `onLaunchSequenceStart`):

- **When:** first check `APP_UPDATE_START_DELAY_MS` (2 min) after the warm-up, then every `APP_UPDATE_TICK_MS` (30 min). A tick only
  runs if `appAutoUpdate` is on (default **on**), the last completed run is older than `APP_UPDATE_INTERVAL_MS` (12 h, `appUpdates.lastRunAt`),
  and no launch sequence / host package install is active. A session start **aborts** the run (SIGTERM to `flatpak`, `AbortSignal` into
  `lib/net.js`); an aborted run does not set `lastRunAt`, so the next tick retries. Not in safe mode (the warm-up branch).
- **Flatpak:** only the app ids of the added `flatpak run <id>` launchers, **per installation** (`flatpak list --app
  --columns=application,installation,version` → `--user` / `--system` / `--installation=<name>`; `flatpak update` defaults to the system
  installation, so mixed user/system installs need separate calls), `flatpak update -y --noninteractive <ids>`
  (`FLATPAK_UPDATE_TIMEOUT_MS`, 30 min — a runtime update can be hundreds of MB). No password: the polkit `org.freedesktop.Flatpak.app-update` /
  `runtime-update` actions are `allow_active=yes` (checked on Fedora 45). A version before/after the run → `updated` / `up-to-date`.
- **Native updaters** (`NATIVE_UPDATERS`, launcher id → factory; only for a launcher whose `cmd` is not `flatpak`). Today: **RPCS3 AppImage**
  (`lib/update/rpcs3-update.js`): the command resolved on `PATH` + `realpath`; only an AppImage (ELF + `AI\x02` at offset 8) that the user can
  write, and only while RPCS3 is not running. It queries RPCS3's own update API (`https://update.rpcs3.net/?api=v3&c=<commit>&os_type=linux&os_arch=x64`;
  the commit comes from the first line of `~/.cache/rpcs3/RPCS3.log`, an unknown commit still gets `latest_build`), compares the **sha256 of
  the local file** with `latest_build.linux.checksum` (the log is stale after our own update, the hash is not), downloads next to the
  AppImage, checks size + sha256 + header, keeps the old one as a hard-linked `<file>.launchers-launcher.bak`, and swaps with one rename.
  The download URL must start with `https://github.com/RPCS3/`. It also sets `[Meta] checkUpdateStart=false` in
  `~/.config/rpcs3/GuiConfigs/CurrentSettings.ini` (RPCS3 source: `gui_settings.h` `m_check_upd_start`; values `true`/`false`/`auto`/`background`),
  so RPCS3 itself never asks at startup.
- **Steam is deliberately left out** (user decision). Lutris (rpm) and other distro packages are the package manager's job.
- UI: Settings → Launchers → *Launcher updates* (`renderer/settings/launchers/settings-app-updates.js`): the on/off row, "Update now" (`run-app-updates`,
  ignores the interval but not a running game), the last run per launcher. `app-updates-changed` pushes the state; after an automatic run
  that updated something the renderer toasts the names.
- **Top-bar chip** ([infrastructure.md](infrastructure.md#download-activity)): each app of a `flatpak update` run gets an `update` job
  for the run (no %: `--noninteractive`), so its icon shows for any run longer than 0.7 s — also when nothing turned out to be new. A
  native updater reports its download through `onProgress(pct)` (RPCS3: the AppImage's bytes / `latest_build.linux.size`); its job
  begins on the first report, so a check without a download shows nothing.
- A new native updater = a module with `run({ launcher, signal, isRunning, onProgress })` → `{ status, from?, to?, reason? }` + one
  `NATIVE_UPDATERS` row (`onProgress` is optional to call).
- Tests: `test/update/app-updates.test.js`, `test/update/rpcs3-update.test.js`.

## The desktop entry

`share/launchers-launcher.desktop` (the `@REPO@` token) is installed by `install.sh` `setup_desktop_entry()`; `Exec=` is
`bin/launchers-launcher-show.sh` (no `main.js`/renderer involvement); the `startWithSystem` autostart entry uses the same script.
Tests: `test/contracts/desktop-entry.test.js` + `shell.test.js`.

## Electron major upgrade checklist

Electron ships a major about every 8 weeks and only the **latest three** get security fixes, so a major is supported for roughly
half a year. When Settings → System → Update's "Dependencies" section shows `electron` two or more majors behind, it is time.
Step one or two majors at a time, never ten: the single native failure of the 28 → 44 jump (the missing `ozone-platform=wayland` →
SIGSEGV) only showed up on the machine and was hard to pin down.

1. **Preparation (agent/sandbox):** a branch `electron-<N>` **in a separate `git worktree`** (the live install runs from the
   checkout: an `npm install` there would hand the new binary to the watcher's next start); bump `package.json` `electron` and
   `npm install` (the `postinstall` downloads the binary); read the intermediate majors' breaking changes (`webPreferences` defaults, `sandbox`, `contextBridge`,
   `webContents` events such as `render-process-gone`/`will-navigate`, `app.getGPUFeatureStatus`, `BrowserWindow`
   fullscreen/`showInactive`); `npm run typecheck` (Electron's own `electron.d.ts` shows removed APIs as errors); `npm test` +
   `npm run test:e2e` at several resolutions (`E2E_WIDTH=3840 E2E_HEIGHT=2160`, `E2E_WIDTH=2560 E2E_HEIGHT=1080`); compare
   screenshots between the old and new version (`E2E_SHOTS=<folder>` on both branches, then a pixel diff — 28 ↔ 44 differed
   by ≤ 0.03 % (font anti-aliasing) and the search view 0.4–0.8 % (sub-pixel shift), 44 ↔ 45 only in the clock and a toast's fade
   phase; look at anything bigger by eye); run the harness once by hand (`env -u ELECTRON_RUN_AS_NODE
   node_modules/electron/dist/electron test/e2e/harness.js --headless --no-sandbox`) and read its stderr for `(electron) …
   deprecated` warnings and new Chromium errors; review the Chromium switches (`main.js` `app.commandLine.appendSwitch`) — a removed flag does not fail, it is silently ineffective.
2. **Machine test (the user, from a normal terminal — not from the Update sub-view):** a native crash (SIGSEGV) is not caught
   by `bootstrap.js`'s rollback, and `git reset` would leave the new binary in `node_modules`. So stop the watcher first:
   `systemctl --user stop launchers-launcher-watcher.service`, then `cd ~/launchers-launcher && git fetch && git checkout electron-<N> &&
   npm install && npm start`; the way back is `git checkout main && npm install` (the old zip is in `~/.cache/electron`), then
   start the watcher again. The manual list (all passed on 28 → 44): clean start with no black/flickering window and Diagnostics
   → Version showing GPU on and the right graphical platform; the colours match the old version — if they look off, measure before changing anything:
   a KWin screenshot of a visible fullscreen window under both versions (44 ↔ 45 were pixel-identical; turning Chromium's
   Wayland colour management off is what made it darker — see [platforms.md](platforms.md#wayland-vs-x11-ozone)); the home screen without a flash; the controller basics (◀▶,
   held-repeat, ✕ launch, △ Games, Select Settings, Start power menu); sound + rumble and no "unknown error" overlay; a Steam
   game (the launcher hides, no desktop flash on exit, it returns fullscreen); Heroic + RetroArch + a flatpak emulator launch and
   return; switching to a running launcher (● RUNNING) and returning when the PID disappears; PS + Select held closes a running
   game (evdev, the launcher hidden); the PS combos (evdev); the foreground guard retaking focus; the screensaver after the set time
   and not starting on focus loss; the Games panel (cover grid, lazy covers, search with the docked keyboard); Settings (BT list,
   audio output, startup output + "Keep this display?" countdown); TV mode (start on the TV: monitor + audio + CEC; ○ held exits →
   desktop monitor/audio back); a second start (the `.desktop` icon) raises the existing window; the watcher's crash-restart
   (`kill -SEGV <electron pid>` restarts); the update query works; on GNOME too if available (X11 and Wayland, monitor switch).
3. **Wrap-up:** merge to `main` with `chore: electron <old> -> <N>`; adjust any "verified on Electron <N>" statement in
   these pages if behaviour changed; add any newly found gotcha to this list.
