# Shared infrastructure (`lib/` root)

Cross-cutting modules that every other domain builds on. Domain-specific code lives in its own
folder (see [architecture.md](architecture.md) for the folder map). Rule of thumb for every module
below: **`lib/` never requires `electron`** (`test/contracts/require-smoke.test.js` requires every
`lib/**/*.js` in a sandbox), so it can be unit-tested with plain Node.

## Contents

- [Process execution and logging](#process-execution-and-logging)
- [Timeouts](#timeouts)
- [Config store](#config-store)
- [Preferences](#preferences)
- [Paths, files and downloads](#paths-files-and-downloads)
- [Download activity](#download-activity)
- [Flatpak helpers](#flatpak-helpers)
- [Environment detection](#environment-detection)
- [Reading /proc](#reading-proc)
- [Validation of renderer input](#validation-of-renderer-input)
- [Sidecar files for shell scripts](#sidecar-files-for-shell-scripts)
- [Scan child processes](#scan-child-processes)
- [Stability: safe mode, fatal errors, GPU fallback](#stability-safe-mode-fatal-errors-gpu-fallback)
- [Diagnostics: log, startup timeline, format drift](#diagnostics-log-startup-timeline-format-drift)
- [Bug-report package](#bug-report-package)
- [Host dependencies](#host-dependencies)

## Process execution and logging

`lib/exec.js`:

- `execFileAsync` — always `execFile`/`spawn`, never string-interpolated `exec`, whenever any
  argument is not fully controlled. **Every external call needs a timeout** (`EXEC_TIMEOUT_MS`,
  8 s) — a hung helper otherwise leaves an `ipcMain.handle` pending forever and the UI stuck on
  "loading".
- `withTimeout(promise, ms, label)` clears the losing timer when the race settles.
- `logError(log, context, err)` and `toLogger(log)` (accepts a function, a logger or nothing and always returns something
  callable) keep best-effort `catch` blocks uniform.
- `sessionEnv({ full, platform })` builds the Wayland/D-Bus/KDE session environment for helper
  processes and game spawns. It **only fills in what is missing** from `process.env` — it never
  overrides a real value (a blind `wayland`/`KDE` default used to break GNOME/X11). On X11 it does
  not inject `WAYLAND_DISPLAY` (that would lure SDL3 onto Wayland). `full: true` adds what a game
  spawn needs (used by `launch-controller`).
- The spawned app's stdout/stderr is **not piped** (`stdio: 'ignore'`); `LAUNCHER_DEBUG_CHILD=1`
  turns on piping + logging.
- **Spawn accounting:** `execFileAsync` is `promisify(execFile)` wrapped by a counter — it returns the very promise Node made
  (same `{ stdout, stderr }`, same rejection fields `code` / `killed` / `signal` / `stdout` / `stderr`, the same `.child`; the parity
  is tested against the raw `promisify(execFile)`), and adds one Map increment per call. The key is the command's basename, for the
  multi-tool commands (`SUBCOMMAND_TOOLS`: `flatpak`, `pactl`, `bluetoothctl`, `git` …) plus their first argument when it is a bare
  subcommand word (`flatpak ps` ≠ `flatpak info` — they cost differently); at most 200 keys, the rest under `(other)`.
  `getExecStats()` → `{ total, since, elapsedMs, commands: [{ cmd, count }] }` (since the process started, most frequent first).
  Shown in Diagnostics → Version ("External commands: N/min · the top three"), carried in `get-app-info` (`execStats`) and so in
  the bug-report package's `diagnostics.json`, and the hourly `[resources]` log line has the interval's counts. **Not counted:**
  the `spawn` calls (a game launch, `wl-copy`, the Bluetooth pairing session, `runFlatpak`'s installs) and `rom-file-check`'s own
  `execFile` — only `execFileAsync`, the path of the background pollers.

**Writing the clipboard: `lib/clipboard-text.js`, not Electron's `clipboard.writeText`.** On Wayland a client may only set the
selection with the serial of a recent keyboard / pointer event of its own; the kiosk window is driven by a gamepad, so KWin silently
drops Electron's request and the old clipboard stays (verified 2026-12-03: the Steam launch-option copy logged success, `wl-paste`
still gave the old text). `createClipboardWriter({ clipboard }).writeText(text)` → `{ ok, via }`: on a Wayland session `wl-copy`
first (wl-clipboard, the data-control protocol needs no serial; its forked server keeps the text after the launcher quits), then
Electron; **`ok` means the clipboard reads back as the text** (`wl-paste`, else Electron's `readText`). A caller shows the text when
`ok` is false. Reading (`read-clipboard-text`, the on-screen keyboard's Ctrl+V) stays on Electron's clipboard.

**The log: `lib/log/`.** `app-log.js` — `createLogger(logFile, maxBytes)`: async `fs.appendFile`, ISO timestamp prefix, rotates to
`.1` at 2 MB; `log.warn` / `log.error` add an explicit `WARN` / `ERROR` marker (use them for new failure paths). **The lines go out in
order, one append at a time:** what arrives while one is in flight is queued and written with the next (parallel `appendFile`s could
land out of order, each on a pool thread). `log.flushSync()` writes the queue at once — `app.exit()` does not wait for a pending
append, so it is main's LAST stop step (`createAppExit`) and `bootstrap.js` calls it before its own exits. `log.sync(msg)` writes one
line at once even past an append in flight (it may land ahead of that chunk): `bootstrap.js` logs its fatal line and the rollback's
lines with it — before `ready` an `app.exit()` drops the in-flight append, and `flushSync()` alone lost the line naming the error. **`appLog()` is the
ONE process-wide instance** on `appLogFile()` = `<dataHome>/launchers-launcher.log` (`~/.local/share/…`, the host scripts read it too):
`bootstrap.js` and `main.js` both take it — two instances on the same file each counted only their own bytes, so neither rotated on
the other's lines. `client-error-log.js` = the line shape of a renderer-side error (`log-client-error`).

Log lines are classified by `lib/log/log-lines.js` (`classifyLogLine`: explicit `WARN`/`ERROR` marker
first, otherwise a keyword heuristic so old `log()` calls did not have to be rewritten). The Log
sub-view reads only the last 256 KB of the file (`readLogTail`), shows at most 500 lines, filters
with L2/R2, and `export-log` (□) writes `~/launchers-launcher-log-<date>.txt` containing the rotated
`.1`, the current log and the watcher / BT-trigger logs (each after its own `.1` — `defaultExtraLogs()`).

## Timeouts

**Every timeout and background delay of the main process lives in `lib/timings/`** (ms), one file per domain: `launch-timings`
(the launch state machine, closing a running launcher, the checks before the spawn, the "● RUNNING" poller), `exec-timings` (the
external commands), `download-timings` (downloads + the background launcher updates), `output-timings` (startup outputs / CEC, the
TV-mode exit, the monitor switch confirmation), `background-timings` (save backups, scheduling, the scan worker, error policy,
diagnostics, the renderer's health) and `ipc-timings`. **The code requires only their index, `lib/timings.js`** (the spread of the
six). A number written inline into a `timeout:` option or `withTimeout(…, <number>)` in `lib/` fails
`test/contracts/timings.test.js`; so does a direct `require` of a domain file, or one name in two domain files (the spread would hide one). This also applies to internal async chains: a Promise that
"always resolves" but waits on external I/O (worker scan, warm-up step) gets a `withTimeout`.

Principles worth remembering:

- **Durations, deadlines and cache TTLs use the monotonic clock** (`performance.now()`, "never" = `-Infinity`): `lib/ttl-cache.js`,
  the derived "recently played" cache, the app-icon index, the renderer crash guard's window and the exec counters' elapsed time ran
  on `Date.now()` until 2026-12-08 — a clock set back froze a TTL cache until the clock caught up. `Date.now()` stays where a
  wall-clock time is the point (ids, file names, stored timestamps, a file's mtime, the startup-attempt record that outlives the
  process); `test/contracts/monotonic-clock.test.js` lists them with the reason, for `lib/` and `renderer/` alike.
- Every `ipcMain.handle` has an overall ceiling, `IPC_HANDLE_TIMEOUT_MS` (2 min, `lib/ipc/ipc-guard.js`);
  the inner limits (exec, worker scan, warm-up step) are shorter. A legitimately longer channel gets
  one line in `IPC_HANDLE_TIMEOUT_OVERRIDES` (host-package install, manual games refresh, lsfg-vk / MangoHud layer install, the
  lsfg-vk 2.x tarball install — `LSFG_DOWNLOAD_TIMEOUT_MS` + 2 × `LSFG_EXTRACT_TIMEOUT_MS`, 60 s each — and the 1.x package removal).
- A timeout cannot stop **synchronous** work: while a handler runs a `*Sync` call the whole main process stands (no IPC, timer or
  window event — the NFS freezes of 2026-12 were this). The guard times the synchronous part of every `on` listener / `handle` handler
  (up to its first `await`); over `IPC_SYNC_BLOCK_WARN_MS` (100 ms) it logs `[ipc] <channel> blocked the main process for N ms`
  (WARN; per channel the first three times and every new maximum — `blockStats()` keeps count + max; it travels in `get-app-info`
  as `ipcBlocks`, so the bug report's `diagnostics.json` has it). Seeing that line = move the work into the scan worker or make it async.
- The renderer's launch watchdog (`LAUNCH_WATCHDOG_MS`, 45 s) must exceed the main-side
  launch timers (hide fallback, quick-exit window + bring-to-front delay), plus the closing of an already running
  Heroic before a launch (`LAUNCHER_CLOSE_GRACE_MS` 6 s + `LAUNCHER_CLOSE_KILL_MS` 3 s, polled every `LAUNCHER_CLOSE_POLL_MS`).
- `BT_CONNECT_TIMEOUT_MS` (12 s) is longer than BlueZ's own ~5 s page timeout; a pairing session `BT_PAIR_SESSION_TIMEOUT_MS`
  (90 s) outlasts BlueZ's 60 s wait for an agent answer (a PIN typed on the on-screen keyboard); Wi-Fi connect is
  40 s (slow DHCP); a Vulkan-layer `flatpak install` and `npm install` get 5 minutes, the background `flatpak update` 30 minutes; saves
  archive 10 minutes; the in-app package install 15 minutes (it waits for a polkit password).
- **A long download is limited by silence, not by the clock:** the in-app launcher install (`flatpak install -y`, one app per run) is
  stopped only when flatpak prints nothing for `FLATPAK_APP_INSTALL_IDLE_MS` (5 min — its progress line comes several times a second
  while it downloads), with `FLATPAK_APP_INSTALL_MAX_MS` (2 h) as the last resort (`runFlatpak`'s `idleMs` option → `stalled: true`).
  A fixed 5 / 20-minute limit cut off a slow but progressing first install (an emulator + its runtime, hundreds of MB).
- The renderer's health ([below](#stability-safe-mode-fatal-errors-gpu-fallback)): `RENDERER_START_TIMEOUT_MS` (30 s to report
  `launchersRendered`), `RENDERER_HEARTBEAT_TIMEOUT_MS` (30 s without a heartbeat — at least 3 × the renderer's 5 s
  `RENDERER_HEARTBEAT_MS`, the `timings` test checks it), the probe's `RENDERER_PROBE_TIMEOUT_MS` / `RENDERER_PROBE_FRAME_WAIT_MS`.
- A file check on a network drive gets a short limit in a separate process: `ROM_CHECK_TIMEOUT_MS` (12 s, `lib/launch/rom-file-check.js`
  — a NAS waking its disks needs a few seconds, a gone one never answers on a `hard` mount).
- The emulator setup ([emu-setup.md](emu-setup.md)): RetroArch's `--scan=<dir>` `RETROARCH_SCAN_TIMEOUT_MS` per folder (10 min —
  it hashes every file; it runs in the background, never inside an `invoke`); the BIOS copy `BIOS_IMPORT_TIMEOUT_MS`; the starting
  config before an emulator's first launch `EMU_SEED_TIMEOUT_MS` (15 s — well under the launch watchdog; on a timeout the emulator
  starts without it).
- A big one-off download gets its own constant: a GameTDB zip `GAMETDB_DOWNLOAD_TIMEOUT_MS`, a libretro-thumbnails boxart listing
  `LIBRETRO_INDEX_TIMEOUT_MS` (30 s each). A background series of requests to one service waits between them: the Steam store
  prefetch `STEAM_STORE_PREFETCH_GAP_MS` (1.5 s — the store API rate-limits).
- Cache lifetimes (`GAMES_CACHE_TTL_MS`, the 30 s derived-recent cache, the 7-day negative cover
  cache, the 30-day libretro-thumbnails listing), poller intervals and renderer UI constants (hold times, repeat rates) deliberately do
  **not** live in `lib/timings/`.

A new timeout = a constant in the domain file of `lib/timings/` (+ its `module.exports`); the test also checks the constants
against the sources, so read the values there rather than here.

## Config store

`lib/config/config.js` — one file, `~/.config/launchers-launcher/config.json` (`$XDG_CONFIG_HOME` honoured).
API: `get(key, fallback)` (returns a **deep copy**; stat-signature cached, so a hand edit is picked
up immediately), `set(key, value)`, `patch(key, partial)`. Writes are atomic (+ fsync), and **a write that changes nothing is skipped**
(`writeAll` compares with the intact cached state — a toggle set to its current value, a `patch` of the same fields: no fsync'd
rewrite). It is the store's one entry module; its parts:
`config-file.js` (the path, the stat-signature cached read, the atomic write), `config-key-types.js` (`KEY_TYPES` + the pure
type check / normalization), `config-backups.js` (the daily backups, the manual restore, the corrupt-file rescue — `listBackups` /
`restoreBackup` are re-exported by `config.js`, the update IPC's `config` dependency).

Boot chain (`lib/config/config-boot.js` `bootConfig`, one call, each step logs in place):
`recoverCorruptConfig` → `normalizeConfig` → `backupDaily` → `runMigrations`.

- **Corrupt-config rescue** (`recoverCorruptConfig`, 2026-12-08): a config.json that EXISTS but is not a JSON object (a 0-byte /
  truncated file after a power cut, a bad hand edit) is moved to `config.json.corrupt-<ts>` (kept, never deleted), then the
  **newest daily backup that parses as a JSON object** is written into `config.json` (`writeAll`: atomic + fsync); broken backups
  are passed over (`readBackup` is the one content check, shared with the manual `restoreBackup`). Why: with launcher model v2 there
  are no built-in launchers, so a clean start lost every added launcher, the per-game settings, favorites, collections — and brought
  the setup wizard back. No intact backup → a clean config, as before. **A MISSING config.json is not corruption** (a fresh install,
  or the user deleted it to reset): nothing is restored; neither is an intact `{}`. The `pre-restore` file is never a rescue source
  (a state the user left on purpose). If the corrupt file cannot be moved aside, nothing is restored over it (logged as an error).
  The rest of the chain (normalization, the downgrade guard, migrations) then runs on the restored config as usual.
  **A restore (rescue or manual) drops the run-only keys** (`RUN_ONLY_KEYS`: `pendingUpdateRollback`): a backup taken at the first
  start after a self-update still holds that marker, and a crash right after the restore would `git reset --keep` to the old commit.
- **Broken while running** (`config-file.js`, 2026-12-08): a config.json that stops parsing AFTER the start (a hand edit with a typo,
  saved while the launcher runs) is NOT read as `{}` — that let one `set` write a single key over it, and the result, valid JSON again,
  never reached the startup rescue. The readers keep the last state that parsed in this run (`lastGood`; none yet → the defaults), the
  next write moves the broken file to `config.json.corrupt-<ts>` and writes the last intact state with the change. Both steps are a
  `log.warn` (`setCorruptionWarning`, wired by `bootConfig`). A DELETED config.json still means a reset (no last state comes back).
- **No daily backup in the rescue run:** `bootConfig` skips `backupDaily` right after a restore — the restored state IS a backup
  already, a `bak-<today>` of it would show an older state under today's date in the restore list, and its pruning would push the
  oldest distinct backup out of the 5-slot rotation. The next start backs up as usual (by then it is a state the user ran with).
  The backups are written with fsync, so the power cut that truncates config.json does not also leave an empty backup.
- **The user is told once:** `bootConfig` returns `configRecovery` (`{ backupDate }`, `null` date = no intact backup; `null` = no
  corruption) → `registerPrefsIpc` → the synchronous `get-boot-state` (consumed by the first read: a renderer reload does not repeat it)
  → `window.launcher.initialConfigRecovery` → `renderer/home/config-recovery-toast.js`: one error toast after the boot splash —
  "settings file damaged — restored from the backup of <date>" / "… started with clean settings" (also over the setup wizard a
  clean start opens). The log line: `WARN Corrupt config.json set aside: <path> — restored from config.json.bak-<date>` (+ the
  broken backups passed over) or `… — no intact backup, starting with a clean config`.

- **`KEY_TYPES`** is the top-level schema table. `normalizeConfig` drops a *known* key of the wrong
  type (so readers fall back to their defaults) and rewrites the file; unknown keys are untouched.
  `set`/`patch` reject a wrong-typed known key with a `TypeError`. **A new config key must be
  added to `KEY_TYPES`.** Value-level validation (enum whitelists, language, sink exists) belongs to
  the readers; their defensive guards intentionally stay as a second layer.
- **Migrations** (`lib/config/config-migrations.js`): numbered `{ to, name, run }` entries driven by the
  `configVersion` key. A new migration is one line at the END; `run` must be idempotent and throw
  on failure (the version then does not advance). **Downgrade guard:** a config whose
  `configVersion` is newer than the code (after a rollback) skips migrations and is not pruned.
  **Never change the type of an existing key — a new shape gets a new key name.**
- **Daily backup:** `backupDaily({ keep: 5 })` writes at most one `config.json.bak-<date>` per day
  (byte-identical content is skipped; fsync'd — the corrupt-config rescue relies on it). `listBackups` / `restoreBackup(name)` accept only listed
  names (no path traversal), require valid JSON and first save the current state as
  `config.json.pre-restore` (one-step undo). UI: Settings → System → Config backups; a restore
  relaunches the app.
- **Transfer between machines** (`lib/config/config-transfer.js`): export/import of a **`PORTABLE_KEYS`
  allow-list** only. Machine-specific or command-carrying keys (`display`, `customLaunchers`,
  `launcherPaths`, `mainController`, `tvMode`, `gameLaunchOptions`, `flatpakGrants`, `saveBackup`,
  `usage`, `recentGames`, markers) are never exported — the setup wizard re-creates them on the new
  machine. A new portable key must be added to the list; one that carries a command or a path must
  not. Import goes through `config.set`'s type check, and the file list offers only direct children
  of `$HOME` matching a strict name pattern. **The game lists are merged, not overwritten** (`IMPORT_MERGES`, user decision
  2026-12-08): `favoriteGames` (`mergeFavoriteGames`: the local pins first, the new imported ones after, cap 24) and `gameCollections`
  (`mergeCollections`: same id or same name, case ignored = one collection whose new games are appended; others added up to 12) —
  the merge rule lives in the list's own module, every imported game passes `cleanGameEntry`. Every other key is overwritten.

The `lib/config/` folder = the store (`config.js` + its parts `config-file.js`, `config-key-types.js`, `config-backups.js`), its boot chain (`config-boot.js`), the migrations and the transfer. Keys removed
with a feature (e.g. the classic layout's `theme` / `background` / `uiLayout` / `recentGamesUi`, 2026-12-02) are simply left out of
`KEY_TYPES`: an unknown key stays untouched in the file (no migration needed, and a rollback still finds it).

The full key reference is [config-keys.md](config-keys.md).

## Preferences

`lib/prefs.js` holds validated getters/setters on top of the config. Most are rows built from the three factories of
`lib/config/pref-factories.js`: `boolPref(key, def)`, `enumPref(key, values, def)`, `boolFlagsPref(key, defaults)` — feedback
flags, UI scale, the switches, the numeric pickers. The ones with a shaped value — main controller (`{ mac, name, type }`, MAC
validated), TV-mode lists, seen tips, per-game launch options — are `lib/config/structured-prefs.js`'s (re-exported by
`lib/prefs.js`, except the seen tips, reached only through `PREFS.seenTips`). The Games panel's view / sort / hidden sources
and hidden games live in `lib/games/games-prefs.js` (re-exported by `lib/prefs.js`); the Proton switch defaults (`protonDefaults`) are
`lib/proton/proton-store.js`'s ([proton.md](proton.md)). The main process mostly only **stores**; the effect (`data-ui-scale`, sound, rumble, the screensaver …) happens in
the renderer.

**The `PREFS` table** (bottom of `lib/prefs.js`) lists every preference the renderer reads / writes — `{ get, set(value) }` per key
(`set` validates and returns the stored value; `gamesViewMode` / `gamesSortMode` take `{ id, mode }`). They all travel over ONE
channel triple (`lib/ipc/prefs-ipc.js`): `get-pref` (invoke, key → value; an unknown key — incl. `__proto__` — throws), `set-pref`
(send, `{ key, value }`; unknown → dropped with a warning) and the push `pref-changed` `{ key, ok, value }` — the stored value, or
on a failed write (`ok: false`, logged as an error) the old one, so the renderer's optimistic UI reverts. A write's side effect
outside the config (the main-controller / autostart sidecars, the XDG autostart entry, stopping a live do-not-disturb) is in
`PREF_SIDE_EFFECTS` of prefs-ipc.js; a side effect that throws takes the stored value back (`ok: false` with the old value, as for a
failed write — the reply and the config agree). The preload exposes `getPref(key)` / `setPref(key, value)` / `onPrefChanged(cb)` with a
`PrefKey` union (a mistyped key fails the renderer typecheck); `test/contracts/pref-keys.test.js` keeps the union = `PREFS`, checks
the renderer's literal keys and the toggles' toast keys. **A new simple preference** = the `boolPref`/`enumPref` row + 1 `PREFS`
row + the `PrefKey` entry (+ `KEY_TYPES`) — no new channel; the renderer side is in
[renderer/overview.md](renderer/overview.md#settings-view-factories). Multi-field preferences with their own handler pairs stay
outside (`tvMode`, `display`, the sleep timer).

## Paths, files and downloads

- `lib/xdg.js` — a flatpak app's config is **not** `~/.config/<app>`: `flatpakConfigRoot`,
  `flatpakDataRoot`, `flatpakCacheRoot` map to `~/.var/app/<appId>/{config,data,cache}/<appName>`
  (`appName` is not always the last appId segment, e.g. `org.libretro.RetroArch` → `retroarch`).
  `runtimeDir()` = `$XDG_RUNTIME_DIR`, else `/run/user/<uid>` (`lib/exec.js`'s session env and the session handoff,
  [launching.md](launching.md#a-crash-during-a-game), read it here).
  `translateFlatpakDocPath` converts the in-sandbox document-portal path
  (`/run/flatpak/doc/<token>/…`) to the host-side `/run/user/<uid>/doc/<token>/…`. An installed app's OWN files (its `/app`: a
  bundled game database, core info files) = `flatpakAppFilesDirs(appId)` — `<installation>/app/<appId>/current/active/files` in the
  user and the system installation (`flatpakInstallations`); `current` is flatpak's link to the arch/branch, never hard-code
  `x86_64/stable`.
  **Native ↔ flatpak variant:** `setAppVariants`, `appVariant`, and
  `appConfigRoot` / `appDataRoot` / `appCacheRoot(appId, appName, { native? })` return the root of
  the *selected* variant (for an app that was not added: whichever exists, flatpak first). Every
  library module's root function goes through these — never call `flatpakConfigRoot` directly in a
  new module; worker scans receive the root as a parameter.
  `dataHome()` is `~/.local/share` and **deliberately ignores `$XDG_DATA_HOME`** (the shell scripts
  `cat` fixed paths and the tests isolate via `$HOME`).
- `lib/fs-atomic.js` `writeFileAtomic(file, data, { mode?, fsync? })` — temp file + rename; use it
  for every atomic write (`fsync: true` for small critical state: config, sidecars). The streaming
  downloader in `net.js` is the one exception. The temp name carries pid + `threadId` + a counter (a scan worker shares the pid and
  has its own module copy — pid + counter alone could collide with the main thread).
- `lib/fs-read.js` — the reads that never throw: `readJsonSync` / `readJson` (a UTF-8 BOM tolerated) and `readTextSync` / `readText`
  → `null` for a missing / unreadable / invalid file; `readAt(fd, position, length)` → exactly that many bytes or `null` (the disc-image
  header readers: Dolphin, CSO, PBP, the Ryujinx NSP). Use these instead of a local `try { JSON.parse(readFileSync…) } catch` — and
  the sync ones never on a ROM path in the main process (a `hard` NFS mount waits for a sleeping NAS; ROM reads belong in the scan worker).
  `readParsedSync(file, parse, fallback)` — a small local file parsed again only when its mtime + size changed (the emulators'
  playtime / bookkeeping files behind `nativePlay`, asked per game by the filter's facets build); the value is shared, never mutate it.
  Async `fs` is no way out there either: each waiting call holds one of libuv's four pool threads (and `dns.lookup` shares them) — a
  game path / the game folder is asked in a process with a timeout (`lib/launch/rom-file-check.js`, `lib/emu-setup/rom-root-probe.js`).
- `lib/single-flight.js` `createSingleFlight()` — keyed in-flight dedupe: `run(key, job)` hands a second caller the running job's
  promise (one metadata download / index build / install probe per key at a time); `has(key)`. Not a cache: the key is free once the
  job settled.
- `lib/file-hash.js` `sha256File(file)` — the streamed sha256 of a (downloaded) file; the one place for it (RPCS3 update, lsfg-vk
  install). The END of a log file without reading it whole: `readFileEnd(file, maxBytes)` in `lib/log/log-lines.js` (the log view and
  the bug report).
- `lib/net.js` — the repo's **only network module**. `downloadFile` (boolean) /
  `downloadFileDetailed` (`{ ok, status }`, `0` = no HTTP response): atomic temp+rename, follows up
  to 3 redirects, 5 MB cap, 8 s timeout, **never throws**; `opts.headers` adds request headers (kept across redirects — the GitHub
  API answers 403 without a `User-Agent`). Only `http(s)` URLs, and **a redirect from https down to http is refused**
  (`redirectAllowed`); a body cut short of its `Content-Length` already fails in Node itself (a `res` error — tested, no own check).
  A failed / aborted body removes its temp file after the write stream closed and only THEN settles (until 2026-12-08 the unlink
  raced the stream and the promise, leaving `*.tmp-*` files beside the covers now and then). The kiosk is offline-first; downloads are
  a best-effort extra and everything afterwards comes from the disk cache. `opts.onProgress(received, total)` reports the bytes
  (`total` = Content-Length, `0` when unknown); `setDownloadObserver(fn)` hooks every download for the top bar's chips
  ([Download activity](#download-activity)). Both callbacks are wrapped — a throwing observer never breaks a download.
- `lib/dir-browse.js` — `isInsideDir` (uses `path.relative`, avoiding the
  `startsWith` prefix trap: `/home/userX` is not inside `/home/user`), `filterExistingDirs`,
  `walkFilesByExtension` (the core of every ROM scanner). **For any new ROM walker use the shared
  helpers:** `entryKind` (resolves symlinks — a `Dirent` symlink is neither `isFile()` nor `isDirectory()`; `entryKindAsync` only for
  a local folder), `firstVisit` (cycle guard by `realpath`),
  `isJunkEntry` (macOS `._*` — same extension as the ROM! —, `.DS_Store`, `Thumbs.db`,
  `$RECYCLE.BIN`, `System Volume Information`, `.Trash-*`, `lost+found`). These walkers run in the **scan child** (`lib/scan/`),
  never on a game path in main. The launcher process is **not sandboxed**, so any host path is readable directly.
- **Game paths out of process** — `lib/dir-list-probe.js`: `runProbe(script, args)` runs one
  short-lived `sh` in its own process group, SIGKILLed with the group at `ROM_DIR_PROBE_TIMEOUT_MS` (a command stuck on the NFS mount
  is a grandchild); `listDirOutOfProcess(dir, 'dir' | 'file')` (`find -L … -printf '%T@ %f\0'`) lists one folder, and
  `listSubdirsOutOfProcess` is the folder picker's `browse-dir` (a sleeping NAS under `/mnt` froze main with the old `readdirSync`).
  The RetroArch screenshots saved next to the ROM (`ShotDir.gameFolder`) use it too; `lib/emu-setup/rom-root-probe.js` builds on
  `runProbe`. **Where a game path is read:** a whole list / walk → a scan-child source (`lib/scan/scan-sources.js`); one folder
  → `dir-list-probe`; one file's existence / size → `lib/launch/rom-file-check.js`; the game folder's layout → `rom-root-probe`.
  The `rom-path-fs` contract test lists the modules that may make no `fs` call.
- **Clocks:** every *elapsed-time* measurement (launch controller, warm-up steps, scan-pool cooldown) uses a monotonic clock (`performance.now()`);
  wall-clock `Date` deliberately stays in `ttl-cache` (a long sleep must expire the cache), the persisted `safe-mode` / self-update timestamps and the
  `usage`/`recentGames` timestamps.
- **Input hardening worth knowing:** `toggleFavoriteGame` accepts a non-empty ≤ 300-char string `key`, string/default `name`/`cover`/`kind` and `params` of
  primitive values only (≤ 16 keys, strings ≤ 4096); the RetroArch `.lpl` parser skips non-object / `path`-less items (one `null` once dropped a whole
  system); `bluetooth.js` looks a `kind` up with `Object.hasOwn` (`constructor`/`__proto__` are not kinds).
- `lib/ttl-cache.js` — `createTtlCache(fn, ttlMs)` (key = JSON of args, `.invalidate()`, **a throw
  is not cached**; a miss sweeps every expired entry, so a list cached under other arguments is not held until that call comes
  again); `GAMES_CACHE_TTL_MS` = 10 min. TTL rather than `fs.watch`: installs are rare on a
  kiosk; freshness comes from the explicit invalidate + re-warm after returning from a game.
- The pure parsers of external command output live next to the module that runs the command (which keeps the parsing
  unit-testable): `lib/output/audio-parse.js` (`pactl` + the L1/R1 volume step), `lib/output/monitor-parse.js` (`kscreen-doctor -j`),
  `lib/bluetooth/bt-info-parse.js` (`bluetoothctl`, the `upower -d` battery), `lib/bluetooth/bluez-objects.js` (the BlueZ `busctl`
  JSON), `lib/flatpak/flatpak-parse.js`. `lib/text.js` — `escapeRegExp` and `clipText` (cutting a displayed text to length — the
  metadata modules' common limit).

## Download activity

The top bar shows a chip per launcher that is downloading something ([renderer/home.md](renderer/home.md#download-chips)). The
main side decides what is shown and when; the renderer only draws.

- `lib/downloads/download-activity.js` `createDownloadActivity({ onChange, labelOf, ownerOf, log })` → `{ begin, observe, snapshot }`:
  **one group per launcher**, whatever it downloads. Two kinds of job join a group:
  - **explicit** — `begin(launcherId, kind, { pct })` → `{ progress(pct), end(ok) }`: the in-app Flathub install (`install`, with its
    % — `lib/ipc/flatpak-install-ipc.js`, one job per app from the installer's `onApp(appId, { pct } | { ok })`) and the background
    updates (`update` — `lib/update/app-updates.js`: one job per flatpak app for the `flatpak update` run, which has no % with
    `--noninteractive`; a native updater's job is begun lazily on its first `onProgress`, so an up-to-date RPCS3 shows nothing).
    Only an explicit job can fail its group.
  - **observed** — every `lib/net.js` download through `setDownloadObserver(observe)`; `observe(url, dest)` asks
    `download-owner.js` whose it is and returns `null` for the rest.
- **Timing** (`lib/timings.js` `DOWNLOAD_*`): a group shows only after `DOWNLOAD_SHOW_DELAY_MS` (700 ms) of running — a cover that is
  there in 200 ms never flickers a chip. Covers and details come as a **series** of small downloads, so an observed job's end waits
  `DOWNLOAD_SETTLE_MS` (2.5 s) for the next one before the group ends; an explicit job ends it at once. A finished group stays
  `done` for `DOWNLOAD_DONE_SHOW_MS` (1.2 s), `failed` for `DOWNLOAD_FAILED_SHOW_MS` (2.5 s). Changes go out at most every
  `DOWNLOAD_PUSH_THROTTLE_MS` (250 ms). The timers are `unref`'d.
- **The bar's %** = the job's own % only when exactly ONE job ever ran in the group (an install, the RPCS3 AppImage); a series has no
  meaningful total → `pct: null` (the renderer's sliding bar). A group's `kind` = the first running one in `KIND_ORDER` (`install` >
  `update` > `details` > `covers`), the chips are sorted the same way, then by age.
- **Label:** `launcherLabel(id, launchers, catalog)` — the added launcher's name / icon / accent, else its catalog entry's (a launcher
  being installed is not added yet), else the bare id.
- `lib/downloads/download-owner.js` `downloadOwner(dest, { coversRoot, retroarchRoot, gameTdbOwners })` (pure) — **attribution by the
  target path**, so no downloader needs to know about the chips:
  - `<covers root>/<id>/…` → `<id>` covers; `<covers root>/<id>-meta/…` → `<id>` details;
  - `steam-store/` → Steam details, `retroarch-meta/` → RetroArch details; `libretro-index/`, `rdb-meta/` → not shown (a service
    listing, a local index);
  - `gametdb/<db>.zip` → the emulator whose descriptor has `metadata.gametdb.db === <db>` (`gameTdbOwnersOf(emulatorSources)`);
  - inside RetroArch's own config root (its `thumbnails/`) → RetroArch covers.
  **A new download target folder outside these** gets no chip until it has a rule here.
- `lib/ipc/downloads-ipc.js` `registerDownloadsIpc` builds it (before the launcher-list and update domains, which receive it as their
  optional `downloads` dep), installs the observer, serves `get-download-activity` (`{ ok, items }`) and pushes
  `download-activity-changed` (`{ items }`). An item: `{ id, kind, name, icon, accent, pct, state: 'active'|'done'|'failed' }`.
- Tests: `test/downloads/`, `test/ipc/downloads-ipc.test.js`, the observer in `test/net.test.js`.

## Flatpak helpers

`lib/flatpak/` is the single home of flatpak logic, in three files:

- `flatpak-parse.js` — the pure parsers: `flatpakRunAppId(args)` (**use this to extract an appid** — the element after `run`),
  `catalogAppId`, the `ps` / `list` / `info` output parsers, `parseFlatpakPermissions` (the `[Context] filesystems=` line),
  `flatpakErrorLine` (the reason line of a failed install, also in a Hungarian locale).
- `flatpak-cli.js` — the best-effort calls that never throw (`readFlatpakFilesystems`, `listRunningFlatpakApps`,
  `installedFlatpakAppIds`, `flatpakAppInstalled`, `killFlatpakApp` — `flatpak kill` is the only reliable way to stop a sandbox), and
  `runFlatpak(args, onLine, timeoutMs)`, a streaming `spawn` (not `execFile`) because `install --user` prints progress while running
  (`LC_ALL=C`; always resolves `{ code, out, timedOut? }`). This module is the `flatpak` dependency handed to the IPC modules.
- `flatpak-vulkan-layer.js` — `createVulkanLayerExtension`: one `org.freedesktop.Platform.VulkanLayer.<name>` extension (lsfg-vk,
  MangoHud) — the branch an app's runtime expects, installed or not, its `flatpak install --user` ([frame-gen.md](frame-gen.md#flatpak)).

## Environment detection

- `lib/desktop-env.js` `desktopEnv()` → `kde` | `gnome` | `unknown` (from `XDG_CURRENT_DESKTOP`
  tokens, falling back to `DESKTOP_SESSION`; `LAUNCHERS_LAUNCHER_DESKTOP` overrides). It is the single
  chooser of every DE-dependent backend: monitor switching, window activation/move, "Do not
  disturb", and the command self-test. `unknown` takes the KDE path. **A new DE-dependent
  integration calls this — it does not inspect the environment itself.** Env-based detection is
  fine here (a wrong value just picks a wrong backend), unlike the ozone platform below.
- `lib/startup/ozone-platform.js` `pickOzonePlatform()` → `wayland` | `x11`, decided by the **existence of
  the Wayland socket** (`$WAYLAND_DISPLAY`, else `$XDG_RUNTIME_DIR/wayland-0`), then
  `DISPLAY` / `/tmp/.X11-unix/X*` → `x11`; nothing found → `wayland`. `LAUNCHERS_LAUNCHER_OZONE`
  overrides. **Never decide from `XDG_SESSION_TYPE`/`WAYLAND_DISPLAY` env, and never hard-code
  `--ozone-platform` in `package.json`** (a watcher's systemd environment can be empty; on X11 a
  wrong choice is an immediate SIGTRAP). Chromium picks the platform *before* any JS runs, so an
  `appendSwitch('ozone-platform')` in `main.js` is too late; the start (`npm start`, the watcher, the menu icon) therefore
  goes through `bin/start.sh`, which passes the `bin/start-plan.js` decision as a CLI switch and `exec`s Electron.

## Reading /proc

`lib/proc/` is main's one place for the process table (2026-12-08; until then two `/proc` walkers and three stat parsers lived in
the force close, the running detection and the resource log):

- `proc-stat.js` — `parseProcStat(text)`: `<pid> (<comm>) <state> <ppid> …`, the comm between the first `(` and the **last** `)`
  (it may hold spaces and parentheses), then `state`, `ppid`, `cutime` / `cstime` (fields 16–17, USER_HZ ticks) and `starttime`
  (field 22, as text). `readProcStat(pid)` = a live process's stat (a zombie / dead one reads as gone); `procStartTime(pid)`,
  `isSameProcess(pid, starttime)` — a PID is the same process only with the same start time (a reused PID has another). Users:
  the session handoff and the controller's force-close target ([launching.md](launching.md#a-crash-during-a-game)), the resource
  log's children CPU, the Steam client's `steam.pid` check.
- `proc-table.js` — `listProcesses({ uid? })`: every process (or one user's) with comm, state and ppid, without a `ps` spawn
  (~3–5 ms against ~22 ms CPU); /proc unreadable → `null`. The force close builds its process tree from it, the running detection
  its `<pid> <comm>` list (`procProcessList`, zombies left out; `ps` only when /proc cannot be read).
- `tools/measure-resources/` keeps its own parser (a dev tool, more fields, no dependency on `lib/`).

## Validation of renderer input

`lib/validate.js` — every field arriving from the renderer, especially anything that lands in the
config or in a command argument, goes through these: `str(v, max)`, `oneOf`, `plainObject`,
`primitiveMap`, `macAddress` (strict, a `bluetoothctl` argument), `flatpakAppId` (cannot start
with `-`; used for sidecars and `flatpak kill`), `arrayOf(v, itemValidator, max)`, `plainJson(v, { maxDepth, maxItems, maxLen })`
(a deep copy of the JSON types only — for query results the renderer passes on to a file, e.g. the bug report), `PATH_MAX`.
They are pure and never throw; invalid input is dropped and logged.

The IPC layer adds three conventions (`lib/ipc/`): `guardIpcMain` wraps `ipcMain` **once** — a
throwing `on` listener is logged and swallowed (it would otherwise be a fatal `uncaughtException`),
a failing `handle` is logged and rejects the renderer's `invoke`; `requireDeps(deps, names, label)`
at the top of every `register*Ipc`/`create*Handlers` constructor makes a missing dependency throw
at **startup** (where the self-update rollback still protects) instead of on the first IPC call;
`ipc-groups` registers related domains in one call to respect the `main.js` size ceiling.

## Sidecar files for shell scripts

The `bin/*.sh` scripts run early with a minimal PATH and no guarantee that `node` or `jq` exists,
so the launcher mirrors the relevant config into plain files under `~/.local/share/`:

| Sidecar | Written from | Read by |
|---|---|---|
| `launchers-launcher-main-controller` | `mainController` (empty = any controller) | BT trigger |
| `launchers-launcher-autostart` (`autostart.js`) | `controllerAutostart` (`disabled` = off) | BT trigger |
| `launchers-launcher-tvmode` (`0600`) | `tvMode` → lines `flatpak <id>` / `native <proc>` / `cmd <shell>` | `bin/tv-mode-enter.sh` |
| `~/.config/autostart/launchers-launcher.desktop` (`xdg-autostart.js`) | `startWithSystem` | the desktop session |

- Writes are atomic (`fsync` where critical). `lib/sidecars/sidecar-sync.js` `resyncSidecars()`
  realigns them with the config at startup; **a new sidecar is one step in its `steps` list.**
- `controllerAutostart` deliberately does not touch the systemd user units (they always run when
  installed); it only decides whether a recognised controller connect starts the launcher.
  `startWithSystem` is independent: it opens the window at login.
- `tv-mode-enter.sh` runs `cmd` lines (`bash -lc`) only if the sidecar is owned by the user and not
  group/other-writable, each with stdin `/dev/null` and a time limit (`test/contracts/tv-mode-enter-trust.test.js`). There is **no `pkill -f`**
  anywhere; native processes are matched exactly (`pkill -x`), and only plain, non-protected names
  reach the sidecar (`nativeProcessName`, [output-tv.md](output-tv.md#closing-programs-on-entry)).
  Entries containing a newline are skipped.
- The XDG autostart entry `Exec=` is `bin/launchers-launcher-show.sh` — the same script as the menu
  icon — so an already-running launcher is only brought to the front.

## Scan child processes

Heavy library scans (synchronous file I/O) would freeze the whole window — on Linux the browser
process presents the frames — so they run in a **forked child process** (`lib/scan/`): `SCAN_SOURCES` lists the raw
scans (the ROM-folder walkers, RetroArch-all) + the metadata index jobs (GameTDB, the RetroArch database), `scan-pool.js`
`createScanPool().scan(source, args)` sends them to a lazily started child (`scan-child.js` forks `scan-worker.js`; `serialization:
'advanced'`, so the results keep the structured clone of the old worker thread), respawns it on failure, and stops an idle one after
`SCAN_WORKER_IDLE_MS` (60 s — not a failure; its memory would otherwise stay through every game session, and its per-file metadata
cache is on disk after each scan, so the next child starts warm). After `MAX_RESPAWNS` consecutive failures the requests fail
immediately for a cooldown. **There is deliberately no synchronous main-process fallback** (in-process mode only when the child
cannot be started at all). The TTL cache stays in the main process (`workerScans.<x>` wraps `scanPool.scan`). Cold numbers that
motivated this: melonDS on NFS 2–13 s, PPSSPP 4 s.

**Two lanes** (`scan-lanes.js`): every source runs in its lane's own pool — own child, own queue. `rom` = every ROM-folder walker (and
a new source by default), `local` = the sources reading only the machine's own files (`LOCAL_SCAN_SOURCES` in `scan-sources.js`:
`retroAll`, `gametdb`, `retroarchMeta`, `rdbSerialMeta`) — so a scan stuck on a sleeping NAS never holds the RetroArch lists and the
game details behind it. Only the `rom` lane uses the persisted metadata cache, so the two children never write the same file.

**The per-request limit** (`SCAN_JOB_TIMEOUT_MS`, 90 s from submission): the stuck request fails, its source **rests** for
`SCAN_SOURCE_PAUSE_MS` (5 min — its scans fail at once, else every warm-up would wait the full limit on the dead mount again), the
child is SIGKILLed, and the requests queued behind it (they never started) go to a fresh child with a fresh limit. A timeout does not
count against `MAX_RESPAWNS` (the resting caps the repeats). A failed scan is not cached (`createTtlCache`), so the Games panel shows the
source's error state — not its last list — until the source scans again.

**Why a process, not a worker thread (measured 2026-12-08, Electron 45):** a worker thread blocked in a syscall — a read on the `hard`
NFS mount of a sleeping NAS; stand-in: `open()` on a FIFO without a writer — can never be stopped: `worker.terminate()` never resolves,
and **`app.exit()` / `process.exit()` hang forever** (they join the worker threads). Every exit hung with it: Quit, the relaunch after a
self-update, the safe-mode relaunch, even `bootstrap.js`'s `app.exit(1)` after a fatal error — so the watcher saw no exit, no
crash-restart came, and the BT trigger kept seeing a "running" launcher. A child process blocked the same way dies on SIGKILL (the NFS
wait is TASK_KILLABLE): `terminate()` (the quit cleanup, `forceQuitCleanup`) is a SIGKILL, and the app exits at once without an orphan
(`test/scan/scan-child.test.js` covers it with the FIFO stand-in). A `[warmup] <source> error: scan pool stopped` log line means the app
was quitting while a warm-up still ran — harmless, not a scan failure. The child starts in ~45 ms; `fork` under Electron runs it on
Electron's bundled Node (`ELECTRON_RUN_AS_NODE`, set by Electron itself), with `execArgv: []` (a test runner's flags are not the
child's). A child whose parent died exits on the IPC `disconnect` (one stuck on the dead mount only when the read returns).

Why not cooperative async scanning: the CPU part (inflate, `.cso`, icon decoding) would still run on the main thread, only sliced, and every
module would have to become async; an Electron `utilityProcess` would cost the Electron-independence of `lib/` (`fork` runs under the
plain Node of the tests too). Cold scans measured before the worker (T410):
melonDS (139 zips, NFS) 2.4–13.5 s, PPSSPP (52 ROMs, `.cso`) 4.0 s, DuckStation 0.5 s, RetroArch ALL 0.11 s, the rest < 0.12 s; with the worker the main loop's
worst delay was 22 ms during a 2.3 s PPSSPP + melonDS scan, and with the persisted per-file cache a second run took 0.12 s instead of 2.4 s. A blocking
"loading until everything is ready" screen was deliberately **not** added: the cards are usable at once, only the Games panel needs the caches, and while main
blocks even the loading animation freezes — the startup skeleton and the warm-up spinner are enough.

A new heavy source = one line in `SCAN_SOURCES` (the `workerScans` TTL caches of `lib/games/game-data-services.js` are built from its keys;
a source reading only local files also goes into `LOCAL_SCAN_SOURCES`) and, for an emulator,
a `scan: { root, … }` field in its `lib/launchers/emulator-sources/<id>-source.js` (`test/scan/scan-sources.test.js` fails
if `main.js` calls a source that is not listed). Only Electron-free scans returning plain (structured-clonable) data qualify.

`scan-meta-cache` is a per-file (mtime + size) metadata cache with optional disk persistence,
**off by default** — only `enablePersistence(dir)` turns it on, and only the scan child (and the
pool's in-process fallback) call it. **Never enable it at module load**: test processes that scan
an empty temp root would wipe the real cache files.

## Stability: safe mode, fatal errors, GPU fallback

- **The pre-ready switches** (`lib/startup/early-switches.js` `applyEarlySwitches({ app, log, feedback })`, called once from
  `main.js` section 1): the safe-mode decision + its log line, the GPU decision, the screen-reader switch, the Wayland / X11
  `ozone-platform` (+ `DISPLAY`), the autoplay policy → `{ safeMode, gpu, ozone }` for the later sections. The `lib/startup/`
  folder = everything decided at startup (safe mode, fatal policy, GPU fallback, ozone, startup timeline, the hidden window's reveal after
  the startup outputs — `window-reveal`, [output-tv.md](output-tv.md#the-window-during-the-startup-switch) —, did the renderer come up —
  `renderer-start-check`).
- **Safe mode** (`lib/startup/safe-mode.js`): `beginStartup()` increments `startup-attempts.json`; if the
  previous 3 starts (within 10 minutes) never reached the healthy point (the renderer's `launchersRendered` + 20 s — below —,
  or `will-quit`), or `LAUNCHERS_LAUNCHER_SAFE=1`, the run is safe: no TV power-on, no startup output
  switch, no games warm-up, no evdev reader, **no GPU**; a banner explains why. Counting lives in
  the launcher, not the watcher (no `/usr/local/bin` re-copy, works without a watcher). A renderer
  that crashes repeatedly (3 within 2 minutes — `render-process-gone`, `clean-exit` excluded) forces
  safe mode and relaunches; the plain counter cannot see a crash after the 10-minute mark, hence
  `forceNext('renderer')`. Already in safe mode → `app.exit(1)` without relaunch, leaving it to the
  watcher's burst limiter. **To test the crash guard, use `kill -9 <renderer pid>`**: `kill -SEGV` does not kill the renderer
  (Chromium's own crash handler swallows the signal). Verified 2026-09-25: three `kill -9` → "renderer crash 1/3 … 3/3" → a
  safe-mode relaunch with the banner; the next start was normal.
- **Did the renderer come up** (`lib/startup/renderer-start-check.js`, 2026-12-08). The renderer is one ES-module graph: a syntax /
  import error in ANY module stops all of it — no UI, no fatal overlay (`renderer/errors.js` is in the same graph), no PS + ○ —, while
  the page itself loads fine (`did-finish-load` fires). So the **healthy point is the renderer's `launchersRendered` mark** (the timeline's
  `startup-mark`, heard through `startupTimeline.onMark`, every report — a reloaded page's too) **+ `HEALTHY_AFTER_MS` (20 s) of life**;
  a renderer loss (`render-process-gone`, not `clean-exit`) inside those 20 s cancels it until the reloaded page renders again. The
  self-update rollback marker is cleared at the same healthy point, not at the render (2026-12-09: cleared at the first render, a fatal
  startup error 2 s later crash-looped instead of rolling back — [install-update.md](install-update.md#self-update-and-rollback)).
  **No `launchersRendered` within `RENDERER_START_TIMEOUT_MS` (30 s)**, counted from the window reveal and restarted by every page
  load / renderer loss after it (the page loads while the window waits hidden for the startup outputs — a slow switch must not count; a
  page that never finishes loading still times out from the reveal): (a) a valid rollback marker → `performPendingRollback` →
  `relaunch(reason)`; a failed `git reset` falls through to (b) and is not tried again; (b) no marker → `log.error` + **one** page
  reload (its count starts at the reload itself), and if that times out too, a quiet give-up (`log.error`, nothing more — no loop; a
  later render is still accepted): the start never reached the healthy point, so the start-attempt counter brings safe mode on the next
  starts. A fatal-overlay ✕ reload before the UI came up just restarts the count. `startTimeoutAction` is the pure decision; the
  window is wired by `createMainWindow`'s `watchers` (before the page starts loading). **The renderer crash guard giving up** (3
  crashes, above) asks the start check first (`rollbackNow`): a valid marker → the same rollback + relaunch, no safe mode; none /
  failed → the safe-mode relaunch / exit as before (each crash restarts the 30 s count, so the timeout alone never fired there).
- **Renderer hang watchdog** (`lib/window/renderer-watchdog.js`, 2026-12-08). Chromium's `unresponsive` is driven by input events sent to
  the page — with Gamepad-API input it practically never fires (`watchRendererCrashes` only logs it). Instead the renderer's input loop
  sends `renderer-heartbeat` `{ idle, hidden }` (`renderer/heartbeat.js`, [renderer/input.md](renderer/input.md#heartbeat); registered in
  `lib/ipc/diagnostics-ipc.js` next to `startup-mark` / `log-client-error`, strict booleans) and main keeps **one** timeout,
  `RENDERER_HEARTBEAT_TIMEOUT_MS` (30 s), re-armed by every beat — no polling. **Armed only after a beat** (a renderer that never started
  is the start check's case), and only while the last beat said `hidden: false`, the window is visible and not minimized, and **no launch
  session runs** (`isBusy` = main.js's `launchSequenceActive`: behind a game the renderer's loop is parked at 250 ms or rAF-paused, so a
  game session never triggers it); a timeout that finds any of these off stays quiet until the next beat. **When the window comes back**
  (`show` / `restore` / `focus` — the startup reveal, `bringToFront` after a game) a page that has beaten is armed again without a fresh
  beat (its last `hidden` may predate the show — the probe asks), so a page that hung while hidden / behind a game is caught too.
  **On timeout a one-shot probe**
  (`webContents.executeJavaScript`: `document.hidden`, else does one frame come within `RENDERER_PROBE_FRAME_WAIT_MS`, 1 s; capped at
  `RENDERER_PROBE_TIMEOUT_MS`, 5 s — `executeJavaScript` works under the page's CSP, verified) tells the cases apart: **no answer** = the
  main thread hangs, **frames but no beat** = the input loop died → `log.error` + `forcefullyCrashRenderer()` → the crash guard's
  `render-process-gone` path reloads and counts it (3 in 2 minutes → safe mode). **No frame** = the compositor stopped drawing the window
  while the loop waited on rAF (the loop runs on rAF for 2 s after a press, `shouldThrottlePoll`) — paused, not hung: one `log.warn`, the
  timeout re-armed; a hidden page / a page gone meanwhile → disarmed. A beat during the probe makes its result stale. A page reset
  (`render-process-gone`, `did-start-loading`) disarms until the new page's first beat. **`onIdleChange(idle)`** (optional dep): called
  only when the beats' `idle` flag (the screensaver is up) changes — and with `false` on a page reset — and pauses the running-launcher
  poll during the screensaver (`runningPoll.setPaused`, [launching.md](launching.md)). Verified on a scratch Electron (headless, 2026-12-08): a renderer in an infinite loop leaves
  the probe unanswered; `forcefullyCrashRenderer()` gives `render-process-gone` `{ reason: 'crashed', exitCode: 2 }` and the reload runs
  in a new process.
- **Fatal policy** (`lib/startup/fatal-policy.js`): `uncaughtException` is always fatal;
  `unhandledRejection` only in the startup window (first renderer load + 30 s), afterwards it is
  logged and counted (Diagnostics → Version).
- **GPU:** hardware acceleration is on (software rendering cost ~38 % of a core on an idle home
  screen vs ~7 %). There is intentionally no `--disable-software-rasterizer`, so a GPU failure falls
  back to software instead of a black screen. `LAUNCHERS_LAUNCHER_DISABLE_GPU=1` and safe mode call
  `app.disableHardwareAcceleration()` before `whenReady`; Diagnostics → Version shows the result (`get-app-info` `gpu` =
  `getGPUFeatureStatus().gpu_compositing`). **Automatic fallback**
  (`lib/startup/gpu-fallback.js`): if the GPU did not initialise at a start, the `gpuFallback` key records
  `{ signature, status, at }` and the next start disables it; a new signature (Electron version or
  Mesa DRI mtime) retries once; `LAUNCHERS_LAUNCHER_DISABLE_GPU=0` forces it on. The September
  SIGSEGV was caused by the missing `ozone-platform=wayland`, not by the GPU.
- Detail worth knowing: the `app.relaunch()` after a crash cannot pass a new environment, which is
  why safe mode is persisted via a counter/marker rather than an env variable.

## Diagnostics: log, startup timeline, format drift

- **Startup timeline** (`lib/startup/startup-timeline.js`): milestones `appReady` → `windowCreated` (hidden) →
  `outputsApplied` → `windowShown` → `rendererLoaded` → `launchersRendered` (renderer `startup-mark`) → `warmupDone` (the
  renderer ones may come before `windowShown` when the outputs are slow — the page loads while hidden), in ms from process start, each recorded once; written as `[startup] …` log lines and
  shown under Diagnostics → Last start (`get-startup-timeline`). **Use it to measure any startup optimisation.** `onMark(fn)` hears
  every report of a known milestone, a repeated one too (the renderer start check's `launchersRendered`, above).
- **Resource log line** (`lib/log/resource-log.js`): once per `RESOURCE_LOG_INTERVAL_MS` (1 hour, an `unref()`-ed timer) a
  `[resources] last 60 min: CPU 1.9% of one core (main 0.8, renderer 0.4, gpu 0.5, network 0.1, audio 0.1) · RSS 352 MB (…) ·
  external commands 940 = 15.7/min (ps 450, flatpak ps 450, …), their CPU 0.9%` line. CPU per Electron process type from
  `app.getAppMetrics()` (passed in by `registerDiagnosticsIpc`'s `appMetrics` dep — the module stays Electron-free) as the delta of
  each process's `cumulativeCPUUsage` against the previous sample (a process born inside the interval counts whole; one that ended
  inside it is missing), so another `getAppMetrics()` caller does not skew it (`percentCPUUsage` would — it is "since anyone's last
  call"). Memory = the working set (RSS: shared pages counted in every process — `npm run measure-resources` gives the PSS). The
  commands = the `getExecStats()` delta; "their CPU" = the delta of the main process's `cutime + cstime` (`/proc/self/stat`): the
  reaped child processes — **a game that exited inside the hour lands there too.** Compare lines from hour to hour; the
  live, per-process measurement is [testing.md](testing.md#measuring-the-live-launchers-resource-use).
- **Format drift** (`lib/host-deps/format-drift.js`): `checkParsed(probe, stdout, count)` at every
  parser call site. If a command succeeded with output but the parser found 0 items, a one-time
  `[format]` WARN is logged and Diagnostics → System commands shows "FORMAT CHANGED?". Current
  probes: `pactl-sinks`, `kscreen-doctor`, `mutter-state`, `nmcli-wifi`, `bluez-objects`, `bluetoothctl-paired`,
  `bluetoothctl-agent`, `cec-power-status`, `flatpak-list`, `flatpak-list-versions`, `flatpak-ps`, `flatpak-permissions`,
  `flatpak-runtime-metadata`. **A new external-command parser needs both the
  `checkParsed` call and a probe in `tools/capture-host-output.js` `PROBES`** (a test enforces both).
  `node tools/capture-host-output.js` records anonymised real output (MAC, SSID, BT name, serials
  masked) into `test/fixtures/host-output/<probe>/<distro-DE>.txt`; re-run and commit it after a
  distro/DE update. The `kscreen-doctor` sample must be captured on a KDE machine (`fedora-44-kde` and `nobara-44-kde` [two outputs, one of them disabled], 2026-10-28; GNOME: `debian-13-gnome`). A machine without a Bluetooth adapter has no useful `bluetoothctl-paired` sample (the output is just "No default controller available" — `listPairedDevices` passes it as `emptyIsNormal`, so an adapter that is off or restarting is an empty list, not a "FORMAT CHANGED?").
  **The alert only works if a changed format parses to NOTHING** — a parser that turns junk into items keeps it silent.
  `test/tools/host-output-robustness.test.js` feeds every probe broken versions of its recorded samples (truncated, lines dropped /
  shuffled, CRLF, half lines, binary noise, another probe's output — seeded, deterministic): a text parser never throws and returns a
  list, and empty output / printable junk must parse to `[]`. Of the JSON probes, `kscreen-doctor`'s parser skips a malformed output
  entry; Mutter's state parser throws by design (a half-read state must not drive a layout change). Found and fixed by it
  (2026-12-08): `flatpak list` took any line with a `.` for an app (now `validate.js` `flatpakAppId`, which follows Flatpak's own
  rule: ≥ 3 parts, none starting with a digit), `nmcli` wifi took any `a:b:c` line (now ACTIVE must be yes/no and SIGNAL a number),
  `parseMonitors` threw a `TypeError` on a null output entry or a non-list `modes`. **A new parser: make it pass this test.**
- **Dependency health** (`lib/update/dep-health.js`, `check-dependencies` — the Update view's "Dependencies" part): `npm outdated --json` and `npm audit --json`
  exit non-zero when they find something, so the stdout JSON is what counts, not the exit code.
  Report-only. `install.sh` enforces the `engines.node` minimum (Debian 13's packaged Node is 20.x).
- **Installed copies** (`lib/update/installed-copies-drift.js` + `installed-copies-check.js`, `get-app-info` `installedCopies` →
  Diagnostics → Version "Installed copies"): the files `install.sh` copied out of the repo (the `/usr/local/bin` watcher, the two
  systemd user units, the menu icon) against what it would write today — up to date / DIFFERS + the copy command / NOT INSTALLED
  (neutral). Report-only; details in [install-update.md](install-update.md#installed-copies-the-drift-check).

## Bug-report package

Settings → System → Diagnostics, first row (✕) → `export-bug-report` (`lib/ipc/diagnostics-ipc.js`) →
`~/launchers-launcher-bug-report-<date>.zip` (mode `0600`), to attach to a GitHub issue (the public repository's bug template
points to it). `lib/bug-report/`:

- `bug-report.js` — assembles and writes it, never throws. Inside: `README.txt` (what is in it, what was taken out),
  `diagnostics.json` (`get-app-info` with format drift, background errors and the installed copies' drift, the system —
  `/etc/os-release` name, kernel, DE, session, CPU, memory —, the startup timeline, the self-test, and `devices`: the Diagnostics
  view's own query results passed by the renderer, cleaned with `lib/validate.js` `plainJson`), `config.json` and `logs/` (the main
  log, the watcher and BT-trigger logs, each with its rotated `.1` — **the last 2 MB of each**, `readTail`; the main log rotates at
  2 MB, the script logs at 1 MiB, [install-update.md](install-update.md#bin-scripts-and-where-they-run-from)).
- `bug-report-config.js` — **the config whitelist** `REPORT_KEYS`: `value` (in full), `count` (the game lists and per-game
  settings: only the number of entries — game names are personal and rarely needed; user decision 2026-12-04), or a reducer
  (`tvMode`: the shell commands only counted). A key that is not in the table (a new key, a marker) goes under `omitted` by name
  only — **a new config key is left out of reports until it gets a row here** (`test/bug-report/bug-report-config.test.js` only
  checks that every row names a real `KEY_TYPES` key).
- `bug-report-redact.js` — every text and value (object keys too) goes through it: the home folder → `~`, the user name as a path
  segment outside it (`/run/media/<user>/…`) → `<user>`, the host name → `<host>` (whole word; a distro default such as `fedora`
  is kept, it would hide the distro), MAC addresses in `:`/`-`/`_` form → `<mac:xxxx>` (4 hex of a SHA-256: the same device stays
  recognisable across lines), the `btDeviceNames` values → `<device-name>`, Wi-Fi network names → `<wifi:xxxx>` (the same short
  hash), e-mail addresses → `<email>`. **The Wi-Fi names come from the logs themselves:** every Wi-Fi log line marks its network as
  `ssid="<name>"` (`ssidTag` of `lib/network/wifi-parse.js`; `loggedSsids` also reads the two connect lines of older logs), and each
  name found is hidden wherever it appears — an nmcli error line quoting it too (a name shorter than 3 characters only inside its
  mark). Device and network names are **one list, longest first** (a device "Mihi" replaced first left the rest of the
  network "Mihi's Home" in the report, review 2026-12-09). **Not hidden:** game names and folder names outside the home folder in log lines — the README asks the user to look it through.
- `bug-report-zip.js` — a minimal zip writer (deflate, UTF-8 names, `zlib.crc32`, no ZIP64); the tests read it back with
  `lib/launchers/shared/zip-reader.js` and the system `unzip -t`.

The Log view's □ export (`exportLog`, one text file, not redacted) stays for a quick look.

## Host dependencies

- **Self-test** (`lib/host-deps/selftest.js`): required commands `pactl`, `kscreen-doctor` (not on
  GNOME — `requiredCommands(desktop)`), `bluetoothctl`, `flatpak`, `git`. `cec-ctl` is deliberately
  excluded (`cecAvailable()` handles it; most GPUs have no CEC). Only the missing ones are logged at
  startup; Diagnostics shows the full list; `invalidate()` drops the cache after an install. **A missing one is also a startup toast**
  (2026-12-08, user decision): `renderer/home/host-commands-toast.js` asks `get-selftest` once the setup is done (the wizard's Done step
  reports them itself) and shows one error toast after the startup splash — "MISSING SYSTEM COMMAND: … — install it in Settings →
  System → Diagnostics" — on every start while one is missing.
  **It looks commands up with an external `which`** (as do launcher detection, `cecAvailable()`, the "Do not disturb" and
  the zstd check): without `which` every command looks missing. A minimal Fedora has none (found by the
  [install smoke test](testing.md#install-smoke-test-in-containers), 2026-12-05), so `install.sh` requires it
  (`which`; Debian: `debianutils`). The same for **`ps`** (running-program detection, `lib/launch/running.js`) and `pgrep` / `pkill`
  (`bin/` scripts): procps is missing from a minimal Fedora too (smoke test, 2026-12-07) → required (`procps-ng`; Debian: `procps`).
- **In-app install of the missing ones** (`lib/host-deps/host-packages.js`): `PACKAGE_MAP`
  (fedora/arch/debian) is a **mirror of `install.sh` `pkg_for()`** (except node/npm/curl/xz —
  `test/contracts/host-packages-mirror.test.js`). Installs with `pkcon -y install` (PackageKit,
  distro-independent), falling back to `pkexec apt-get|dnf|pacman`. Success is judged by a fresh
  self-test, not the exit code; one run at a time; while it runs the foreground guard is paused so it
  does not steal focus from the polkit password dialog. The password dialog asks for keyboard input,
  which a controller cannot provide — the first install path remains `install.sh`.
- `lib/system-power.js`: poweroff / reboot / suspend whitelist via **`systemctl --no-ask-password`**
  (not `loginctl`), plus the session-only sleep timer. The timer lives in the factory closure, not in
  the config, on purpose: a timer that arms itself at startup would be wrong on a kiosk. It checks the WALL clock every 15 s (a
  suspend stops the monotonic clock, so a `setTimeout` fired its remaining minutes after a resume and suspended again); a deadline
  slept through ends the timer without a suspend. Every end pushes `sleep-timer-changed`.
- `lib/startup/gpu-fallback.js`, `lib/startup/safe-mode.js`: see above. `lib/evdev/evdev-pads.js`, `lib/bluetooth/`,
  `lib/network/`: see [devices.md](devices.md).
