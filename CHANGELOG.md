# Changelog

Notable changes to this project. Format loosely follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning aims for
[SemVer](https://semver.org/spec/v2.0.0.html) but the project has had no external
users, so pre-1.0.0 history lives only in git.

The running version is shown in **Settings → System → Diagnostics** and comes
from `package.json`.

## [Unreleased]

## [2.0.0] - 2026-12-07

### Added

- **A new home screen — the sidebar layout:** a menu on the left and big tiles, like a games console.
  - **Games:** the recently played games of every launcher; the selected one gets a wide picture and the background takes its
    colours, with the description, genre and year, playtime, last session, and — for Steam games — achievements and screenshots.
    **△** opens the full details, the **All games** tile the Games panel.
  - **Launchers** (launchers + emulators) and **Multimedia** as tile grids with the game count; ✕ opens a small menu next to the tile
    (launch / its games / settings). **＋ Custom section** creates your own menu items.
  - ○ opens / closes the menu, L2 / R2 jump between the sections; the startup logo animation and the local fonts work offline too.
- **Game collections:** your own named game lists ("Couch co-op", "For the kids" …), each one its own item in the menu and a strip
  in the Games panel. Put a game in or take it out in its details (*Collections*); a new collection can be made there or with
  **＋ Custom section** (*Content: Games*). The menu now scrolls when it has more items than fit on the screen.
- **Launcher categories** (Launchers / Emulators / Multimedia / your own sections); the launcher menu is now the one place of every
  per-launcher setting (category, colour, native / flatpak variant, folder, ROM folder, order, remove).
- **New catalog entries:** Kodi, VLC, Spotify, Jellyfin Media Player, Plex HTPC and Moonlight.
- **Bug report package:** Settings → System → Diagnostics → *Save a bug report package* puts the log, the diagnostics and the
  filtered settings into one `.zip` in your home folder, with your home folder, computer name and Bluetooth addresses taken out — to
  attach to a GitHub issue.
- **Game details:** Steam achievements and screenshots from the Steam client's own files; the description, genre and release year
  from the Steam store (only with *Cover download* on, cached on disk); landscape art for GOG / Amazon games and RetroArch games.
- **Emulator game details:** the description and banner of Dolphin, Cemu, melonDS and RPCS3 games from GameTDB and of Ryujinx games
  from nlib (only with *Cover download* on). Screenshots come only from the emulator's or launcher's own screenshot folder — nothing
  is downloaded for them.
- **Frame generation (lsfg-vk 2.x + Lossless Scaling):** a *Frame generation* row in a game's details turns 2× / 3× / 4× on for that
  game, with a *Flow scale* row under it (lighter on the GPU). It works for emulator games, Heroic games, RecompLauncher games and —
  through a line you copy into the game's launch options — native Steam games. If RecompLauncher is already open with another frame
  generation setting, launching the same game again restarts it first; a recomp that RecompLauncher still has to set up (it asks for
  the game files) starts without it that time — the details say so. Settings → Games → *Frame generation* is a setup wizard: it installs lsfg-vk,
  opens Lossless Scaling's `lsfg-vk` beta branch in Steam and switches each emulator to its Vulkan renderer. The row warns when the
  game's fps × the multiplier is more than the display's refresh rate (the game would slow down).
- **Performance overlay (MangoHud):** Settings → Games → *Performance overlay* picks a layout with a live preview and the default;
  each game can be set to default / on / off in its details. Works for emulator, Heroic, native Steam (launch-option line) and
  RecompLauncher games; your own `MangoHud.conf` is never changed.
- **Proton switches for Heroic and Steam games:** Wayland, HDR, FSR4 (and its version), XeSS, Sony pad modes, Zink, a Proton log,
  NTSync off and more — global defaults in Settings → Games → *Proton*, per game in the details. They need GE-Proton or a fork of it;
  Valve's Proton ignores them.
- **Cover badges:** small Proton, MangoHud and frame-generation marks on the covers of the games that have them on.
- **RecompLauncher** (native PC recompilations) as a games source: its games with covers and details, launched through RecompLauncher;
  their saves are in the save backup too.
- **RetroArch:** a ROM that is in several playlists is shown once, and the regional versions and revisions of a game are one entry
  (USA first) with a *Versions* row in the details — it can be turned off in RetroArch's launcher menu. The details show the genre,
  developer, year and number of players from RetroArch's own database.
- **PS1 covers** for DuckStation games from the libretro thumbnail mirror, `.pbp` images included.
- **Dolphin `.rvz` / `.wia` images** get their real title, cover and details, like `.iso` and `.wbfs` (before: the file name only).
- **More disc images are recognised:** PS2 games in `.cue`, `.mdf`, `.nrg`, `.cso` and `.zso`, and Dolphin `.gcz` / `.ciso` images now
  get their real title, cover and playtime (before: the file name only). A PS1 or PS2 `.cue` whose bin was renamed (`Image.bin`, a
  different case, an old Windows path) is found too; a game kept in two formats is now shown once.
- **Background launcher updates:** the added flatpak launchers and the RPCS3 AppImage are updated in the background every 12 hours
  while no game is running, so no updater pops up when a game starts (Steam updates itself). Settings → Launchers → *Launcher updates*.
- **Favourites in your own order:** hold □ on the Favourites strip, then ◀▶ to move, ✕ to drop, ○ to cancel.
- **Games panel filters:** △ in the Games panel now opens *Filters* — platform (PC, SNES, PlayStation 2 …), genre, the number of
  players on one machine (2+ / 3+ / 4+) and *Not played yet*, each value with its game count; they work together with the source chips
  and the search, and stay set until the launcher restarts. The launcher toggles of the ALL view and *Show hidden games* are in the same
  popup. The genre and player data come from the same places as the game details (Steam store, GOG / Amazon, GameTDB, nlib,
  RetroArch's database); Steam's store data is now fetched in the background for every installed game (only with *Cover download* on).
- **PlayStation 1 / 2 / PSP game details:** DuckStation games show their genre, developer, release year and player count from
  DuckStation's own game database; PCSX2 and PPSSPP games from RetroArch's databases, when RetroArch is installed (PS2 games often
  with a description too). The Games panel filters use the same data.
- **Bluetooth pairing with a PIN:** a device that asks for a PIN (older headsets and pads) opens the on-screen keyboard with
  `0000` filled in; a device with a screen shows a code to compare (✕ yes / ○ no), a keyboard one to type. KDE's own pairing
  window no longer pops up behind the launcher.
- **Names for Bluetooth devices:** □ in the controllers' or headphones' view renames one; PS + □ jumps to the row of the pad you
  pressed.
- **Install folder of your choice:** the one-line installer asks where to put the launcher (default `~/launchers-launcher`);
  `install.sh --no-autostart` skips the auto-start setup.
- **Couch mode closes native programs too:** Settings → Couch mode → *Close apps on Couch mode* now takes a program's process name on the
  on-screen keyboard (✕ edits, △ twice removes; a `(RUNNING)` tag shows the running ones). System processes (the desktop, sound,
  the shells) are refused. Hand-written pre-commands show there too and can be removed; new ones are still added in `config.json`.
- **GOG and Amazon game details offline:** genre and release year for GOG games, the full description, genre and year for Amazon
  games, and the description / genre / year of an Epic game you opened once in Heroic — all from the files Heroic already keeps,
  without a download.
- **Search shows where the matches are:** while you search in the Games panel, every source chip shows its number of matches
  (*ALL 12 · STEAM 2 · GOG 0 …*) and the chips without a match are dimmed.
- **Dolphin, Ryujinx and Cemu playtime from the emulator itself:** a game's details show the emulator's own playtime (it also counts
  the games you start outside the launcher), and Ryujinx / Cemu games you played in the emulator's own window now show up among the
  recently played games too.
- **A screenshot as the cover or the background:** in the zoomed screenshot viewer of the home screen's Games view, **□** makes the
  shown screenshot the game's cover and **△** its background picture — handy for emulator games without a good cover. The image is
  copied into `~/Pictures/launchers-launcher/covers/` (or `heroes/`); a background can be removed in the game's details.
- **Download every missing RetroArch cover:** the RetroArch tile's menu (□) has a *Download missing covers* page: per system how many
  covers are missing, how many of them the libretro-thumbnails collection has, and how big they are (they are large scans — the NES
  alone is about 1.2 GB). ✕ downloads one system or every system in the background, into RetroArch's own thumbnails folder (so
  RetroArch shows them too); the download keeps going with the menu closed and can be stopped there.
- **Where a picture comes from:** a game's details show where its cover and background come from — downloaded (and from where), read
  out of the game's own files, the launcher's or emulator's own files, or your own picture — with the file's path. A game without a
  cover tells why: no ID to look it up by, *Cover download* is off, or the service had no picture for it.
- **Emulator setup made easy:** one **game folder** for every emulator, with one subfolder per system using the ES-DE / EmuDeck names
  (`psx`, `ps2`, `psp`, `gc`, `wii`, `wiiu`, `switch`, `nds`, `snes` …) — an existing `~/ROMs`, `~/Emulation/roms` or
  `~/retrodeck/roms` folder is found and used. The launcher creates the subfolders, gives the flatpak emulators access to them,
  **copies your BIOS files** (and Switch / Wii U keys) from the BIOS folder to where each emulator looks for them (an existing file is
  never overwritten), and has RetroArch build its playlists for the systems no standalone emulator takes. A fresh DuckStation or PCSX2
  gets a **starting configuration** before its first launch (fullscreen, the first controller as player 1, Select + Start = the
  emulator's menu) — only when it has no configuration of its own yet.
  - **Setup wizard:** a new *Game folder* step, and the *Done* step installs every chosen but missing emulator from Flathub at once.
    Next to that, a program already on the machine (a downloaded AppImage, your own build) gets its path right on the *Launchers*
    step: **□** on its row — the row says which way it goes.
  - **AppImages are found by themselves** in `~/Applications`, `~/AppImages` and `~/.local/bin` (e.g. the ones EmuDeck, Gear Lever
    or AppImageLauncher put there) — no path to give for those.
  - **Settings → Games → Emulator setup** (also *Emulator setup…* in an emulator's launcher menu): the game folder, the BIOS folder
    (yours can be chosen), *Copy BIOS files now*, *Refresh RetroArch lists*, and a checklist per emulator of what is still missing
    (BIOS, keys, firmware, RetroArch cores — those come from RetroArch's own *Online Updater*).
- **Duplicate ROM clean-up tool** (command line, outside the launcher): `npm run rom-dedupe` lists the copies of the same ROM that
  RetroArch's playlists hold in several folders — the content is checked on disk, only identical files count — and which copy would
  stay (the one with a save file, your per-game settings or in RetroArch's history first, then the fuller folder). `--move <folder>`
  moves the surplus copies into a quarantine folder (nothing is deleted) and takes them out of the playlists; `--restore` undoes it.
  `--only`, `--prefer` and `--system` narrow it down, `--help` lists everything.
- **Multi-disc PS1 / PS2 games are one entry** (DuckStation, PCSX2): an `.m3u` playlist stands for its discs (DuckStation's own
  *Change Disc* then offers them), and the discs of one game in one folder — by DuckStation's disc-set list or "(Disc 2)"-style file
  names — merge into one entry that starts the disc you played last. DuckStation's playtime in the details counts every disc.
- **Colour schemes:** Settings → Appearance → *Colour scheme* — mint (the default), ocean blue, amber, OLED black (true black, no
  background glow) or light. ◀ / ▶ on the row tries them out right away; every screen, panel and the on-screen keyboard follow.
- **On-screen keyboard layout:** alphabetical (as before), QWERTY or QWERTZ, with the letter rows staggered like a real keyboard. The
  setup wizard asks right after the language, with a preview of the layout under the list; Settings → Appearance → *Keyboard
  layout* changes it later. Every on-screen keyboard follows (search, Wi-Fi password, names …).

### Changed

- **TV mode is now called Couch mode** — the same feature under a new name, in Settings and on the home screen; your
  settings stay as they were.
- **A faster start in Couch mode:** the launcher now loads while the startup monitor and sound switch over, and its window appears once
  the switch is done — the start animation still plays from its first frame.
- **Settings** are docked next to the menu and show the current value of each item; ◀▶ / ✕ change simple values without opening
  a sub-view, and yes / no settings flip in place as switches. There are eight categories, the new *Couch mode* and *Sound* among them;
  the melonDS ROM folders moved to melonDS's launcher menu. *Force close with PS + Select* is the one yes / no setting that still
  opens its own page, so its warning (unsaved progress may be lost) is on screen before you turn it on or off.
- **The left stick works like the D-pad everywhere**, and a held direction speeds up after about 1.2 s on long lists.
- **Games panel buttons:** □ opens a game's details, held □ adds or removes it from the favourites, △ opens the source filter.
- **Game details:** the cover and the facts stay in place and only the rows scroll; the per-game tuning rows are under an *Advanced*
  heading. The selected game's backdrop is sharp, and Steam and RecompLauncher games show their title logo over the art.
- **A launcher's settings open in the middle of the screen** (□ on its tile, or *Launcher settings ▸*), like a game's details, with
  tighter rows — a long list such as RetroArch's no longer runs off the bottom. The small Launch / Its games menu stays next to the tile.
- **Removing a launcher** in Settings needs a second ✕, and △ undoes it while the message is shown.
- **Startup animation:** a button press skips it to its last frame, and no press reaches the screen behind it.
- **Lighter:** the launcher starts Electron directly, without the npm / node wrapper processes (about 75 MB less memory while it
  runs); the idle library-scan worker stops after 60 s; the hidden loading screen no longer animates.
- **Electron 45.**
- **Node.js 24 or newer** is needed (it was 22.12). `install.sh` downloads it for you if your distribution's Node is older; an existing
  install keeps working without it.
- The screensaver setting moved to **Power and network**.
- *Back up game saves* moved to **Settings → System**.
- **melonDS:** PS alone no longer closes a running DS game; hold **PS + Select for 2 s**, the same as for every other emulator. The
  launcher now also hides behind melonDS like it does for the others.

### Removed

- **The classic card-carousel home screen, the 15 themes and the background images.** The sidebar layout is now the only home
  screen; the "Interface layout", "Theme", "Background" and "Recently played bars" settings and the wizard's Interface / Theme steps
  are gone, and the Games panel no longer has a "Recently played" row (the home screen's Games view is that list). The last release
  with the classic layout is 1.1.1.

### Fixed

- **Installing launchers from Flathub** (Settings → Launchers, and the setup wizard's last step):
  - the progress bar now moves — it stayed at 0 until the end;
  - a slow but working download is no longer stopped after 5 (wizard: 20) minutes, only when nothing has happened for 5 minutes;
  - the wizard installs the emulators one by one, so one that fails no longer stops the others, and the message names what was
    installed and what was not;
  - a failure says why (no internet, not enough disk space, not on Flathub, the download stalled) and offers **Try again**; a dropped
    connection is retried once by itself.
- **A game on a network drive that is asleep or off** no longer freezes the launcher when you start it: after about 12 seconds it
  says the game's folder is not responding.
- Starting a launcher that was just removed shows a message at once instead of a loading screen for 45 seconds.
- **Setup wizard:** a path given for a program that is also installed from Flathub is now used — the wizard added the flatpak one.
- **Heroic:** every installed game is listed — the list now comes from the store tools' own installed-games files.
- **RetroArch covers for many more games** (NES: 22 → up to 2,700 of 2,833): when RetroArch's game name is not the picture's name —
  the NES names carry the publisher — the cover is now found by the ROM's file name or the name without its region / revision tags,
  from the collection's file list (fetched once per system and kept for 30 days). *MAME 2003-Plus* games get their covers from the
  MAME collection.
- **Ryujinx covers for more games:** the title ID — which the cover is looked up by — is now also read from more scene NFO layouts
  (`Title.ID`, `Titel ID`, `Game ID`, an NFO one folder up), from an NSP's own file list, and from Ryujinx's own game list by
  name. Games named only by their file name show Ryujinx's own title.
- **Jellyfin Media Player** starts again under its new Flathub ID; an already added Jellyfin is updated at start-up.
- **A downloaded AppImage** without the executable bit can be chosen as a launcher's program (it is made executable).
- **RetroArch ROMs inside zip archives** are no longer reported as missing.
- **DuckStation:** the game database is found at its new path again (serials and titles).
- **Steam landscape art** was missing for games whose images the newer Steam client keeps in a sub-folder.
- Closing a panel with ○ no longer counts as a fresh press on the home screen (all home buttons are synced on close).
- **Switching to the TV in Settings turns it on again over CEC:** the power-on now goes out before the picture moves (as at start-up),
  and the launcher checks that the TV answered — sending it again if not — and writes the TV's answer into the log.
- **The audio device list updates while it is open:** the TV's speaker appears seconds after the TV wakes, without leaving and
  reopening *Startup display & audio* or *Audio output*.
- **RetroArch games show their playtime** (and last session) in the game details and on the home screen's Games view — from
  RetroArch's own runtime log, so games played outside the launcher count too. RetroArch keeps it only with its
  *Settings → Saving → Save Runtime Log* switch on.
- **Recently played:** a game closed with PS + Select (or cut off by a crash or power loss) no longer drops out of the list.
  RecompLauncher games were hit most: RecompLauncher only saves the play time when the game exits normally. The list now also uses
  the time the launcher itself started the game, whichever is newer.
- **Lighter in the background:** while a game runs, the launcher no longer keeps a silent sound stream open (the "Electron" entry in
  the volume mixer) — the menu sounds pause after a few seconds of silence and wake with the next sound. This was most of the little
  CPU the hidden launcher still used.
- **Messages are visible over every panel:** a confirmation or error (e.g. *saved*, *failed*) used to appear under Settings, the
  Games panel and the details — it is now a card on top of them.
- **Fully offline fonts:** the last remote font (a web font for a few button symbols) is gone; everything uses the bundled fonts, and
  the page may no longer load anything from the internet.
- **Settings → Playtime names every game:** emulator, Lutris and custom ROM games showed an internal key (`pcsx2-game-SLUS-…`); the
  name is now saved at launch, and older entries take it from your recent / favourite / collection lists.
- **A Settings page whose query fails** shows its error message instead of the full-screen error.
- **Setup wizard:** the launcher list puts the installed launchers first, as Settings → Launchers does.
- **A cover download stuck on the network** (a DNS lookup or connection that never answers) gives up after its time limit instead
  of waiting about two minutes.
- **melonDS ROM folders outside your home folder** get the flatpak permission through the same check as *ROM folder permissions*:
  a system folder or a too broad one (`/`, `/mnt`) is never given to the sandbox.
- **On-screen keyboard and volume bar:** the keyboard has a thin frame instead of the thick highlight ring, and the volume bar no
  longer shows a glowing dot at 0%.

## [1.1.1] - 2026-11-02

### Fixed

- **Startup audio:** when the TV's HDMI sink is not there yet at start-up, the launcher now waits for it in the background and
  switches to it as soon as it appears, instead of staying on the previous output.
- **Wayland socket:** the Wayland session is found by scanning the runtime folder when `wayland-0` does not exist (for example
  `wayland-1`), so the right display platform is picked.
- **Leaving TV mode:** restoring the desktop monitor is retried while the disabled monitor keeps flapping its hotplug line.

## [1.1.0] - 2026-10-29

### Changed

- **English everywhere outside the UI tables:** the installer and its prompts, the log file (and the watcher / BT-trigger logs), error
  reasons, the user guide (with new English screenshots), the developer docs, the catalog hints and the theme names. The interface
  itself is still available in Hungarian and English. The log-line classifier keeps recognising the older Hungarian lines.
- Loading states now share one animation: the icons of your active launchers ripple
  in a row (launching a game, Settings and Games panel loads, updating, installing
  a Flatpak, Bluetooth scanning, and the startup skeleton). While launching, the
  icon of the launcher being started is highlighted. Replaces the fake progress
  bar and the grey placeholder rows; static under reduced motion.
- Empty lists across Settings, the Games panel and the setup wizard now share
  one look (`emptyState` helper) — a centred title plus an optional hint line.
- Carousel polish: cards settle with a slight spring, and the blurred card
  background lags behind for a bit of depth (both off under reduced motion).

### Fixed

- With the interface language set to English, the home cards could still show their labels (the "Games" card name, the
  favorite badge, the launch hint) in the default language, Hungarian: the cards were drawn before the language setting had arrived and were not redrawn. The language is now known before the
  first card render.
- On a PC without a Bluetooth adapter, `bluetoothctl` answers "No default controller available", which was read as a paired
  device called "default" (and queried with `bluetoothctl info default`). Only real `Device <MAC> …` lines count now.

### Added

- **Hands-off install:** `install.sh` now installs the missing distro packages
  after one question (`--yes` for none, `--no-packages` for the old list-only
  behaviour), and downloads the official Node.js into your home without `sudo`
  when the distro's is too old. New one-line bootstrap:
  `get-launchers-launcher.sh` (clone + install).
- **Install missing system commands from the launcher:** Settings → System →
  Diagnostics → *Install missing*, or □ on the setup wizard's last step
  (PackageKit / `pkexec`; the system asks for the password).
- **Refresh** button in the Games panel: press Start/Options to rescan every game
  source now (e.g. after copying new ROMs into a folder while playing), without
  restarting the launcher or waiting for the 10-minute cache to expire. Coming
  back from a game now only rescans that game's launcher plus Steam / Heroic /
  Lutris (where you might have installed something), instead of every source —
  so the first seconds after returning are smoother.
- The Games panel opens fast the first time: the launcher now scans your game
  folders (Steam, Heroic, Lutris, RetroArch and the emulators) in the background
  shortly after it starts, and again after you come back from a game. A small
  spinning launcher icon in the bottom-left corner shows while it works (only if
  it takes a moment; hidden while a panel is open). Scan results are now kept for
  10 minutes instead of 1.
- Live search in the Games panel: press Select/View to open a compact on-screen
  keyboard docked to the bottom; from 3 characters the list narrows as you type,
  within the active tab (Steam tab searches only Steam games; the ALL tab
  searches everything). On the RetroArch tab it searches every ROM of every
  system at once; inside a system it searches that system. Matching ignores
  case/accents and word order, and titles where the word *starts* with your
  text come first. Back clears the search before it closes the panel; a
  physical keyboard can type into the search too. On-screen keyboards also got
  Square = backspace and Triangle = space.
- In-app install for not-installed launchers: selecting one in **Settings →
  Launchers** offers a "Install" button that runs `flatpak install` from Flathub
  with a progress bar, then adds the launcher automatically.
- "＋ Flatpak app" in **Settings → Launchers** browses installed flatpak apps so
  you can add one as a launcher without typing a command.
- Flatpak Steam is supported: game discovery and launching find the flatpak
  install (`~/.var/app/com.valvesoftware.Steam`) when there's no native Steam.
- Launchers are no longer fixed: there are no built-in launcher cards. On first
  run the wizard's "Launchers" step lets you pick which launchers you want (the
  installed common ones — Steam / Heroic / RetroArch — are pre-selected), and
  every launcher can be removed in **Settings → Launchers**. Existing installs
  keep the three they had. A manually added flatpak launcher that matches the
  catalogue inherits its name / icon / colour.
- Desktop launcher icon: `./install.sh` now adds a "Launchers Launcher" entry to
  the KDE menu (`bin/launchers-launcher-show.sh` — starts the launcher if it isn't
  running, brings it to the front if it is).
- "What's new" panel after a self-update: on the next start the launcher shows
  the latest CHANGELOG section once, then clears the marker. Any button closes it.
- Launcher card quick actions: **hold** the confirm button on a launcher card
  to open a small menu — "Move to front", "Accent colour" (a fixed palette), and
  "Remove" (custom launchers only). A short press still launches. The chosen
  accent colour is stored per launcher (`launcherAccents` config key).
- Pin favourite games in the Games panel: press ▲ (the menu button) on any game
  cell or ROM to pin/unpin it; pinned games get a "★ Favourites" filter chip at
  the top so they're one press away. Works across Steam, Heroic and RetroArch
  (the pin key matches the recent-games format).
- Custom-command launchers — **Settings → Launchers → "＋ Custom command"**:
  type a name, a command (e.g. `firefox` or `flatpak`) and arguments on the
  on-screen keyboard, pick an icon from the bundled set, and it's added as a
  launcher card. First real use of the on-screen keyboard component.
- Global "▶ Continue" bar at the top of the home screen: the 3 most recently
  played games across **all** sources (Steam, Heroic, RetroArch) merged by last
  played time — not just the focused launcher's. Press ▲ from a card to enter it,
  ◀▶ to pick, the confirm button to launch. The per-launcher quick-launch bar
  below the cards stays as before.
- Playtime statistics — **Settings → System → Statistics** (read-only): total time
  and launch count per launcher and per identified game (Steam / Heroic titles
  resolved by name; RetroArch stays aggregated). The launch state machine now
  records each session's length into the `usage` config key (`totalMs` /
  `lastSessionMs`, additive and backward compatible). Steam time covers the whole
  Big Picture client session, not just the game.
- English UI language, selectable in **Settings → Appearance → Language** or the
  first-run wizard (which now has a Language step). The whole interface is
  translated — hint bar, Settings menu and all subviews, toasts, setup wizard,
  Games panel, carousel — and switches live without a restart.
- On-screen keyboard (controller-driven ABC grid) — the reusable text-input
  component; first user will be the Wi-Fi password prompt.
- Two-column Settings panel on wide (4K) screens: the menu stays visible on the
  left, the subview on the right. Can be turned off in **Settings → Feedback →
  Wide settings panel (4K)**.

## [1.0.0] - 2026-09-08

First release meant to be handed to someone else. Everything before this was
untracked — see `git log` for the full trail.

### Launcher

- Full-screen, controller-navigable carousel for Steam, Heroic (GOG / Epic /
  Amazon) and RetroArch, plus user-added launchers. Keyboard fallback for the
  main carousel.
- Game-level launching: browse installed Steam & Heroic titles and RetroArch ROM
  playlists — cover-art grid, source filter, page / letter jump — and launch a
  specific game.
- "Switch to running": a second launch of an already-running launcher raises its
  window instead of starting a new instance.
- Quick-launch bar with the last 3 games under the focused launcher card
  (Steam / RetroArch recents derived from each launcher's own last-played data).
- Usage badge on frequently-used cards; carousel opens focused on the most
  recently launched app.
- Idle screensaver — bouncing launcher icons + a drifting clock (OLED burn-in).
- Per-controller icon + battery chips on the main screen.
- 15 themes with live preview, reduced-motion and high-contrast options,
  synthesized navigation sound + controller rumble.

### TV mode

- On Bluetooth controller connect: close configured apps, start the launcher,
  switch monitor + audio output, and power the TV on over HDMI-CEC — the last
  only when the startup monitor *is* the TV.
- Circle-hold to exit: restores the desktop monitor layout + audio sink and
  disconnects gamepads.
- **Rootless trigger.** A `systemd --user` BlueZ D-Bus listener
  (`gdbus monitor`) replaces the old udev → root-script chain. No `/etc`, no
  `sudo`, no `/usr/local/bin` copy for the trigger; it runs straight from the
  repo, so `git pull` updates it. The old udev rule stays as a documented
  cold-boot fallback.

### Settings & first run

- All settings screens are controller-driven: startup output, themes, feedback,
  Bluetooth headset & controller pairing, main-controller filter, launcher
  order, per-launcher accent colour, diagnostics, log viewer.
- **First-run setup wizard** — startup monitor, audio sink, main controller,
  theme. Every step skippable; re-runnable from Settings → System →
  Reconfigure. The monitor choice is written but not applied mid-wizard, so a
  wrong pick can't black out first launch.

### Config & packaging

- Single `~/.config/launchers-launcher/config.json`. A file that exists but no
  longer parses is moved aside to `config.json.corrupt-<timestamp>` and the
  launcher starts clean.
- `tvMode` config key holds the TV-mode app-close list + pre-commands (was
  hardcoded in a shell script). `flatpak kill` only for apps `flatpak ps`
  confirms running; `pkill -x` (exact name) for native processes; no
  pattern-based `pkill -f`.
- Machine-specific audio-sink fallback removed from the exit path — it uses the
  saved `desktop.sink` or a prefix match derived from that name, never a
  hardcoded device.
- `install.sh` — prerequisite check with distro-aware package hints (never
  installs anything), `npm install`, optional systemd auto-start behind a
  confirmation. `--dry-run`, `--uninstall`, `--help`.
- `README.md`, MIT `LICENSE`, `package.json` `engines: node >=18`.

### Tested on

The author's hardware only: Fedora KDE Plasma on Wayland, AMD GPU, an LG TV over
HDMI-CEC, DualSense / DualShock / Xbox controllers. CEC behaviour in particular
is vendor-specific.

[Unreleased]: https://github.com/GergelyMihalyi/Launchers-Launcher/compare/v2.0.0...HEAD
[2.0.0]: https://github.com/GergelyMihalyi/Launchers-Launcher/releases/tag/v2.0.0
[1.1.1]: https://github.com/GergelyMihalyi/Launchers-Launcher/releases/tag/v1.1.1
[1.1.0]: https://github.com/GergelyMihalyi/Launchers-Launcher/releases/tag/v1.1.0
