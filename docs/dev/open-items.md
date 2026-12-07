# Open items

The single live list of what is deferred, undecided or waiting for a machine test. **Finished work and rejected ideas do
not belong here** — finished work lives in the topic pages, rejected ideas in [history.md](history.md#deliberately-rejected-do-not-re-add).
Last reconciled: 2026-12-06.

## Contents

- [Waiting for a machine test](#waiting-for-a-machine-test)
- [Deferred features](#deferred-features)
- [Decisions still open](#decisions-still-open)
- [Known, accepted limits](#known-accepted-limits)

## Waiting for a machine test

Everything below is **implemented and passes `npm test`**; the agent sandbox has no GUI/hardware
(`ELECTRON_RUN_AS_NODE=1` runs `npm start` headless), so a person has to try it from a normal terminal.
The 2026-10-29 manual round (Debian 13 GNOME/X11, Fedora 44 KDE/Wayland, Nobara 44 KDE) found no errors and cleared every other row.

| Area | What to try |
|---|---|
| **Fresh install** | `get-launchers-launcher.sh` (the `curl … \| bash` one-liner) on a fresh machine / VM once the public repo is public, without the private-repo `LAUNCHERS_LAUNCHER_REPO=git@…` workaround. The packages / Node / `npm test` part is covered by the [install smoke test](testing.md#install-smoke-test-in-containers) (2026-12-05); what remains is the bootstrap clone, the auto-start chain and the first GUI start |
| **Hidden window during the startup switch** | Built 2026-12-05 ([output-tv.md](output-tv.md#the-window-during-the-startup-switch)): with a startup monitor that differs from the desktop (TV mode, the other monitors turned off), start the launcher a few times from the desktop — the picture must come on the startup monitor every time, fullscreen, the splash from its first frame; the `[startup]` log line shows `windowCreated` before `outputsApplied`. The 2026-09-24 "no picture" race was only ever seen here |
| **CEC power-on when switching to the TV** | Fixed 2026-12-05 ([output-tv.md](output-tv.md#cec)): with the TV in standby and the launcher on the desktop monitor, Settings → TV mode → *Startup display & audio* → ✕ on the TV's connector: the TV turns on and shows the "Keep this display?" bar; the log has `TV power-on over CEC: the TV reports "to-on"` / `"on"` (attempt 1/3 or a later one — a `reports nothing` row before it shows the first message was lost). The TV's speaker joins the open list's audio devices within ~2 s of appearing, without reopening the view |
| **Multi-disc games** | Built 2026-12-06 ([launchers/README.md](launchers/README.md#multi-disc-games)); unit tests + the machine's DuckStation scan in Node (Metal Gear Solid and Driver 2 each one row). On the machine: launch Metal Gear Solid from the Games panel, in DuckStation's pause menu *Change Disc* → disc 2 is offered (its disc-set list, no playlist); play disc 2 a little, quit — the next launch starts disc 2 and the details' playtime counts both discs. An `.m3u` next to the discs: one row, launching the playlist |
| **Colour schemes** | Built 2026-12-06 ([renderer/sidebar.md](renderer/sidebar.md#color-schemes)); checked on offscreen renders only. Settings → Appearance → Colour scheme: ◀▶ on the row through all five on the real TV / monitor (the hardware-GPU colour path, see the colour-management note in [platforms.md](platforms.md)); OLED black really black on an OLED panel; light: readable everywhere (the Games panel, game details, the keyboard, a toast, the system menu, the TV-exit bar); the scheme stays after a restart |
| **On-screen keyboard layout** | Built 2026-12-06 ([renderer/input.md](renderer/input.md#on-screen-keyboard)); e2e + offscreen renders. On the machine: a fresh setup wizard (Settings → System → Setup wizard) — the Keyboard step's preview follows ▲▼, ✕ on QWERTZ moves on; then the Games panel search, a Wi-Fi password and a launcher name type on QWERTZ (▲▼ between the staggered rows lands on a sensible key); Settings → Appearance → Keyboard layout back to ABC; the choice stays after a restart |
| **GNOME with a TV** | after CEC power-on's hotplug, Mutter must not restore the stored desktop layout; the same on GNOME **Wayland** (no window move there) |
| **Steam env wrapper** | A Steam game's details view → "Steam launch option" ✕ (the row then says "on the clipboard", the line shows under it; `wl-paste` gives that line — the clipboard copy through `wl-copy`, after Electron's write was found dropped) → paste into Steam → Properties → Launch options; launch it from the launcher: a Proton switch (e.g. `log` → `~/steam-<appid>.log`), MangoHud, and frame generation + the FPS cap all reach it (**verified 2026-12-03 on Battletoads, launched from the launcher** — still open: a launch from Steam itself after a setting change, and the badges after the game closes). Started from Steam itself too, after a setting change. The cover badges appear after the first launch (Steam writes `localconfig.vdf` then). **Flatpak Steam**: the wrapper is not visible in its sandbox — needs a machine with it; the row says "not supported" for now. See [proton.md](proton.md#steam-games) |
| **MangoHud on an OpenGL Steam game** | **Verified 2026-12-03** with the plain wrapper line, launched from the launcher: Brotato (OpenGL) and Battletoads (DXVK) both show the overlay. Open: the shim for native spawned launches (an OpenGL emulator). **Built 2026-12-03, machine test pending:** the FPS cap for Zink games with frame generation (MangoHud `fps_limit` = base × multiplier, hidden overlay when MangoHud is off — [frame-gen.md](frame-gen.md#known-limits)). See [mangohud.md](mangohud.md#known-limits) |
| **Frame generation setup wizard** | Settings → Games → Frame generation on a machine without lsfg-vk: step 1 installs 2.0.0 into `~/.local` (and removes a 1.x rpm via the polkit dialog — the launcher must come back after it); step 2 opens Lossless Scaling in Steam Big Picture — after choosing the "lsfg-vk" beta, back in the launcher △ shows the step done; step 3 sets PCSX2/Dolphin/PPSSPP/RetroArch to Vulkan (emulator closed; the backup file appears) and the game then runs with generated frames; the duck badge shows on the covers; see [frame-gen.md](frame-gen.md#the-setup-wizard) |
| **RecompLauncher** | Settings → Launchers → RecompLauncher (not installed): ✕ opens the folder picker → pick the downloaded AppImage → the card starts its Big Picture mode; install a recomp in it and view it there once (that caches the cover), then the Games panel's RECOMP chip lists it with its cover; launching it hides the launcher, the game starts (first a setup / cloud-save question in RecompLauncher's controller UI, if any), and the launcher returns only when the game is closed; playtime/"recently played" follow its own `library.json`; see [launchers/recomplauncher.md](launchers/recomplauncher.md) |
| **Frame generation in RecompLauncher games** | Built 2026-12-06 ([frame-gen.md](frame-gen.md#recomps-recomplauncher)); **verified that day:** HeyListen ran with 2× (lsfg-vk in its `game-output` log, doubled FPS). Still to try: (1) TotK Recomp, which RecompLauncher now wants to set up first — its details row says "RecompLauncher asks for the game files first — on from the next launch", launching shows the same toast, the launcher log has `without its per-game env …, reason: setup`, and a game started from that setup page runs WITHOUT generated frames; after the setup in RecompLauncher, the next launch gets 2×. (2) Leave a frame-generated RecompLauncher open (start a game, then quit only the game from its window, or let it sit on a page), launch HeyListen with frame generation off from the launcher: the "already running" toast comes, the same game again restarts RecompLauncher. (3) Whether a recomp slows down when base fps × multiplier is over the refresh rate (no warning is shown for now) |
| **Proton switches (Heroic)** | Settings → Games → Proton, or a Heroic game's details → Proton: turn on Wayland / HDR / FSR4 for a GE-Proton game and launch it (a running Heroic asks to be closed); the env arrival and Wayland are verified (2026-12-03); still to see: HDR output with KDE HDR on, and FSR4 + its indicator in a game **with FSR 3.1 turned on in its graphics settings** (none of the installed Heroic games has it); XeSS, PipeWire audio, the two Sony-pad switches (DS5 → DS4, XInput) and the troubleshooting ones (the log file appears in Heroic's data folder; WineD3D; NTSync off) once each; see [proton.md](proton.md) |
| **Proton value rows** | A GE-Proton game's details → Proton: the Wayland monitor row lists the active outputs (✕ steps automatic → each → automatic); with Wayland on and a non-primary monitor picked, the game opens there (`WAYLANDDRV_PRIMARY_MONITOR` in Heroic's `launch.log` / GE's log). The FSR4 version row lists 4.1.1 / 4.0.0 (GE's cached manifest); with 4.0.0 picked, protonfixes logs that version and `amdxcffx64.dll` 4.0.0 lands in `system32`. Also once: a picked monitor unplugged → the row says "not connected", and the launch still works; see [proton.md](proton.md#value-rows) |
| **Emulator screenshots (own folders only)** | Built 2026-12-04 from the emulators' sources; every screenshot folder on the machine was still empty. Take a screenshot in-game in RetroArch (F8), PCSX2 (F8), DuckStation (F10), PPSSPP, Dolphin, RPCS3 and Ryujinx, then open the game in the sidebar's games view: the row shows exactly that game's captures, newest first, and ✕ zooms them; another game's captures never appear; a Ryujinx game shows no nlib picture any more. See [games-panel.md](games-panel.md#details-view) |
| **melonDS without the kill-watch** | Removed 2026-12-04: start a DS game from the Games panel — the launcher now hides like for any emulator (no launcher window left under melonDS); PS alone does nothing (melonDS may react to it itself); holding PS + Select for 2 s closes melonDS (flatpak and, if available, native) and the launcher comes back without a "failed launch" toast; with Settings → Controllers → force close turned off the combo does nothing. See [launching.md](launching.md#force-close-combo-ps--select) |
| **RetroArch duplicates / versions** | Built 2026-12-05 (unit tests + the real playlists in Node: 15 688 → 9 808 → ~7 300 entries). With a real pad: the RetroArch tile shows the collapsed count; Games → RetroArch → SNES lists one *Aladdin (USA)*; its details (□) show *Versions (7) ▸* → ✕ on *Aladdin (Europe)* switches the card (title, ROM path), Launch starts that file; pin it → after reopening the panel the list shows the Europe version; the RetroArch card menu's *One entry per game* off → every version listed, the tile count grows. See [launchers/retroarch.md](launchers/retroarch.md#duplicates-and-variants) |
| **RetroArch details from its own database** | Built 2026-12-05 (unit tests + the machine's real playlists and `.rdb` files in Node: SNES 98%, Mega Drive 97%, NES 72% with a genre). In the running launcher: after the startup warmup the log shows `[retroarch-meta] <System>: … games indexed` once per system (not again on the next start); Games → RetroArch → SNES → *Secret of Mana (USA)* details show Developer *Square*, Genre *Role-playing (RPG)*, Released *1993*, Max. players *3*; a PlayStation game shows its description; switching to another version (Versions ▸) shows that version's facts. See [launchers/retroarch.md](launchers/retroarch.md#details-metadata) |
| **PS1 covers from the libretro mirror** | Built 2026-12-05 (unit tests + the machine's DuckStation scan in Node: 86 of 95 games find a mirror boxart by the gamedb's `saveName`; three real downloads incl. a symlinked `(Disc 2)` cover). With covers on (Settings → Games): DuckStation's grid fills in; the 76 `.pbp` games show their gamedb names (no file names) and their playtime; the launcher log has no `DuckStation: gamedb.yaml not found` line; RetroArch covers arrive for not-yet-downloaded games. RetroArch itself still has to scan the new PS1 folder (RetroArch → Import Content) before it lists them. |
| **Games panel filters (△)** | Built 2026-12-06 (unit tests, the renderer smoke run, the facts built from the machine's real libraries in Node). With a real pad in the Games panel: △ opens *Filters* — Platform ◀▶ lists only the platforms with games (+ counts), *SNES* turns ALL into the SNES ROMs + nothing else, the bar under the chips says what is filtered; *Players 2+* keeps Mario Kart-like games, *Not played yet* drops what was ever started (from Steam / Heroic / RetroArch's runtime logs or the launcher itself); the chip counts follow; ○ and reopening keep the filter, a launcher restart clears it; in a RetroArch system's list △ shows no platform row. After the first startup with the network switch on, the Steam games get genres / players within a few minutes (the store prefetch, `STEAM_STORE_PREFETCH_GAP_MS`) — **with the panel left open meanwhile** (the `game-facets-changed` push, 2026-12-06): *Players 2+* then lists the split-screen Steam games without reopening. See [games-panel.md](games-panel.md#filters-platform-genre-players-not-played-yet) |
| **PS1 / PS2 / PSP details + filter data** | Built 2026-12-06 (unit tests + the machine's real DuckStation gamedb and RetroArch databases in Node: DuckStation 90 of 92 games with genre + players, PPSSPP 39 of 51 with details, PCSX2 1 of 1). In the running launcher: after the startup warmup the log shows `[rdb-meta] ppsspp: … games indexed` (and `pcsx2`) once — not again on the next start; a DuckStation game's details show Developer / Genre / Released / Max. players; the Games panel's △ *Genre* and *Players* count the PS1 / PS2 / PSP games too. See [games-panel.md](games-panel.md#details-view) |
| **Game collections** | Built 2026-12-04 (offscreen e2e only). With a real pad: a game's details (□) → *Collections* → ✕ on "＋ New collection", type a name → the game is in it, the new menu row appears right after Games and shows the game in its strip; ✕ on the row in the checklist takes it out again; the Games panel shows the collection's chip (L2/R2) while it holds a game; "＋ Custom section" → *Content: Games* makes an empty one, □ on its menu row renames / deletes it; with many collections the menu scrolls with the focus. See [games-panel.md](games-panel.md#game-collections) |
| **Favorites manual order** | Built 2026-12-05 (unit tests + the renderer smoke run). With a real pad on the sidebar's Favorites strip: hold □ on a game (~0.5 s) → the tile gets a `◀ Move ▶` tag, the others dim, and the hint row shows only Move / Drop / Cancel; ◀▶ moves it (a held direction repeats and stops at the ends); ✕ puts it down — the order stays after a restart; ○ instead puts it back where it was; a short □ still opens the details (on release); L2/R2 do nothing while moving. An individually hidden favorite keeps its slot: shown again (Games panel □ filter → hidden games), it reappears where it was. See [renderer/sidebar.md](renderer/sidebar.md#favorites-order) |
| **Bluetooth PIN pairing** | Built 2026-12-05 (unit tests + a live session against a non-existent MAC: agent registered, `pair`, "not available" → `scan on`, clean exit). With a real device in pairing mode, Settings → Controllers / Bluetooth audio → *Search for a new device* → ✕ on it: a Just Works pad / headset still pairs with no question; a **legacy PIN device** (an old headset) opens the keyboard prefilled `0000` → OK pairs it; a wrong PIN → "pairing failed", ○ on the keyboard → "pairing cancelled"; a device with a display (a phone) shows the 6-digit code → ✕ only if it matches. KDE's own pairing dialog must not pop up meanwhile. See [devices.md](devices.md#pin-pairing) |
| **Dolphin / Ryujinx / Cemu own playtime** | Built 2026-12-05 (unit tests + the machine's real `TimePlayed.ini`, Ryujinx `metadata.json` files and Cemu `PlayStats.dat` read in Node). In the running launcher: TotK's details show ~4 h 03 min "by Ryujinx" (the launcher measured 2 h 29 min); a Dolphin game's details show Dolphin's playtime; start a Ryujinx game from Ryujinx's own window, close it, and within ~30 s it is on the sidebar's Games strip; a Ryujinx game without a title id in its file name still shows up there after a launch from the launcher. See [ryujinx.md](launchers/ryujinx.md#own-playtime-bookkeeping), [cemu.md](launchers/cemu.md#own-playtime-bookkeeping) |
| **Screenshot as cover / background** | Built 2026-12-05 (unit tests + offscreen e2e). With a real pad on the sidebar's Games strip, a game with screenshots (an emulator's own captures, or Steam's): ▶ past the buttons → ✕ on a thumbnail → **□** = "COVER SET": the tile's cover changes on the strip and in the Games panel at once; **△** = "BACKGROUND SET": the selected game's wide picture / backdrop changes behind the viewer; △ on another screenshot replaces it **without a restart** (the `?v=N` URL bump — the old picture must not stay). The game's details show the background's path and *Remove the manual background* puts the launcher's own art back. A BMP screenshot shows no □ / △ chips. See [games-panel.md](games-panel.md#covers) |
| **Cover badges (Proton / overlay / duck)** | Turn on a Proton switch and the overlay for a Heroic game: its cover in the sidebar strip and the Games panel shows Proton's logo, MangoHud's icon and (with frame generation) the duck in one row; Proton's logo is cropped clean (no "PROTON" text edge); flipping the overlay default in Settings adds / removes the badge on every eligible cover; see [games-panel.md](games-panel.md#cover-badges) |
| **Emulator setup** | Built 2026-12-06 (unit tests + offscreen e2e; the BIOS recognition, the PS2 ROMVER, the seed keys and RetroArch's `--scan` checked against the machine's real files / binaries). On a fresh machine: the wizard with DuckStation + PCSX2 + RetroArch chosen but not installed → the game folder step offers `~/ROMs` → the *Done* step's □ installs the three in ONE transaction (the progress % rises, then the success toast) → after finishing, the subfolders exist, the flatpaks see the folder (Settings → Launchers → ROM folder permissions), the BIOS files of the BIOS folder are in DuckStation's / PCSX2's / RetroArch's folders; the first DuckStation / PCSX2 launch starts fullscreen with the pad as player 1 and Select + Start opens its menu; Settings → Games → Emulator setup's checklist; see [emu-setup.md](emu-setup.md#known-limits) |
| **Duplicate ROM tool (`rom-dedupe`)** | Built 2026-12-06 (unit tests + a report-only run on the machine's real playlists: 5 804 surplus copies, 4.7 GB, 2.5 min over NFS). From a normal terminal: `npm run rom-dedupe -- --list` → spot-check a few keep / move pairs (a mirrored folder such as `fds/gamegear` goes as a whole, a copy with a `.srm` stays); close RetroArch → `--move <folder outside the ROM folders, on the same NFS export>` → the files appear under `run-<date>/`, RetroArch's lists show no missing entries, the launcher's RetroArch tile count stays the same (it already collapsed the copies — restart the launcher or wait 10 min for its list cache); `--restore <run>` brings files and entries back. See [launchers/retroarch.md](launchers/retroarch.md#removing-duplicate-files) |
| **UI sounds after a silence** | Built 2026-12-06 (unit tests + the real `renderer/feedback.js` in a hidden Electron window: the context suspends 4 s after the last sound, PipeWire corks the stream and drops it ~5 s later, the next sound resumes it). By ear, with the menu sounds on: leave the home screen alone for ~10 s, then press ▼ — the first blip must still sound (a few ms later is fine, cut off or missing is not); fast scrolling right after must not drop blips. While a game runs, the KDE volume mixer shows no "Electron" stream. See [renderer/overview.md](renderer/overview.md#navigation-feedback) |
| **Fault-tolerant in-app install** | Built 2026-12-06 (unit tests; flatpak's output read from the 1.18.4 source, not run on the machine). Settings → Launchers → a not-installed catalog emulator → Install: the bar moves with a % (with `--noninteractive` it sat at 0 until the end). Pull the network mid-download → after one automatic retry "Cannot reach Flathub" with flatpak's line under it; with the network back, **Try again** finishes it. The wizard's □ with two emulators, the network pulled during the second → the toast and the Done step name the installed one and the failed one, and a second □ installs only the missing one. See [launchers/README.md](launchers/README.md#in-app-install) |
| **Sleeping NAS at launch** | Built 2026-12-06: with the NAS off (or unplugged), launch a ROM from `/mnt/…` — the launcher stays responsive (the menus move, toasts come), and after ~12 s "The game's folder is not responding (/mnt/…)" releases the loading screen; with the NAS back the same launch works. See [launching.md](launching.md#failed-launches) |

## Deferred features

Deferred by user decision or because they need hardware/machine measurement. None has code.

- **"Not installed" on a launcher tile** (2026-12-06, deferred by the user to its own task): a launcher whose program was removed
  outside the launcher shows up only when it is launched (a toast). The tile could carry a badge from the install state read at startup,
  and the launcher menu an "Install from Flathub" row (the existing `install-flatpak`); a native / AppImage variant has nothing to
  install, only the badge + "Set the path".
- **Emulator setup, 2nd round** (2026-12-06): starting configs for Dolphin, Ryujinx, Cemu, PPSSPP and melonDS (the controller
  mapping — each emulator names its SDL fields differently, to be checked on the machine like the first two); RPCS3 (firmware install +
  a `ps3` folder); a launcher added after the game folder getting its permission without "Apply the game folder again". See
  [emu-setup.md](emu-setup.md#known-limits).

- **MangoHud, 2nd step** (user decision 2026-12-03): (1) show/hide the overlay **in game with a controller combo** — the evdev
  watcher (`lib/evdev-pads.js`, it already runs while a game is on for PS + Select) + `mangohudctl` with MangoHud's `control=`
  socket in `MANGOHUD_CONFIG`; to verify first: the socket from inside a flatpak sandbox, and which combo is free; (2) take the
  user's own `MangoHud.conf` over into the Custom layout once; (3) OpenGL renderers through the `mangohud` wrapper. See
  [mangohud.md](mangohud.md#known-limits).

- **OptiScaler for the PC games** (researched 2026-12-03, deferred by user decision; facts, risks and sources:
  [frame-gen.md](frame-gen.md#optiscaler-research-not-built)). Proposed order: (0) ~~`PROTON_FSR4_UPGRADE=1` as a per-game Heroic
  env~~ — done as the Proton switches ([proton.md](proton.md)); (1) OptiScaler for **Heroic** games, per game:
  a pinned release + sha256 under `~/.local/share/launchers-launcher/optiscaler/<ver>`, deployed next to the main exe with a manifest
  + backups and an exact restore, `WINEDLLOVERRIDES` through the Heroic env, `OptiScaler.ini` written from presets in a details-view
  row (*FSR4 only* / *FSR4 + frame generation* / *off*), an anti-cheat warning; new `lib/optiscaler/` (install, deploy plan, ini, store)
  + `lib/ipc/optiscaler-ipc.js` + `renderer/games-panel/games-panel-upscaler.js` + `docs/dev/optiscaler.md`; (2) **Steam** only after a
  machine test. **To measure on the machine first:** does a `dxgi.dll` in the game folder load under Proton without
  `WINEDLLOVERRIDES` (Proton already loads DXVK's `dxgi` as native)? Where does `amdxcffx64.dll` come from under GE-Proton 11?
  **Decisions open:** Heroic first, Steam later? OptiScaler and lsfg-vk mutually exclusive per game? Only the stable 0.9.5, or a v10
  nightly switch too? Anti-cheat: warning only, or a block list?

- **Hardware brightness (DDC/CI via `ddcutil`)**: the software dim + night mode exist; DDC does not answer reliably on the
  author's monitors under Wayland. If `ddcutil detect` sees a monitor, an isolated optional code branch.
- **General controller B/C/D**: the Nintendo physical A/B swap, a remap sub-view, a non-standard-mapping fallback +
  "press the confirm button" calibration — all need a real Switch Pro / 8BitDo / generic pad. Today `classifyController`
  never returns `nintendo` and the confirm/back branch is fixed at `buttons[0]`/`[1]`.
  Design notes for when a Nintendo pad is at hand: `classifyController` would gain `nintendo` (vendor `057e`, or a `pad.id` containing `pro controller` /
  `8bitdo` / `switch` / `joycon`); the confirm/back branch of `pollGamepad` would go through a `resolveNavButton(gp, 'confirm'|'back')` layer (playstation/xbox/generic:
  `buttons[0]`/`[1]`; nintendo: the *measured* mapping, expected swapped but unverified — Chromium's standard mapping on those pads often puts the physical B on
  `buttons[0]`); only the confirm/back/menu branches are affected, not the volume buttons. A pad whose `pad.mapping === ""` (old/cheap) has an unpredictable `buttons[]`
  order and today is practically unusable; a "press the button you want as *confirm*" calibration plus a global `controllerMap` would address that.
  Also unverified: that Start really reads `buttons[9]` on every pad (confirmed by the W3C mapping on a DualSense, not measured on PS5/Xbox/generic).
- **Fresher game lists** (deferred by user decision 2026-12-05; today: the 10-minute TTL + warm-up, see
  [games-panel.md](games-panel.md#warm-up-and-caches)). (1) **Stale-while-revalidate** in `createTtlCache`: an expired entry
  returns the old list at once, refreshes in the background and pushes the changed source to the open panel (pattern: the
  derived-recent SWR in `lib/recent/usage.js`); the cost is a list changing under the cursor (focus / scroll kept by key) and a
  changed cache contract. The gain is small: a full cold warm-up was ~250 ms in the log (2026-12-05). A cheaper variant if needed:
  a non-invalidating `gamesWarmup.run()` when the screensaver ends. (2) **`fs.watch` on the library manifests** (Steam
  `appmanifest_*.acf`, Heroic `installed.json`) for a download that finishes while the launcher is in front; not on ROM folders —
  inotify misses writes from another machine on NFS, and a recursive watch of a large ROM tree is costly.
- **Phone / web remote** (text entry + D-pad → state/QR/PWA → launch from the list; three rounds planned). First step: a
  10-minute trial of **KDE Connect's** remote keyboard under Wayland — if it types into the launcher, the "text into search"
  need is solved with no code. Principles if built: off by default, PIN/token pairing, LAN-only bind, whitelisted actions, typed
  text never logged. Open questions: pairing (PIN/QR), port, first-round content, `firewalld`.
- **Long-term ideas**: new sources (Xemu, Vita3K — `param-sfo.js` is ready —, mGBA, itch.io [SQLite → needs a CLI read, the
  zero-SQLite rule], Bottles `bottles-cli list programs`, non-Steam shortcuts [the CRC32-based appid needs measuring]),
  RetroAchievements summary (a read integration with an API key; a new network dependency → a `coverDownload`-like switch),
  a second-monitor info window (a second `BrowserWindow`: clock, now playing, playtime, battery; `keepOtherMonitors` exists).
  A new source follows [launchers/README.md](launchers/README.md#adding-an-emulator).
- **Steam launch v2**: `steam -silent`, the launcher stays in front until the *game's* window appears, a "game running" watcher
  from `~/.steam/registry.vdf` `RunningAppID` (must be measured under Proton first), an optional `steam -shutdown` after
  the game (could interrupt a downloading second game). Only if today's Big Picture transition proves annoying.
- **A "stable" update channel**: the CI is done (`.github/workflows/ci.yml`: unit + contract tests and the headless e2e smoke,
  green on the public repository — [testing.md](testing.md#ci-github-actions)). Still open: a `stable` branch for self-update (clone `--branch stable`, promote with
  `git push origin main:stable`; guards against functional errors that rollback does not catch). The public repository
  gets one commit per release, so its `main` is already release-only — the `stable` branch would only matter for a machine
  that updates from the development repository.
- **Release / distribution**: the first public release is `v1.1.0` (`CHANGELOG.md` `[1.1.0] - 2026-10-29`), followed by `v1.1.1`
  (2026-11-02); there is no separate `v1.0.0` tag — the public repo gets one squash commit per release, `tools/publish-public.sh <version>`.
  The public repo is public (checked 2026-12-04: its Actions runs are readable without signing in). **While a release is being prepared the topmost
  CHANGELOG section must be a non-empty one** (the "What's new" panel shows the first `##` section): add `## [Unreleased]` only
  together with its first item. An **AppImage**
  (`electron-builder`) conflicts with the "git clone + self-update + repo-run BT trigger and watcher" model (read-only squashfs,
  moving mount path); `install.sh` is the real path.
- **PS + Select: let a wrapping launcher book the session** (found 2026-12-05): the force close sends SIGTERM to the whole tree at
  once, so RecompLauncher (`--play` waits for the game) dies with the game and never writes `played_secs` / `last_played` — its
  playtime in the details stays short (HeyListen: 2:03 by RecompLauncher, 2:51 by our `usage`), and the details prefer the
  native value. The recent strip is already covered (`withOwnLaunchTimes`, [games-panel.md](games-panel.md#recently-played-and-favorites)).
  Idea: SIGTERM the leaves (the game) first, the parents only when they have not exited by themselves after a short wait — it
  changes the force close of every launcher (Heroic `--no-gui` books its playtime the same way), so a machine test with a pad on
  several launchers is needed first ([launching.md](launching.md#force-close-combo-ps--select)).
- **Heroic-GUI-launched games in "recently played"** (the sidebar's games view): Heroic keeps no easily readable "last played"
  file (playtime is in an Electron leveldb); Heroic stays stored-recent (only games started from the launcher). Accepted.
- **Custom (hand-added) launchers have no game-level launch** except through a custom ROM source ([launchers/README.md](launchers/README.md#custom-rom-folders)).

## Decisions still open

None are blocking. The most recent decisions are recorded where the feature lives (e.g. flatpak ROM access = "show, then
grant on confirmation" → [launchers/README.md](launchers/README.md#flatpak-access-to-rom-folders)).

## Known, accepted limits

- Window activation/moving on GNOME (see [platforms.md](platforms.md)); WPA-Enterprise Wi-Fi.
- With `keepOtherMonitors: true`, a crash-restart during TV mode with 2+ active monitors may record the TV layout as the
  desktop snapshot ([output-tv.md](output-tv.md#leaving-tv-mode)).
- Steam's "Exit Big Picture" leaves `steam.pid` alive, so the launcher returns only when Steam is fully closed.
- `.chd` (PS1 and PS2), GC/Wii `.wad`: file-name titles only, no serial/cover — a CHD's CD/DVD hunks need LZMA / FLAC
  decoders Node does not have ([pcsx2.md](launchers/pcsx2.md)). A PS1 disc booting `PSX.EXE` (no `SYSTEM.CNF`) has no
  serial either ([duckstation.md](launchers/duckstation.md)). A PSP homebrew `.pbp` has its title + icon but a path-hash
  id. (Read since 2026-12-05: PS1 `.pbp` packages, Dolphin `.rvz`/`.wia`/`.gcz`/`.ciso`, PS2 `.cue`/`.mdf`/`.nrg`/`.cso`/
  `.zso`, a `.cue` naming a missing bin.)
- The Games panel filters ([games-panel.md](games-panel.md#filters-platform-genre-players-not-played-yet)): every Lutris game is
  "PC" (its emulator runners too); Epic games have no genre / player data (Heroic's Epic cache has none); the custom ROM-folder sources
  have no facts at all (they only pass "not played yet"); PCSX2 / PPSSPP games get genre / players only from RetroArch's databases
  (none on the machine → none), and the PSP database almost never has a player count.
- A half-finished `npm install` during a self-update can leave `node_modules` uncertain until the next start.
- Steam's offline description / genres come only from the client's caches (or the store API with the switch); an Epic game's
  genres / year only when its Heroic page was opened once (Heroic's gamesdb cache —
  [games-panel.md](games-panel.md#details-view)). GOG and Amazon have them offline since 2026-12-05.
- No screenshots for Cemu (one shared folder, no game in the file name) and melonDS (no screenshot feature).
- Own playtime: Dolphin's `TimePlayed.ini` has no timestamp (its "recently played" stays our launch-time list); Cemu counts
  whole minutes and knows only the DAY of the last play; a Ryujinx game with a `p:` id (no title id in the file name / NFO)
  has no own bookkeeping. The Games panel's *recent* / *playtime* sort still uses the launcher's own measurement only.
