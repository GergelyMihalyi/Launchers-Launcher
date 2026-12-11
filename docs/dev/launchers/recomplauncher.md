# RecompLauncher (native PC recomps)

`lib/launchers/recomplauncher-library.js`. Not an emulator: [RecompLauncher](https://github.com/elripalda/RecompLauncher) (Rust/Tauri,
GPL-3, recomplauncher.com) installs and updates native PC recomps of console games (Zelda 64: Recompiled, Sonic Unleashed Recompiled, …)
from their developers' GitHub releases. Here it is a launcher card (`category: launcher`) AND a Games-panel source (registry row
`recomplauncher`, chip `RECOMP`). Recent + playtime: **derived** from its `library.json` — **⚠️ which it writes only when the game
exits**: a PS + Select force close stops RecompLauncher with the game, so that session's `last_played` / `played_secs` are never
booked (measured 2026-12-05). The recent strip uses our own launch time as the floor (`withOwnLaunchTimes`,
[games-panel.md](../games-panel.md#recently-played-and-favorites)); its playtime stays short (open item). Covers: **its own picture cache**, else
downloaded from its catalog's address (`networkCover`). Details text + hero + logo: its catalog (`docs/dev/games-panel.md#details-view`).
Facts below were read from its source (`src-tauri/src/{lib,library,games,catalog,media,art}.rs`, 0.90/0.95 beta, 2026-12); not yet run on
the machine.

- **Data root** (`recomplauncherDataRoot()` = `appDataRoot(RECOMPLAUNCHER_FLATPAK_ID, 'com.recomplauncher.app')`): the folder is named
  after its Tauri identifier in every variant — native `~/.local/share/com.recomplauncher.app`, flatpak
  `~/.var/app/com.recomplauncher.RecompLauncher/data/com.recomplauncher.app`. (A "portable" install keeps it beside the program; not
  supported here.)
- **Installed list:** `library.json` `installed` = `{ <id>: { name, path, played_secs, last_played (Unix s), games, cover_file, … } }` —
  no folder walk, read sync through the module's TTL cache (small file). A recomp that carries several games (a series in one install)
  has game ids `<recomp>--<game>` (`games::SEP`); the game list comes from its developer's `recomplauncher.json` or the catalog entry's
  `games`. We use the catalog's: **2+ games → one row per game** (playtime from the entry's `games[<game>]`), otherwise one row.
- **Names + covers:** the on-disk catalog copy `cache/pc-catalog.json` (~10 MB, parsed once per mtime/size; only id/name/cover/hero/
  logo/games + the details' facts kept — `catalogEntryFor(root, recompId)` resolves a `<recomp>--<game>` id too). Cover address = its
  `art_url(entry, "cover")`: `project_cover`, else `cover`, never `developer_avatar`. Order: the player's own cover (Customize)
  `cover_file` → RecompLauncher's picture cache `cache/img/<first 32 hex of sha256(url)>` (no extension — Chromium's `<img>` sniffs the
  format) → **our copy** `covers/recomplauncher/<recompId>.<ext>`. **⚠️ Its picture cache is no reliable source** (measured 2026-12-03):
  the catalog addresses carry a content hash (`pc-heylisten-cover-a9d06193.jpg`), a catalog refresh changes them, and RecompLauncher
  re-fetches a cover only when its UI shows it — after a refresh ~270 cached 400×600 covers matched no current address, and the two
  installed games had none. So a missing cover is downloaded from the catalog address (https only, 600×900 JPEG) by the registry's
  `networkCover` (`keyField: 'recompId'`, the Games panel's focus window) and the descriptor's `cover` (quick-launch bar + favorites) —
  `ensureRecomplauncherCovers`, **only with the `coverDownload` switch**. The hero/logo/icon addresses did match its cache.
- **Launch:** `--bigpicture --play <id>` THROUGH RecompLauncher (`recomplauncherGameArgs`, flatpak-shaped; `variantExecSpec` makes the
  native form; not added → native `recomplauncher`). Its `wait_for_play` hands the job to the running instance (or starts one) and
  **waits until the game's "playing" marker is gone** (up to 5 min for setup / cloud-save sync first) — so the spawned process lives as
  long as the game and our launcher comes back on `close`, as with Heroic `--no-gui`. Setup, cloud saves and playtime stay
  its job; `--bigpicture` puts any question before the game into its controller UI. The id is checked against its own link rule
  (`isRecompId`: letters, digits, `-`, `_`, no leading `-`). Registry `idLaunch` → descriptor `launch` id form
  (`lib/launch/emulator-game-launch.js` `launchIdEmulatorGame`, shared with RPCS3); no per-game launch options. **MangoHud and frame generation: yes**
  (registry `freshEnv`) — the env goes on the RecompLauncher process and it passes it on to the game; a running instance without it is
  closed on confirmation first, and for frame generation one with ANOTHER setting too — it hands every game its own env
  ([launching.md](../launching.md#recomplauncher-with-frame-generation-or-mangohud); MangoHud verified with TotK Recomp, 2026-12-03;
  frame generation verified 2026-12-06 in HeyListen: lsfg-vk loaded with the multiplier, [frame-gen.md](../frame-gen.md#recomps-recomplauncher)).
- **⚠️ Its window hands ITS env to every game started from it.** A game the player starts in RecompLauncher's own window (not through
  our launcher) gets the env of the launch that opened that window — our launcher never sees that launch, so it cannot ask (machine,
  2026-12-06: TotK launched with 2× stopped at its setup page, HeyListen played from that page ran with 2×). The instance started by a
  `--play` is meant to close itself when its game ends (`headless`, its source) — **on the machine it stayed running after every game**
  (0.95.0 beta 1, 2026-12-10), so we close it ourselves 10 s after the game unless the player keeps it open (the launcher menu's row;
  `setup` / a running game of it keeps it — [launching.md](../launching.md#closing-the-launcher-after-the-game)). Known limit,
  documented — the setup case is covered below.
- **"Playing" markers** (`lib/launchers/recomplauncher-playing.js` `recompGameRunning`): `<data root>/playing/<game folder>` while a game
  runs, touched every 20 s, removed at its end (BEFORE its playtime booking and save copy) — our `--play` waiter watches the same file.
  Fresh (< 60 s) = a game of it runs: then it is not closed after our game.
- **"Not set up" — launched without the env** (`lib/launchers/recomplauncher-setup.js` `recompNeedsSetup`, 2026-12-06): a recomp whose
  Easy Setup still asks for the player's files does not start on `--play`; RecompLauncher's trail says `Play <id>: not set up (copy)
  <the input's label>` and it shows its setup page — which would host the env (above). Its decision (`setup_state::of`, read in its
  source at v0.90.0 beta 70 and the 2026-12-05 `main`) is repeated only for the SURE case: the profile (the folder's own
  `recomplauncher.json` with format 1, else the catalog's `launcher` copy — `setupProfileOf`) has a required main input (its
  `main_input`: role `game` / `disc`, not shared, no `into` — so never "in place"), no old `game` block, and the `library.json` entry
  has no `set_up` mark, no `setup_inputs` pick for it, is not Skip Easy Setup (`mode: "own"`), has no `upgrade` / `files_in_place`.
  Anything else — a release kept as an AppImage (its embedded profile), its built-in profiles, one game of a series — is "not known" and
  launches as before. **The per-game `setup_done` field is NOT this** (it is about a release's own setup program; TotK had
  `setup_done: false` with no such program). Then the descriptor's `launch.envBlocked` → 'setup': `launchIdEmulatorGame` spawns with
  no env (the providers are not asked; log `without its per-game env …, reason: setup`), and `get-frame-gen` returns `envBlocked` →
  the details' frame generation row says "RecompLauncher asks for the game files first — on from the next launch", and so do a toast
  when it is switched on and one when the game is launched from the details. After the setup RecompLauncher marks `set_up` = the
  installed tag, so the next launch gets the env. **Why TotK hit it (2026-12-06):** its catalog entry (0.5.2) started carrying an
  Easy Setup profile (base game XCI/NSP, update NSP, `prod.keys`); the installed 0.5.1 was set up by its own installer
  (`totk-install.json`), which RecompLauncher does not count.
- **Install:** **not on Flathub yet** (its manifest exists with `com.recomplauncher.RecompLauncher`; 2026-12) — the catalog entry keeps
  that id as `flathubId` (so the day it lands nothing changes) plus `flathubPending`: a not-installed row in Settings → Launchers then
  opens the manual-path flow (pick the downloaded AppImage) instead of the Flathub installer. Native: the `.deb` / Arch package install
  `/usr/bin/recomplauncher` (`nativeCmd`); the AppImage (the only Fedora option) via `launcherPaths` (the picker makes the downloaded, non-executable file `u+x`), or put on `PATH` as
  `recomplauncher`. It updates its AppImage itself; the flatpak would update through `app-updates`. **When it lands on Flathub:** delete
  `flathubPending` from the catalog entry.
- **Saves** (the save backup's `recomplauncher` source, `lib/saves/recomplauncher-saves.js`; 2026-12-05): **each game says where it
  saves**, there is no common folder. Read as its `saves.rs` `spots` does, per installed game of `library.json`, on both variants:
  the developer's `recomplauncher.json` in the game's folder (`saves` + its games' `saves`; else the catalog's copy of it, `launcher`,
  plus the catalog's own `saves` — kept by `readCatalogIndex`), the player's picks (`save_place`, `save_override`,
  `more_save_places`) — all of them, as a union (a backup may hold one place too many, never one too few) — plus our
  `KNOWN_RECOMP_SAVES` for a recomp that names none. **The templates as its `profile::fill` on Linux:** `{install}` = the game's
  `path`, `{data}` = `<path>/recompdata`, `{local}` = `{appdata}` = the data home (`~/.local/share`; flatpak
  `~/.var/app/<id>/data`), `{config}` = the config home, `{documents}` = `XDG_DOCUMENTS_DIR` (`user-dirs.dirs`), `{home}`. Skipped:
  any other placeholder (`{input:game}`), relative paths, `..`, a Windows (Proton) game's Windows places (its prefix is not known
  here), the whole game folder (GBs), anything holding a whole base folder; a whole `{data}` goes without its caches (its
  `NOT_SAVE_DIRS`); a `*` in the last part is matched in its folder. **Verified on the machine:** HeyListen names
  `{local}/heylisten/save` → `~/.local/share/heylisten/save` (the player's own build, so its `{install}/HeyListen/...` places don't
  exist — RecompLauncher's own copy, `<library>/.backups/heylisten/saves/*.zip` `rlsave.json`, holds the same files); **TotK Recomp
  names nothing** (RecompLauncher backs it up neither) and keeps `profile/save/<uid>` beside its program + `profile/account.uid` (the
  save folder's name, byte-reversed — needed for a restore onto a new install); its `save-backup/` / `save-tx/` are left out.
  RecompLauncher's own copies (before every update + after a session, cloud saves with an account) stay its job. **Restore** writes
  only under `$HOME` (`safeRestoreMembers`): a Recomp library outside it is backed up but not restored.
