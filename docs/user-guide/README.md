# Launchers Launcher — user guide

Launchers Launcher is a full-screen, **controller-driven game launcher** for the PC connected to your living-room TV. From one
place you can start Steam, Heroic (GOG / Epic / Amazon), RetroArch, emulators (PCSX2, Dolphin, melonDS, …) or a single game
directly. You need neither a mouse nor a keyboard: everything works with the controller, from the couch.

> The screenshots come from the program's real interface, but with **made-up games**. On your own machine your installed games
> appear with their own covers.

**Contents**

1. [First start — the setup wizard](#1-first-start--the-setup-wizard)
2. [The controller buttons](#2-the-controller-buttons)
3. [The home screen](#3-the-home-screen)
4. [The Games panel](#4-the-games-panel)
5. [Settings](#5-settings)
6. [Couch mode](#6-couch-mode)
7. [When something does not work](#7-when-something-does-not-work)
8. [Frequently asked questions](#8-frequently-asked-questions)

---

## 1. First start — the setup wizard

The first time you start the launcher, a short wizard greets you. In a few steps it sets up the most important things:

| Step | What you choose |
|---|---|
| Language | English or Hungarian |
| Keyboard | the letter order of the on-screen keyboard: alphabetical, QWERTY or QWERTZ — the focused one is previewed below the list |
| Launchers | which programs and emulators go on the home screen (the installed ones are ticked for you) |
| Game folder | only when you chose an emulator: one folder for all your games, with a subfolder per system (see [Emulator setup](#emulator-setup)) |
| Startup monitor | which display the launcher starts on (e.g. the TV) |
| Audio output | where the sound goes (e.g. the TV's HDMI audio, a soundbar, headphones) |
| Main controller | which controller's connection starts Couch mode |
| Controls | a summary of the buttons — worth a look |

<p align="center">
  <img src="clips/setup-wizard.webp" alt="The setup wizard step by step, from the language to the summary" width="360">
</p>

*The clips in this guide show the real interface with made-up sample games; the button in the corner is the one being pressed.*

![The first screen of the wizard](img/30-wizard-welcome.jpg)

Use **✕** to choose and move on, **○** to go back. **Every step can be skipped** — whatever you skip can be set later in Settings.
The last step lists what is still missing: **□** installs the chosen emulators that are not on the machine yet (from Flathub, all at
once) and the missing system tools.

Already have a program somewhere the launcher does not look (an AppImage you downloaded, your own build)? On the **Launchers** step
go to its row and press **□**: pick the folder it is in, and the launcher finds the program there — it is then used instead of
installing it. AppImages in `~/Applications`, `~/AppImages` and `~/.local/bin` are found by themselves (the row says
*installed (AppImage: …)*); a freshly downloaded AppImage that is not executable yet needs the **□** way once.

![The wizard's "Launchers" step](img/31-wizard-launchers.jpg)

![The wizard's "Game folder" step](img/33-wizard-games.jpg)

![The wizard's "Keyboard" step, with the preview of the QWERTY layout](img/34-wizard-keyboard.jpg)

You can run the wizard again at any time: **Settings → System → Setup wizard**.

> **Tip:** pair the controller with the machine (Bluetooth) or plug it in over USB before the wizard. Without a controller, the
> wizard's basic navigation also works with the keyboard (▲ ▼, Enter, Esc).

---

## 2. The controller buttons

The labels show the **PlayStation controller's** symbols. With an Xbox controller the launcher switches to Xbox labels by itself;
the **position** of the buttons is the same:

| PlayStation | Xbox | What it does (on the home screen) |
|---|---|---|
| ✕ | A | launch / choose |
| ○ | B | back / cancel — on the home screen it opens / closes the menu on the left · **held for 5 s: leave Couch mode** |
| □ | X | the details of the selected game (on a launcher tile: its settings) |
| △ | Y | open the **Games** panel |
| L2 / R2 | LT / RT | the previous / next item of the menu on the left |
| Share / Create | View (two squares) | **Settings** |
| Options | Menu (three lines) | **System menu** (power off, sleep, restart, quit) |
| L1 / R1 | LB / RB | volume down / up — always works, wherever you are |
| D-pad / left stick | D-pad / left stick | move |

**PS-button combos** (hold the PS / Xbox button and press another — the PS button alone does nothing, so it can never kick you
out by accident):

| Combo | Effect |
|---|---|
| PS + ○ | quit the launcher (and disconnect the Bluetooth controllers — can be switched off: Settings → Controllers) |
| PS + △ | disconnect **this** controller (before switching it off, to save battery) |
| PS + □ | "which controller am I?" — that controller rumbles and flashes |
| PS + Select, **held for 2 s** | close the game / app started from the launcher (e.g. a frozen emulator) and return to the launcher — works while the game runs. Unsaved progress may be lost. Not for Steam. Can be switched off: Settings → Controllers |

The full button layout can also be viewed in the launcher: **Settings → Controllers → Controls**.

![The controls summary](img/32-wizard-controls.jpg)

---

## 3. The home screen

![The home screen: the Games view](img/50-sidebar-games.jpg)

![The home screen with a controller: the recent games strip, the Launchers and Multimedia sections, the menu](clips/home.webp)

A menu on the left and big tiles, like a games console. **○** opens the **menu on the left**; **▲ ▼** chooses, **✕** opens, **○**
closes it. **L2 / R2** jump to the previous / next item without opening the menu. A long **○** still leaves Couch mode. **Top right**
are the clock and the controllers' battery level.

![The menu opened](img/51-sidebar-menu.jpg)

- **Games** (where the launcher starts) shows your recently played games. A game that is running right now is first — ✕ takes you
  back to it. The selected one gets a wide picture and the screen's background takes its colours; below it are the description, the
  genre and year, your playtime, the last session, your achievements (Steam) and screenshots (Steam, Switch). **✕** starts the
  game, **▼** moves down to the buttons ("Launch game" / "Open Steam"), **□** opens the full details. From the buttons, **▶** moves
  on to the screenshots: **✕** shows the chosen one over the whole screen, **◀ ▶** browse all of the game's screenshots, **□** makes
  the shown one the game's cover, **△** its background picture, **○** goes back. (A background you set this way can be removed in the
  game's details: *Remove the manual background*.) **△** (or the last tile, **All games**) opens the Games panel with the full game list. (The description, genre and year of
  Steam games are downloaded from the Steam store when *Cover download* is on.)
- **Favorites** — the top item of the menu — shows the games you pinned, the same way (wide picture, details, buttons). Pin a game
  in its details (**□** on a game → *Add to favorites*) or by holding **□** in the Games panel. A new favorite goes to the front; to
  put them in your own order, **hold □** on a game here: it is picked up (`◀ Move ▶`), **◀ ▶** move it, **✕** puts it down and keeps
  the new order, **○** puts it back where it was.
- **Your game collections** ("Couch co-op", "For the kids" …) come right after Games, each one its own menu item, shown the same way.
  Put a game into one in its details: **□** on a game → *Collections* → **✕** on a collection puts it in or takes it out, *＋ New
  collection* makes a new one with the game already in it. A collection holds up to 50 games, and you can have 12 collections.
- **Game strip at the bottom** (Settings → Appearance → *Game strip at the bottom*): Games, Favorites and your collections then show
  only the game strip, at the bottom of the screen, with the selected game's picture above it and its name right over its cover; stepping
  along, the selection stops in the middle and the strip slides under it until its end comes into view. **✕** still starts the game, but **□**
  opens the game's own page instead of the details popup: its picture, name, the *Launch game* and *open launcher* buttons (**◀ ▶**
  between them, then on to the screenshots), playtime, achievements and screenshots. Press **▼** once for the rest of the page: every
  setting of the details (favorite, collections, launch options, cover, hide, frame generation, performance overlay, Proton …) with
  the game's details next to them. **▲** on the first row or **○** goes back up; **○** on the page goes back to the strip.

  ![The game strip at the bottom: □ opens the game's page, ▼ its settings and details](clips/game-page.webp)

- **Launchers** lists your launchers and emulators as tiles (with their game count; `● RUNNING` = the program is running right now,
  ✕ then brings it to the front instead of starting it again). **✕** opens a small menu next to the tile: start the launcher, open
  its games, or its settings. **□** goes straight to the settings. The dashed **＋** tile adds a new program to that section.

![Launchers](img/52-sidebar-launchers.jpg)

- **Multimedia** holds the music and video players (Kodi, VLC, Spotify, Jellyfin, Plex …): here **✕** starts the program right
  away, **□** opens its settings.

![Multimedia](img/54-sidebar-media.jpg)

- **＋ Custom section** creates your own menu item (a name, its content and an icon). With *Content: Programs* it is a section for
  programs — put them in with the **Category** row of their settings; with *Content: Games* it is a new, empty game collection (see
  above). **□** on the item in the menu renames or deletes it (deleting a section puts its programs back where they were; deleting a
  collection only removes the list, not the games).
- **Settings** (the gear at the bottom of the menu, or **Select**) — see [chapter 5](#5-settings).

### The settings of a launcher (□ on its tile)

Every setting of a launcher in one place:

- **Category** — which section of the menu it belongs to (Launchers, Emulators, Multimedia or one of your own);
- **Accent colour** — the tile's own colour;
- **Native / flatpak variant** and **Set the folder manually** — for programs that can be installed both ways (these open the
  matching step in Settings → Launchers);
- **Custom ROM folder** — for a program without a game list of its own;
- **ROM folders** (melonDS) — extra folders where the launcher looks for DS games (opens the folder list in Settings → Launchers);
- **Frame generation (Lossless Scaling)** — for emulators: opens the frame generation setup wizard for this emulator only (see
  Settings → Games → Frame generation);
- **Emulator setup…** — for emulators: opens Settings → Games → Emulator setup (game folder, BIOS, checklist);
- **Keep open after the game closes** (RecompLauncher) — *no* (the default): RecompLauncher is closed a few seconds after its game
  ends; *yes*: it stays open in the background;
- **Move to front** — the tile goes to the beginning of its group;
- **Remove** — the tile is taken off the home screen. For safety you must press ✕ **twice**, and then you can **undo it with △ for
  8 seconds**. (The program itself is not deleted from the machine.)

![The menu of a launcher](img/53-sidebar-launcher-popup.jpg)

### System menu (Options / Menu button)

From anywhere on the home screen: **Power off**, **Restart**, **Sleep**, **Quit app**. The first three ask for **confirmation**
(another ✕), because the machine carries them out immediately. At the top of the menu are a few quick settings — ✕ switches to the
next value at once: the audio output (if there are several), the sleep timer, night mode and "do not disturb".

![The system menu](img/05-system-menu.jpg)

### Volume

**L1 / R1** always adjusts the machine's volume — on the home screen, in the menus, even in Settings. A bar at the bottom shows the
new value for a moment. (The step size and the ceiling can be set in Settings.)

![The volume indicator](img/06-volume.jpg)

### Screensaver

If you do not touch the controller for a few minutes (3 by default), the screen goes dark and the launchers' icons slowly drift
across it — so an OLED TV does not suffer burn-in. Any button brings the home screen back.

---

## 4. The Games panel

Opens with the **△** button (or the "All games" tile). All your installed games are in one place here: Steam, GOG, Epic, Amazon,
Lutris, RetroArch ROMs and the emulators' games.

![The Games panel, "ALL" view](img/10-games-all.jpg)

![The Games panel: the ALL list, the Steam grid (R2), a favourite (□ held), the genre filter (△)](clips/games-panel.webp)

- **At the top the source strips** (ALL, ★ FAVORITES, your game collections, STEAM, GOG, …): **L2 / R2** switches between them.
- **All games** in alphabetical order (your recently played ones are on the home screen's Games view).
- A source can also be shown **as a grid with covers** (set per source: Settings → Games → Grid or list).

![Steam games as a grid](img/11-games-steam-grid.jpg)

| Button | Effect in the Games panel |
|---|---|
| ✕ | start the game |
| □ | the game's **details** (see below) |
| □ held | add to the **favorites** (★ mark); hold again to remove |
| △ | **filters**: platform, genre, players, not played yet — and which sources appear in the ALL list |
| D-pad / left stick | move in the list |
| L2 / R2 | switch the source · in the RetroArch list, jump by letter |
| R3 (press the right stick) | change the sort order of the source (name / recently played / play time / recently added) |
| Share / View | **search** |
| Options / Menu | refresh — re-reads the game lists (e.g. after a new install) |
| ○ | close the panel |

The panel reopens where you closed it (the same source, the same game).

### Filters (△)

- **Platform** (PC, SNES, PlayStation 2 …), **Genre** and **Players on one machine** (2+ / 3+ / 4+): ◀▶ steps through the values, ✕
  steps on. Only values that have a game in the current list are offered, each with its number of games.
- **Not played yet**: hides every game you ever started — from the launcher, or in Steam, Heroic, RetroArch or the emulator itself.
- **Clear filters** puts everything back. The filters work together with the source chips and the search, and stay set until the
  launcher restarts. A game whose genre or player count is not known drops out while that filter is on.
- Below them: switch off the sources you do not want to see in the ALL list (e.g. when thousands of RetroArch ROMs drown out the rest),
  and show the games you hid.

The genre and player data come from the same places as the game details (the Steam store, GOG / Amazon, GameTDB, nlib, RetroArch's
database — with *Cover download* on). ○ or △ closes the popup.

![The filters](img/12-games-filter.jpg)

### Search

The **Share / View** button opens an on-screen keyboard. The list narrows immediately as you type. On the keyboard: **✕** = letter,
**□** = delete, **△** = space, **○** = done. While you search, every source chip shows its number of matches, and the chips with no
match are dimmed. The letters are in alphabetical order by default; **Settings → Controllers → Keyboard layout** switches every
on-screen keyboard to QWERTY or QWERTZ.

![Searching with the on-screen keyboard](img/13-games-search.jpg)

![Searching with the on-screen keyboard: "rob"](clips/search.webp)

### Game details (□)

Shows how much you have played it (launched from the launcher AND according to the program's own records), when you last played
it, and how many times you launched it. You can also start it from here, add it to the favorites (or hold **□**), or put it into
your game collections (*Collections*).

![The details of a game](img/14-game-details.jpg)

> **Custom cover:** if a game has no cover (or an ugly one), put an image at the path shown in the "Custom cover" row of the details
> (under `~/Pictures/launchers-launcher/covers/`). From then on the launcher uses that.

> **Frame generation:** for emulator games the details have a **Frame generation** row. ✕ steps it through Off, 2×, 3× and 4×
> (2× = one generated frame after every real one, so a 30 fps game runs at 60). It needs [lsfg-vk](https://lsfg-vk.dev) 2.x on the
> computer and your own copy of **Lossless Scaling** from Steam. It only works when the emulator renders with **Vulkan**.
> **Settings → Games → Frame generation** is a step-by-step wizard: it installs lsfg-vk, opens Lossless Scaling in Steam (choose the
> "lsfg-vk" beta branch there), and sets your emulators to Vulkan — each change with two presses of ✕. If a game is not ready yet, its
> details offer **Set up frame generation…**; the settings of an emulator (□ on its tile) have the same wizard for that emulator only.
> Games with frame generation on show a small yellow duck in the corner of their cover. While it is on, a **Flow scale** row sits
> under it (✕: 100%, 75%, 50%, 25%): a lower value is lighter on the graphics card but the motion is a little less precise — on a
> 4K screen, or if the game stutters with frame generation on, try 75% or 50%.
>
> **Heroic games** get both rows too (frame generation and the performance overlay). With frame generation on, an **FPS cap** row
> appears (on by default): it holds the game's own frame rate at the display's refresh rate ÷ the multiplier, so the generated frames
> fill the screen exactly. If Heroic is already open when you launch such a game, the launcher asks first: launch the same game again
> within 10 seconds, and it closes Heroic (and a game running in it) and starts the game fresh.
>
> **Steam games** get these rows too (and the Proton switches). Steam starts its games itself, so this needs **one line in the game's
> Steam launch option**: the details' **Steam launch option** row shows whether it is there, and ✕ copies it to the clipboard — paste
> it in Steam → the game's *Properties* → *Launch options* (anything you already had there is kept in the copied line). It works with
> the native Steam; not with the flatpak Steam yet.
>
> **OpenGL games** (Brotato, for example) skip the Vulkan layers frame generation needs. The Proton switch **OpenGL → Vulkan (Zink)**
> in the game's details has Mesa draw the game through Vulkan, so frame generation works on it too; the FPS cap is then held by the performance overlay's layer (hidden if you have the overlay off).
>
> **Performance overlay:** **Settings → Games → Performance overlay** shows [MangoHud](https://github.com/flightlessmango/MangoHud)
> over emulator and Heroic games: FPS, CPU/GPU load, temperatures. Pick a ready-made layout (FPS only, Compact bar, Detailed) or choose the
> elements yourself (Custom), then its corner, size and background — the preview beside the list shows how it will look. Turn on
> **On by default** to have it in every emulator game; a game's details have a **Performance overlay** row (Default / On / Off) to
> change that for one game. It needs MangoHud on the computer (the distro's `mangohud` package) or, for a flatpak emulator, its
> MangoHud extension, which the settings view installs with two presses of ✕. Like frame generation, it only shows with **Vulkan** — except in Steam games, where it shows with OpenGL too.

### RetroArch

RetroArch games appear per system (NES, SNES, Mega Drive, PlayStation, …); open a system with ✕, and inside it **L2 / R2** jumps
letter by letter — fast even with thousands of ROMs.

**Duplicates:** a ROM that sits in several of your folders shows once. The regional, revised and beta versions of a game show as
one entry too — the USA version first, or the version you pinned. The others are in the game's details under **Versions**: ✕ on one
switches the details to it, so you can launch or pin that one. To see every version as its own entry, open the RetroArch tile's menu
(□) and switch **One entry per game** off. No file is deleted.

**Missing covers:** covers download by themselves as you scroll through a system (with **Games → Cover download** on). To fill in a
whole system at once, open the RetroArch tile's menu (□) → **Download missing covers**: each system shows how many covers are
missing, how many can be downloaded and how big they are; ✕ on a system (or on the first row, for every system) starts the download
in the background. The covers are big pictures — count on roughly 0.5 MB each.

![RetroArch systems](img/15-retroarch-systems.jpg)

---

## 5. Settings

Opens with the **Share / View** button (or the gear at the bottom of the menu) and fills the screen next to the menu: the 8
categories on the left, their items on the right **with their current value**. **▲ ▼** moves, **✕** enters, **○** goes back and
finally closes. Simple settings change right in the list: **◀ ▶** steps a value (volume step, brightness, screensaver …), **✕**
switches an on/off item. **L2 / R2** jump to the previous / next category. Settings also reopens where you closed it.

![Settings](img/55-sidebar-settings.jpg)

![Settings: the categories, the Controllers items, the button layout help, a switch turned on](clips/settings.webp)

![The first screen of Settings](img/20-settings.jpg)

| Category | What you find in it |
|---|---|
| **Sound** | audio output · Bluetooth audio devices · volume step and limit · navigation sound |
| **Games** | emulator setup · grid or list · cover download · frame generation · performance overlay · Proton · playtime · play-time reminder |
| **Launchers** | add / remove launchers · order · ROM folder permissions · launcher updates |
| **Controllers** | Bluetooth controllers · main controller · controls · keyboard layout · controller rumble · disconnect controllers when idle · turn off controllers when the launcher closes · force close with PS + Select |
| **Couch mode** | startup display & audio · displays & TV (CEC) · close apps on Couch mode · Couch mode exit hold · start on controller connect · start on login · always on top · do not disturb while playing |
| **Appearance** | interface size · colour scheme · game strip at the bottom · language · brightness · night mode · accessibility · tips |
| **Power and network** | Wi-Fi · power · sleep timer · automatic sleep · screensaver |
| **System** | update · setup wizard · settings backups · transfer settings · clear cache · back up game saves · diagnostics · log |

A launcher's own settings (category, colour, variant, folder, ROM folders …) are not here but on its tile — see
[The settings of a launcher](#the-settings-of-a-launcher--on-its-tile).

### Interface size, colour scheme and accessibility

The **Interface size** (small / normal / large) is handy for a more distant couch. The **Colour scheme** recolours the whole interface:
mint, ocean blue, amber, OLED black (true black — kind to an OLED TV) or light; ◀ / ▶ on the row tries them right away. Under
**Accessibility** you find high contrast,
turning animations off, slower button repeat and screen-reader support.

### Pairing controllers

**Controllers → Bluetooth controllers**: the list shows the known controllers (with battery level); ✕ connects / disconnects. To
**search for a new device**, put the controller in pairing mode (DualSense: hold PS + Create until it flashes; Xbox: the pairing
button on top), then choose the "Search for new device" row. **Sound → Bluetooth audio devices** (headphones, speaker) works the same
way.

**Naming a controller:** press □ on a controller in the list and type a name (e.g. "Left pad") with the on-screen keyboard — from
then on the launcher shows this name everywhere (lists, notifications); an empty name gives back the original one. Two identical
controllers? Press **PS + □** on the one in your hand: the focus jumps to its row, so you know which one you are naming. In this
view PS alone does not go back (use ○). Headphones can be renamed the same way.

**Forgetting a device:** press △ on a paired controller or headphone, then △ again within 3 seconds — the PC forgets it, as if it had
never been paired (sold, broken, or it should pair with another machine). To use it again, pair it from "Search for new device"; its
name comes back. The controller in your hand cannot be forgotten while it is the only one connected (connect another one, or use a
keyboard). If the forgotten pad was the main controller, the main controller goes back to "Any controller".

![Bluetooth controllers](img/23-settings-controllers.jpg)

The **Controls** item shows the full button summary:

![The controls in Settings](img/22-settings-controls.jpg)

### Adding launchers

**Launchers → Launchers**: at the top the ones on the home screen, below them the programs found on the machine that are not
added yet. ✕ adds a launcher; removing one takes ✕ **twice**, and △ undoes it for a few seconds; recommended programs that are not installed can be installed from here too (from Flathub).
**□** gives more options for a row (e.g. the native or flatpak variant, giving the program's folder by hand if the launcher does
not find it).

![The list of launchers](img/24-settings-launchers.jpg)

With the **"Add another program…"** wizard at the bottom of the list, any application installed on the machine can be added as a
tile (e.g. a media player): you pick the program, and in the preview you can set its name, icon and colour.

![Adding a program — preview](img/25-add-launcher.jpg)

The order of the tiles can be set in the **Launcher order** item (or with a launcher's "Move to front").

### Emulator setup

**Games → Emulator setup** (or *Emulator setup…* in an emulator's tile menu) gets the emulators ready to play:

- **Game folder** — one folder for all your games, with a subfolder per system in the names ES-DE and EmuDeck use: `psx` (PlayStation),
  `ps2`, `psp`, `gc` (GameCube), `wii`, `wiiu`, `switch`, `nds`, `snes`, `gba`, `megadrive` … An existing `~/ROMs`, `~/Emulation/roms`
  or `~/retrodeck/roms` folder is offered with one press; otherwise `~/ROMs` is created. Put your games into the matching subfolder —
  each emulator finds them next to the folders set in the emulator itself, and the flatpak emulators get access to the folder.
- **BIOS folder** — put your BIOS files (PlayStation 1 / 2, …) and the Switch (`prod.keys`, `title.keys`) or Wii U (`keys.txt`) keys
  here; the launcher recognises them and **copies them where each emulator looks** (a file that is already there is never
  overwritten). By default it is the `bios` folder of the game folder; you can choose another one.
- **Refresh RetroArch lists** — RetroArch builds its playlists from the system folders that no standalone emulator of yours takes.
  RetroArch's cores (the parts that run a system) come from RetroArch itself: *Online Updater → Core Downloader*.
- **The checklist** shows per emulator what is ready (✓) and what is still missing — a BIOS, keys, firmware, a core.

A freshly installed **DuckStation** or **PCSX2** gets a starting configuration before its first launch: fullscreen, the first
controller as player 1, **Select + Start** opens the emulator's menu. An emulator that already has its own configuration is left as it is.

![Emulator setup](img/28-emu-setup.jpg)

### Wi-Fi

**Power and network → Wi-Fi**: the visible networks with signal strength. For a new, password-protected network ✕ opens the
on-screen keyboard for the password. If the connection fails, the launcher goes back to the previous network.

![Wi-Fi](img/26-wifi.jpg)

### Power and sleep

**Power and network → Power**: power off / restart / sleep (the same as the system menu). The **Sleep timer** puts the machine to
sleep after X minutes (for this occasion only), and **Automatic sleep** does so when the launcher has been idle on the home screen
for that long — it does not count during a game, and warns you a minute before.

![Power](img/27-power.jpg)

### Game saves

**System → Back up game saves**: makes a backup of the emulators' saves — and of the RecompLauncher games' — with one button press (by default into the
`~/launchers-launcher-saves` folder, which you can change — an external drive works too; the last 5 are kept, and one a day for a week). The same screen can
back up **automatically** (after a game, at most hourly, or daily) and **restore** an earlier backup: ✕ arms it, another ✕
overwrites the current saves (a safety backup of the current state is made first, and a running game blocks it).

### Update

**System → Update**: shows whether there is a newer version, and ✕ downloads it and restarts the launcher. If the new version would
not even start, the launcher goes back to the previous one by itself.

---

## 6. Couch mode

If the machine is set up that way (the installer offers it), **switching on the main controller** puts the machine into "Couch mode":

1. it closes the programs listed under Settings → Couch mode → **Apps to close on controller start** (e.g. a browser, an email client): the
   running flatpak apps are ticked there with ✕; a native program is added with **＋ Add program** by its process name (the name
   `ps -e` shows, at most 15 characters — e.g. `kwrite`), ✕ edits it, **△** twice removes it,
2. starts the launcher,
3. switches to the **startup display and audio** (Couch mode → Startup display & audio),
4. if the machine has HDMI-CEC and the startup display is the TV itself, **it switches the TV on**.

Step 1 only happens when the controller starts the launcher: started from its icon or at login, it closes nothing. With **Start on
controller connect** off the list never runs, and a warning at its top says so.

**Leaving Couch mode:** on the home screen hold **○** for **5 seconds** (this time is adjustable). The launcher restores the desktop
monitor and audio setup, puts the TV into standby (if you asked for that), disconnects the Bluetooth controllers and closes. To
keep the controllers connected, switch off Settings → Controllers → **Turn off controllers when the launcher closes**.

> When you change the display in Settings, the launcher asks: **"Keep this display?"** If you do not answer (e.g. because no
> picture appeared), it goes back by itself after about 15 seconds.

---

## 7. When something does not work

- **A game / launcher does not start:** the reason appears at the bottom of the screen (e.g. "not installed"). If the message says
  `LOG`, within 10 seconds the **Share / View** button opens the log directly.
- **"Not installed" on a tile:** the launcher's program was removed from the computer (outside the launcher). Press **✕** on the
  tile: the first row, **Install from Flathub…**, puts it back (or **Set the folder manually…** shows where a program you installed
  yourself is). The launcher checks again whenever you come back to it.
- **Log:** Settings → System → **Log**. It can be saved to a file (into your home folder) from there, if someone needs to be sent it.
- **Diagnostics:** Settings → System → **Diagnostics**. Shows whether the necessary system programs are present; the missing ones
  **can be installed from here** (the system then asks for your password in its own window — you need a keyboard for that). If one
  is missing, a red message names it at every start, after the logo animation. **Installed copies** (under Version) tells whether
  the files the installer copied outside the launcher's folder (the auto-start watcher, its systemd units, the menu icon) still
  match the launcher's own — after an update one may not; the row under it shows the command that copies it again (run it in a
  terminal).
- **Reporting a bug:** Settings → System → Diagnostics → **Save a bug report package** (the first row). It puts the log, the
  diagnostics and your settings into one `.zip` in your home folder (`launchers-launcher-bug-report-….zip`) — with your home
  folder's name, the computer's name and the Bluetooth addresses taken out. Look through it, then attach it to a
  [new issue](https://github.com/GergelyMihalyi/Launchers-Launcher/issues/new?template=bug_report.yml).
- **No game in the list:** in the Games panel press the **Options / Menu** button (refresh). For an emulator, check that it sees
  the right folder (for a flatpak emulator the panel warns if the program cannot reach the ROM folder).
- **"⚠ SAFE MODE" banner:** the previous starts got stuck several times, so the launcher started cautiously this time (without
  display switching and TV power-on). If this start goes well, the next one starts the usual way; the log shows what got stuck.
- **You changed something by mistake:** Settings → System → **Settings backups** — the launcher makes a backup of your settings
  every day, and you can restore from those.
- **To restart the launcher:** PS + ○ (or the system menu's "Quit app" row) closes it. If Couch mode is set up, switching the controller
  on next time starts it again; otherwise start it with the **Launchers Launcher** icon in the application menu.

---

## 8. Frequently asked questions

**Which controllers work?** DualSense (PS5), DualShock 4 (PS4), Xbox controllers and most generic USB / Bluetooth gamepads.

**Can it be used with a mouse / keyboard?** The home screen yes (the arrows move, Enter launches, Esc opens / closes the menu), but
the menus are made for a controller.

**Does removing a launcher delete the program?** No, it only takes it off the home screen. It can be added back at any time from
Settings → Launchers.

**Where do the covers come from?** From the launchers' own images (Steam, Heroic, RetroArch, …) or — if **Games → Cover download**
is on — from the internet. Your own image always takes precedence (see [Game details](#game-details-held-)).

**Can notifications appear during a game?** By default not: "Do not disturb while playing" is on (Settings → Couch mode).

---

<sub>Regenerating the images (for developers): `npm run user-guide-shots` — `tools/user-guide/user-guide-shots.js` photographs the
real interface with made-up sample data.</sub>
