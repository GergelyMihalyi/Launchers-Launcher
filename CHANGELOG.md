# Changelog

Notable changes to this project. Format loosely follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning aims for
[SemVer](https://semver.org/spec/v2.0.0.html) but the project has had no external
users, so pre-1.0.0 history lives only in git.

The running version is shown in **Settings → System → Diagnostics** and comes
from `package.json`.

## [Unreleased]

## [2.1.0] - 2026-12-11

### Added

- **RecompLauncher closes after the game:** when a recomp you started from the launcher ends, RecompLauncher no longer stays open in
  the background — it is closed a few seconds later, once it has saved your playtime and save. To keep it open, set *Keep open after
  the game closes* to *yes* in its launcher menu (□ on its tile). It stays open anyway while one of its games runs or while it is
  still waiting for a game's files to be set up.
- **Turn off controllers when the launcher closes:** Settings → Controllers → *Turn off controllers when the launcher closes* (on by
  default). When you quit the launcher — holding ○ to leave Couch mode, PS + ○ or *Quit* in the system menu — it disconnects the
  Bluetooth controllers first. Until now only leaving Couch mode did this, and it could not be switched off; switch it off to keep
  the controllers connected after the launcher closes. A restart (e.g. after an update) leaves them alone.
- **Game strip at the bottom, with a page for each game:** Settings → Appearance → *Game strip at the bottom*. When it is on, the
  Games, Favorites and game collection strips sit at the bottom of the screen with only the selected game's picture and its name above
  them; when you step along, the selection stops in the middle of the screen and the strip slides under it until its end is in view,
  the background cross-fades to the next game's art, and the selected cover has a soft glow instead of a frame. □
  opens the game's own page instead of the details popup: its background, name, the *Launch game* and *open launcher* buttons,
  playtime, achievements and screenshots. Press ▼ once and every setting of the old popup is there (favorite, collections, launch
  options, cover, hide, frame generation, performance overlay, Proton …), with the game's details next to them; ▲ or ○ goes back up,
  ○ on the page goes back to the strip. *Keyboard layout* moved from Appearance to Controllers to make room.
- **Forget a Bluetooth device:** in Settings → Controllers → Bluetooth controllers and Sound → Bluetooth audio devices, △ on a paired
  device and △ again within 3 seconds removes it from the PC (as if it had never been paired) — to pair it again, use *Search for a
  new device*. The only controller you are holding cannot be forgotten while it is connected; a forgotten main controller sets the
  main controller back to *Any controller*.
- **Downloads in the top bar:** while a launcher is being installed or updated, or its covers or game details are downloading, its
  icon shows next to the controller badge with a small progress bar under it (the percentage when it is known). At most three icons,
  then "+N"; a finished download fills the bar and fades out, a failed one turns red first.
- **Uninstalled launchers are marked:** when a launcher's program is removed outside the launcher (a flatpak uninstalled in a
  terminal, a distro package removed, an AppImage deleted), its tile says *Not installed* with a faded icon — before, you only found
  out when it failed to start. ✕ opens its menu with *Install from Flathub…* first (or *Set the folder manually…* for a native
  program), *Launch* is still there under it. The launcher checks at startup, whenever you come back to it (at most once a minute)
  and right after a failed launch; Settings → Launchers shows *NOT INSTALLED* on its row too.
- **Missing system commands at startup:** if a command the launcher relies on is missing (pactl, flatpak, git, bluetoothctl …), a
  toast names it after the startup animation and points to Settings → System → Diagnostics, where it can be installed.
- **How busy the launcher keeps your PC:** Settings → System → Diagnostics → Version shows how often the launcher runs external
  commands (per minute, with the most frequent ones), and the log gets an hourly resource-use line.
- **Installed copies in Diagnostics:** Settings → System → Diagnostics → Version shows whether the files the installer copied outside
  the launcher's folder (the auto-start watcher in `/usr/local/bin`, its systemd units, the menu icon) still match the launcher's
  own — a differing one is named, with the command that copies it again.

### Changed

- **"Close apps on Couch mode" is now *Apps to close on controller start*:** the list only runs when switching on the main controller
  starts the launcher (not when you start it from its icon or at login), so the item says that, and it moved right under *Start on
  controller connect* in Settings → Couch mode. When *Start on controller connect* is off, a warning at the top of the list says it
  will not run.
- **The startup audio follows the startup display:** when you pick another startup display in Settings → Couch mode → Startup
  display & audio and the saved startup audio device was the old display's HDMI / DisplayPort sound, the launcher switches to the
  new display's own sound by itself and tells you so. If the new display has no sound of its own, a warning asks you to pick one.
  A USB headset, analog speakers or a Bluetooth device stays as you set it.
- **Longer "Recently played" strip:** the home screen's strip now holds your last 12 games (it was 8), and a launcher you
  played most of them in is no longer limited to its latest three.
- **RetroArch games at their real place in "Recently played":** they used to look as if all of them had just been played; now
  each one is placed by when you really played it last, taken from RetroArch's own runtime log (*Settings → Saving → Save
  Runtime Log*). Without that log, only the latest RetroArch game has a known time, the older ones fill the strip's free places.
- **Lighter on your PC while idle:** the screensaver uses about a third of the processor time it did (the icons and the clock now
  move as smooth GPU animations, the glow kept), and the launcher checks less often, and more cheaply, which launchers are running
  (not at all while the screensaver is up). Checking whether the added launchers are still installed is several times faster.
  The controller battery in the top bar is read with one quick system query — about a twentieth of the processor time it took, and a
  controller you connect is noticed the moment it appears instead of by a check every two seconds.
  With no controller switched on, the launcher no longer checks for controller input 20 times a second; it wakes when one appears.
  The Games panel's filter reads each emulator's playtime file and each Heroic store list once instead of once per game, and keeps
  the RetroArch systems' details in memory; DuckStation's game database is let go two minutes after its last use, and a setting
  saved with the value it already had is no longer written to disk.
- **Smoother long lists:** a RetroArch system with hundreds of ROMs in the Games panel now keeps only the covers around the focus on
  screen (like the ALL list already did), and stepping through a long Settings list no longer redraws the whole list on every press.
- **Quicker Wi-Fi and Bluetooth:** connecting to a Wi-Fi network you just picked no longer waits for a fresh network scan (up to
  ~6 s), and a Bluetooth search lists the found controllers and headphones with one system query instead of one per nearby device.
- **Faster launcher and game lists:** *Add launcher* checks which programs are installed with one Flatpak query instead of one per
  program, and the PCSX2 / DuckStation game lists look up the game titles about five times faster.
- **Bounded script logs:** the auto-start watcher's log and the Bluetooth trigger's log (Couch-mode entry writes it too) now stay
  under 1 MiB, with one `.1` backup — both go into a log export and a bug report.
- **Tighter security:** the launcher's screen refuses every web permission (camera, microphone, notifications, devices) — nothing
  in it needs one. *Settings → Launchers → "＋ Custom command"* no longer takes a program whose job is to run another command
  (`mangohud`, `gamemoderun`, `gamescope`, `prlimit`, `time`, `flatpak` by its path …): add the program itself.
- **Importing settings keeps your favorites and collections:** Settings → System → Settings transfer now adds the imported favorite
  games and game collections to the ones already on this PC instead of replacing them. A collection with the same name gets the new
  games added to it; the other settings in the file are still taken over as they are.

### Fixed

- **Only the controller you use rumbles:** with two controllers connected, the navigation rumble went to both — a DualShock 4
  lying on the table buzzed while you stepped with the other one. Now only the controller you last pressed a button on rumbles.
- **The Games panel opens with your NAS switched off:** when your game folder is on a network drive that is off or asleep, the panel
  used to show only its loader for about two minutes on every open. Now it opens within a few seconds with your Steam, Heroic,
  RetroArch and local emulator games; the games from the network folder appear when the drive answers.
- **PS combos no longer leak a press:** letting go of PS a moment before □ / △ / Select (PS + □ identify, PS + △ disconnect) no
  longer opens the card menu, the Games panel, Settings or the controller rename keyboard as well.
- **A failed Bluetooth pairing keeps your place:** the focus stays on the device you tried to pair, so pressing ✕ again retries it —
  it used to jump onto a paired controller, and ✕ disconnected that one.
- **Button layout help is up to date:** it no longer says that holding ✕ opens the card menu (□ does), it calls △ in the Games panel
  *Filters*, lists L2 / R2 on the home screen and the *recently added* sort.
- **Games panel keeps your place:** a Refresh (Start), a cover change or melonDS's list arriving late no longer jumps the focus to
  another game in ALL or inside a RetroArch system; melonDS games no longer go missing after you return to a RetroArch system.
- **A manual cover on a RetroArch game shows at once** in ALL, under the RETRO chip and in the system's grid (it kept the old picture
  until the launcher restarted); clearing it brings back RetroArch's own thumbnail.
- **The ALL list no longer shrinks to one store:** searching or filtering on another chip (STEAM, GOG, an emulator) left ALL showing
  only that chip's games — and none of RetroArch's — until the next refresh.
- **The game details card shows the cover you just chose** (it kept the old picture until reopened), and a game you hide while the
  Games panel is still loading stays hidden.
- **No unseen launch from the Games panel:** pressing ✕ while the panel was still loading (or on its "could not load the list"
  screen) launched the game focused the previous time. Coming back from a game started inside a RetroArch system under a △ filter
  (or with hidden ROMs there) now returns onto that game, not onto another one.
- **melonDS's "Its games" opens on its games:** it showed the ALL list, because the DS games load a moment later; the MELONDS chip now
  waits for them with a loader (also when the panel reopens where you left it). Hidden RetroArch games no longer show up in a search
  under the RETRO chip.
- **An error screen behind a running game no longer reacts to the game's buttons:** pressing ○ in the game could quit the launcher
  (and ✕ reload it) when an error happened in the background meanwhile.
- **The "going to sleep" warnings are visible:** the one-minute warning before the automatic sleep and the sleep timer's warning
  were drawn under the screensaver, so they never showed; they now appear on top of it.
- **Undo after removing two launchers in a row:** the "△ UNDO" message now always names the launcher △ brings back (it kept showing
  the first one while △ restored the second). A download chip whose icon is missing keeps the stand-in icon instead of turning blank
  on the next progress update.
- **Cancelling a launch no longer closes the game you were already playing:** if you came back to the launcher over a running game
  and cancelled the next game while it was still preparing (a sleeping NAS, a first start), the running game was closed too. Now
  only the new launch is cancelled. Switching to an already running Steam or Heroic over a game no longer lets that game's exit, or
  PS + Select, act on the wrong program, and a cancelled launch's late error no longer closes the next game's loading screen.
- **Quitting the launcher during a game no longer hides it at the next start:** if you quit the launcher while a game or a client
  was still running, the next start waited hidden for that program to end, with no TV switch-on.
- **A broken update is undone more reliably:** an update that fails a few seconds after the home screen appears, or whose screen
  keeps crashing, now goes back to the previous version by itself instead of looping into safe mode. If the update cannot be
  recorded safely (for example a full disk), it is not applied at all, and the Update screen says so instead of staying on *Updating…*.
- **The sleep timer no longer sleeps the machine twice:** if you put the machine to sleep yourself while the sleep timer was
  running, it used to suspend again some time after you woke it up. Now the timer ends if its time ran out during the sleep, and a
  short sleep before the deadline still keeps the original time. The timer's row also shows *Off* again once it has run out.
- **Settings → Launchers stays on the screen you are on:** when the launcher list changed in the background (an install finishing)
  while you were picking a program's folder, the list was drawn over the folder browser while the buttons still went to the browser.
  If the launcher list cannot be loaded, the view now says so instead of staying on the loading screen.
- **Re-running the setup wizard** without adding a launcher no longer hides the confirmation of your next launcher change (*Order
  saved*, *Launchers updated*). With your game folder on a sleeping network drive, the wizard's monitor, sound and controller lists no
  longer show up empty: a step waits for its list, so pressing ✕ through it can no longer clear your main controller.
- **The tips counter can be completed:** *Settings → Tips* counted a tip from the old home screen that could never appear.
- **A sleeping NAS no longer freezes the launcher:** when your game folder is on a network share whose server is asleep or off, these
  no longer hang the whole launcher: the automatic save backup after a game (melonDS saves next to the ROMs), the RPCS3 game list,
  your own ROM-folder sources, picking a folder in a folder browser, copying BIOS files (also into an emulator's BIOS folder that is
  itself on the share), the emulator setup's BIOS check, and RetroArch screenshots saved next to the ROM.
  They now give up after a few seconds instead.
- **No more unwanted actions from a held or waking button:**
  - Reopening *Startup output* or *Launchers* in Settings could act on the previous visit's row with the ✕ that opened it. Once it
    even switched the monitor.
  - Closing the search keyboard with Start no longer starts a full library refresh in the Games panel.
  - The button that wakes the screensaver no longer also launches the focused game.
  - The error screen's ✕ (reload) no longer launches the focused tile under it.
  - Opening Settings from the side menu with ✕ or ▶ no longer acts again inside Settings, and holding the ▶ that opens a category's
    list no longer changes the focused setting (for example the volume step).
  - Cancelling a new section's name with ○ or Start no longer closes the side menu or opens the power menu.
- **Sidebar fixes:** after moving to a game whose tile has fewer buttons, the strip's button row lost its focus and ✕ did nothing;
  deleting a *Programs* section shows only *Section deleted*, not *Order saved* as well.
- **No more stale lists:** while a RetroArch system loads, the previous system's games are no longer shown, so ✕ cannot start a
  game with the wrong core. *Update*, *Bluetooth* and *Diagnostics* no longer act on the previous visit's data while they reload.
- **A crash in the folder browser is fixed:** pressing a button before a folder's listing arrived brought up the error screen.
- **The folder browser waits for a slow folder properly:** while a folder on a sleeping network drive is being listed, ○ cancels the
  browser instead of leaving the screen under it, and the late listing no longer pops up over the screen you went to, or replaces a
  folder you opened meanwhile (*Emulator setup* could be left on a dead folder list). ○ in a launcher's *Which file is it?* list goes
  back to the folder browser again instead of leaving the whole flow.
- **Wording fixes:** the *ROM folder permissions* hint points to *Settings → Launchers*; the *hidden game* message says to restore
  it with △ *Filters → Hidden games*; the setup wizard's welcome lists its real steps; the Proton log switch also says where a Steam
  game's log goes (`~/steam-<appid>.log`); *Tips* names real gestures.
- **Settings → System fixes:** in *Log* the L2 / R2 filter label follows the filter even when no line matches; in *Transfer
  settings* a refused import file no longer leaves the screen loading with ✕ dead; after a failed *Update* the *Dependencies* section
  no longer says *Checking…* for good.
- *Open games* from a launcher's menu no longer opens the Games panel over something you opened while it was counting the games.
- **A cancelled launch stays cancelled:** holding ○ while a game was still being prepared (its ROM checked on a sleeping NAS, an
  emulator's first configuration written, a running Heroic closed) brought you back to the home screen, but the game still started a
  few seconds later. Now nothing starts.
- **Starting another game while one runs:** when you came back to the launcher over a running game and started a different one, the
  first game's playtime was lost, and quitting it brought the launcher back over the new game. Now the first session ends (with its
  playtime) the moment the new game starts.
- **Moving the launcher's folder and running `./install.sh` again** now takes effect at once: the menu icon and the controller
  start the launcher from the new place without a re-login.
- **Restarting the controller listener** (for example after an update of its script) no longer closes your programs and switches to
  TV mode when the controller is connected and the launcher is closed.
- **Start with the system keeps working after you move the launcher's folder:** the login entry kept the old folder, so nothing
  started. It is now corrected at the next start.
- **Home screen display fixes:** the screenshot viewer is readable in the light color scheme; opening Settings while the side menu
  was open no longer shows its clipped labels next to Settings; the clock and controller badge no longer stay bright over the
  launcher installer opened from Settings.
- **"Not played yet" knows the other versions of a RetroArch game:** a title you played in another region's version no longer shows
  as not played.
- **RetroArch games start in more cases:** a *Continue* entry of a game you started from RetroArch itself (not in a playlist) and,
  with a distro-packaged RetroArch, a system whose usual core is not installed no longer say *No core installed for this system* when a
  core that plays it is installed.
- **Your own MangoHud overlay stays visible** on a Steam game that runs MangoHud from its launch option, when frame generation caps
  its FPS under Zink — the cap used to hide the overlay.
- **Proton settings for Steam games on a second drive:** a game in another Steam library had no Proton row in its details, and the
  Proton switches never reached it.
- **Save restore fixes:** a RetroArch save folder written with a trailing `/` in `retroarch.cfg` is restored again (it was skipped,
  while the launcher still said *Saves restored*); melonDS saves kept next to your ROMs can be restored; and a restore that could not
  write everything back now says so. With the backup folder on a sleeping network drive, the automatic backups no longer pile up
  and slow the launcher down.
- **Bluetooth headphones and speakers stay in the list after pairing:** a pair of headphones (such as AirPods) or a speaker found by
  *Search for a new device* paired, then never showed among the Bluetooth audio devices, so it could not be connected from the launcher.
- **Wi-Fi and Bluetooth when you come back to the screen:** leaving *Wi-Fi* while it connects and coming back no longer lets a second
  connection start, which could switch you back to the old network afterwards. *Bluetooth* likewise keeps a running pairing (and the
  code to type) on screen; a second pairing started elsewhere now says *Another pairing is running* instead of locking the list for a
  minute. On *Wi-Fi*, moving away from a network (▲▼, ○) cancels the first △ of *forget*.
- **Bug reports hide the whole Wi-Fi name** even when it contains a controller's name (part of the network name stayed in the report).
- **Updates over SSH with your own key:** if the launcher's folder uses an SSH key configured for the repository
  (`core.sshCommand`), *Update* no longer says *offline* — the launcher used the default key instead.
- **The volume bar shows over every screen:** L1 / R1 changed the volume in Settings, the Games panel and the game details, but the
  bar showing the new volume was hidden under them.
- **On a 4K TV** the *No controller* bar and the tip bubbles no longer cover the button hints at the bottom of the home screen.
- **Leaving TV mode brings the sound back to your desktop speakers:** when your desktop sound comes from the desktop monitor (its
  HDMI or DisplayPort audio), leaving TV mode left the sound on the TV, because the monitor's audio was not back yet. Now the launcher
  waits a few seconds for it, and it never picks the TV's output as "the desktop". When the launcher starts on your only desktop
  monitor, it also remembers the sound output you use now, not one from an older session.
- **The menu icon brings the launcher up during a taken-over game:** after a launcher crash while a game ran, the launcher waited
  hidden until the game ended, and clicking its menu icon did nothing. Now it shows the launcher.
- **Data fixes:**
  - melonDS games keep their subtitle (*Tony Hawk's Downhill Jam*, not just *Tony Hawk's*), so games of one series no longer share
    a name.
  - An emulator you added from an AppImage keeps working after you replace the AppImage with a newer version: at the next start the
    launcher uses the new file instead of showing the emulator as not installed.
  - Cemu: of two Wii U games played on the same day, the earlier one no longer shows as the one played last.
  - A Steam game's store description, genres and year no longer vanish for three days when Steam answers a refresh with an empty
    or broken page (for example while it limits requests); the previous copy is kept.
  - PPSSPP homebrew: several homebrew apps in `PSP/GAME` no longer collapse into one row (most share the same placeholder game ID),
    and none of them takes a real game's playtime. Each such app is a new row now: a favorite, hidden mark or collection set on the
    old shared row has to be set again.
  - RPCS3 games in a folder whose name holds `&` (*Ratchet & Clank …*) show their title and cover instead of the bare game ID.
  - A manual cover or background chosen for a RetroArch game now shows (and can be removed) when its playlist's name holds a
    character such as `&` (*Arcade & Pinball*): it was saved to a folder the launcher never looked in.
  - Several Switch games in the same folder no longer disappear from Ryujinx's list: a game in your game folder's top level (or in a
    subfolder holding several games) took the title ID of another game's NFO file there, so a row could even start another game.
  - A slow Lutris start no longer empties the Lutris games and their *Recently played* entries for ten minutes.
  - *Recently played* keeps PCSX2, DuckStation and PPSSPP games while their game folder is asleep, instead of dropping them.
  - A game started while the covers of an earlier one were downloading no longer vanishes from *Recently played*, and gets its cover.
  - On a PC without a Bluetooth adapter, the controller battery and the Bluetooth settings no longer wait eight seconds on every check.
  - After a failed update is undone, *What's new* no longer announces it.
  - An update that cannot apply because the launcher's folder has its own commits is no longer offered — the Update view says
    what to do instead.
  - The progress of a launcher install from Flathub no longer jumps too high.
  - A setting whose change could not be applied (e.g. *Start with the system*) now really stays as it was.
  - `rom-dedupe` never moves the copy it keeps, even when a ROM folder is reached through a symbolic link too.
  - `rom-dedupe`: Ctrl+C during `--move` stops after the current file (it was ignored, and every file moved); a ROM reached by two
    paths and the disks of a multi-disk game (listed by an `.m3u`) are no longer moved; on a read-only ROM share the copies made into
    the quarantine folder are removed again.
- **No game list refresh while you play:** the launcher's background refresh of the game lists, if it was due when a game started,
  waits until you are back instead of reading your game folders next to the running game.
- **Games survive the launcher's background service:** a game, emulator or game client started from the launcher now runs on its own
  in the system, not as part of the launcher's auto-start service. Restarting or stopping that service (or the system closing it
  under memory pressure) no longer closes the running game, or a Steam or Heroic window the launcher opened.
- **The NEW badge works with big libraries:** with more than 5000 games (not counting RetroArch's), a newly added game never got
  its *NEW* badge, and every opening of the Games panel saved the settings file again.
- **Checking for updates cannot hide a password window:** with an SSH key that needed its passphrase, the update check opened a
  password window behind the launcher and then said *offline* after half a minute. Now it never asks — the check fails at once.
- **An update never throws away your own edits:** if you change files in the launcher's folder, an update started after the check
  now stops with the "local changes" message instead of going ahead, and undoing a failed update keeps your uncommitted changes.
- **Couch mode's own commands cannot block the start:** a command added by hand to run when Couch mode starts could keep the
  programs listed after it from closing (if it read input) or keep the launcher from starting at all (if it hung). Each command now
  runs on its own, for at most a minute.
- **The launcher starts after a power cut:** after the computer lost power while the launcher ran, the next start could be skipped
  for good — neither the controller nor the menu icon brought it up, because a leftover note said it was still running. That note
  now disappears with every restart, and the launcher also checks that the program it names really is the launcher.
- **A launcher crash during a game no longer covers it:** if the launcher stopped unexpectedly while a game ran, it restarted on top
  of the game (and switched the TV and sound outputs again), and that session's playtime was lost. Now it notices the running game,
  stays out of its way until you quit it, then comes back with the whole session's playtime — PS + Select still closes the game.
- **No more hang when a network game folder is asleep:** if a game list scan got stuck on an unreachable network folder (a sleeping
  NAS), quitting, restarting after an update or recovering after an error could hang forever — the launcher only came back once the
  NAS woke up. The stuck scan is now stopped outright, and the launcher quits and restarts at once. The RetroArch lists and the game
  details no longer wait behind a stuck folder scan, and a folder that timed out is left alone for five minutes instead of making
  every list refresh wait again.
- **Smaller robustness fixes:** Steam no longer shows as running after it was closed (when its old process number went to
  another program); holding PS + Select on a controller that the system sees twice (Steam Input, InputPlumber) closes
  the game once, not twice; pressing *Update* twice no longer runs two updates at once (the second could make a broken update
  impossible to undo); leaving Couch mode twice in a row switches the screen and sound back only once; downloads refuse a redirect
  from a secure to an insecure address.
- **Undoing a broken update undoes its packages too:** when an update that also changed the launcher's packages (Electron, for
  example) did not start and the launcher went back to the previous version, the new packages stayed. Now the old ones are put back
  before the previous version starts.
- **Save backups reach back a week:** with the automatic backup after every game, an evening of games used to push out every older
  backup, so a save that broke two days earlier had no good copy left. Besides the last five, the last backup of each of the past
  seven days is now kept too.
- **Notifications come back after a crash (KDE):** if the launcher stopped unexpectedly while a game ran with *Do not disturb* on,
  desktop notifications stayed muted for a day. Now they come back within a second.
- **The bug report hides Wi-Fi network names:** the names of the Wi-Fi networks you connected to or forgot are now replaced in the
  package's logs (with a short code, so lines about the same network still match), like device names and MAC addresses already were.
- **A launch that cannot start comes back with its error:** a game whose path or settings the system refused outright (for example a
  file name with an invalid character) could leave the launcher hidden with nothing running. Now the launcher stays and says why.
- **No surprise sleep after a clock change:** when the computer's clock jumped forward (the internet time correction after starting
  up, or a changed time), the automatic sleep could put the computer to sleep at once, without its one-minute warning, and the
  screensaver could appear right away. Idle time is now measured independently of the clock.
- **A sleeping network drive no longer freezes the launcher:** with the game folder or a game on a NAS that is asleep, opening a
  game's details, Settings → Games → Emulator setup or the first start of an emulator could stop the whole launcher (and every
  download) until the drive woke. The details now say *NOT RESPONDING* next to the file, the emulator setup says *not responding*
  next to the game folder, and everything else keeps working.
- **The launcher stays looked after after an update:** after a self-update, a settings restore or a restart in safe mode, the
  launcher is started again by its auto-start watcher, as at the first start — so a later crash restarts it again, and turning a
  controller off and on no longer runs the Couch-mode entry (closing the programs on its list) while the launcher is running.
- **Confirming a launcher restart from the Games panel:** when a game with MangoHud or frame generation needs its launcher (Heroic,
  RecompLauncher) to restart and you started it from the Games panel, the panel now opens again on that game, so ✕ starts it. Before,
  the panel closed, and ✕ started whichever game the home screen had selected.
- **RetroArch games in "recently played":** a RetroArch game you play again now comes first in the list. Before, if it was already
  the last one played in RetroArch, it kept its old time, so a game played since in another launcher stayed ahead of it.
- **Xbox controller buttons:** when the Xbox pad connects over Bluetooth without identifying itself (it happens on some connects),
  its buttons were in the wrong places — X did the triangle's job, Y and the Xbox button did nothing, so no Xbox-button combination
  worked. The launcher now maps them like any other connect.
- **Controller badge after disconnecting:** a controller you turned off or disconnected no longer stays in the top bar as an icon
  without a battery level.
- **Hidden indicators rest:** the warm-up indicator and a download's progress bar no longer keep animating while a menu or the
  Games panel covers them (a little less processor time).
- **More RetroArch covers:** a ROM hack with no box art of its own (dozens of *Super Mario Bros.* hacks, *Sonic* hacks) now shows
  the original game's cover, and so do old dumps named with the revision in the title (*Star Fox Rev 0*). They download like any
  other cover, also from the RetroArch menu's *Download missing covers* page.
- **Returning from a game no longer shows the desktop:** while you play, the launcher now waits behind the game instead of
  hiding. Closing the game goes straight to the *BACK TO THE LAUNCHER* screen, without even a moment of desktop, and that screen
  is shorter now (about 0.3 s instead of 1.5 s after the game has exited).
- **A launcher closed to the tray no longer strands you:** when Steam or Heroic closes its window but keeps running in the tray,
  the launcher's home screen comes back within 3 s (it used to wait up to 45 s on the *BACK TO THE LAUNCHER* screen), and
  *Back to the game* no longer hides the launcher over an empty desktop when the game has no window to go back to.
- **The launcher comes forward reliably after a game:** when something is left on screen after the game (a launcher's main window,
  an error dialog), the launcher now still takes the screen back — and so does the menu icon while a game is running.
- ***Back to the game* finds the game window:** for Steam and emulator games it looks for the game by its name first, so an
  emulator's own main window (RPCS3) no longer comes forward instead of the game, and the tile shows the game's name.
- **The Games panel's source chips come back when you scroll up:** in the cover grid, stepping back up to the top row from any
  column now scrolls the chip row back into view (it only did from the first column).
- **Steam and Lutris games:** the launcher no longer jumps back in front of a game that is still loading when Big Picture or
  Steam's *Launching…* window appeared first.
- **Starting a game right after the launcher lost the focus** (an error dialog, a refused focus): holding ○ cancels the launch
  again, and the launcher steps behind the game as soon as it appears instead of after 8 s.
- **A game that reopens its window** (Alt+Enter, a resolution change, a launcher window before the game) is put back in front if
  its new window opened behind the launcher.
- **Less video memory while you play:** the launcher waiting behind the game no longer keeps its whole screen in GPU memory.
- **A damaged settings file no longer wipes your setup:** if the settings file gets damaged (for example by a power cut), the
  launcher now restores it from the newest intact daily backup instead of starting empty — your launchers, favorites and per-game
  settings come back — and a message after the startup animation tells you which day's backup it used. A settings file broken while
  the launcher runs (a hand edit with a typo) no longer loses the settings either: the launcher keeps using the last intact ones,
  and its next save puts them back, the broken file kept beside it as `config.json.corrupt-…`.
- **No false "FORMAT CHANGED?" for Bluetooth:** Settings → System → Diagnostics no longer flags `bluetoothctl` when the Bluetooth
  adapter is merely off or restarting.
- **A frozen screen recovers by itself:** a self-update whose screen never comes up is now rolled back automatically, and a
  launcher screen that stopped reacting to the controller reloads itself within about half a minute.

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

[Unreleased]: https://github.com/GergelyMihalyi/Launchers-Launcher/compare/v2.1.0...HEAD
[2.1.0]: https://github.com/GergelyMihalyi/Launchers-Launcher/releases/tag/v2.1.0
[2.0.0]: https://github.com/GergelyMihalyi/Launchers-Launcher/releases/tag/v2.0.0
[1.1.1]: https://github.com/GergelyMihalyi/Launchers-Launcher/releases/tag/v1.1.1
[1.1.0]: https://github.com/GergelyMihalyi/Launchers-Launcher/releases/tag/v1.1.0
