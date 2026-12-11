<p align="center">
  <img src="assets/logo/logo-wordmark.svg" alt="Launchers Launcher" width="420">
</p>

<h1 align="center">Launchers Launcher</h1>

<p align="center">
  <strong>Your games. Your TV. One controller.</strong>
</p>

<p align="center">
  A controller-first living-room gaming launcher for Linux.
</p>

Launch your games, switch to Couch mode, and control your living-room gaming setup — all from the sofa, with a controller.

Launchers Launcher brings Steam, Heroic, Lutris, RetroArch and multiple emulator libraries together in one full-screen, controller-driven interface. It can also automate your TV setup: switch displays and audio outputs, power on your TV through HDMI-CEC, and start the launcher when your Bluetooth controller connects.

**No mouse required. No need to remember which launcher has which game. Just pick up your controller and play.**

![The home screen driven by a controller: the recent games strip with each game's details, the Launchers and Multimedia sections, the side menu](docs/user-guide/clips/home.webp)

*The clips show the real interface with made-up sample games; the button in the bottom-right corner is the one being pressed.*

## Why Launchers Launcher?

This launcher was created because I'm lazy.

I was too lazy to grab a mouse every time I wanted to launch a game from a different launcher.

I was too lazy to turn on the TV, switch the audio output, and take care of all the other things every time I sat down in front of it.

I was too lazy to look for the TV remote.

I was too lazy to browse through games in emulators that didn't have a proper library feature (melonDS).

I was too lazy to search for my most recently played games in each emulator.

I was too lazy to remember which launcher or emulator I needed to open.

All I wanted was to pick up my controller and play.

And that's how Launchers Launcher was born — **out of pure laziness**.

## Features

### One library for your games

Bring your games together in one controller-friendly interface.

- **PC game launchers:** Steam, Heroic and Lutris.
- **Retro gaming:** RetroArch playlists (the missing covers of a whole system downloaded in one go) and supported emulator libraries.
- **Supported emulators:** Ryujinx, PCSX2, DuckStation, PPSSPP, Dolphin, Cemu, RPCS3 and melonDS.
- **Easy emulator setup:** one game folder for every emulator (ES-DE / EmuDeck layout), BIOS files copied where each emulator looks,
  a starting configuration for a fresh DuckStation / PCSX2, RetroArch playlists built for you, and a checklist of what is missing.
- **PC recompilations:** RecompLauncher games.
- **Custom apps and launchers:** add your own applications to the home screen, in your own menu sections.
- **Game details:** cover art, description, genre and year, screenshots, Steam achievements and playtime.
- **Quick access:** recently played games, favourites in your own order, your own game collections and a dedicated Games panel with
  search and filters (platform, genre, players on one machine, not played yet); optionally the game strip at the bottom, with a page
  for each game.
- **Custom covers:** replace missing or incorrect artwork.

<p align="center">
  <img src="docs/user-guide/clips/games-panel.webp" alt="The Games panel: every game in one list, the Steam games as a cover grid, a favourite set by holding the button, the genre filter" width="49%">
  <img src="docs/user-guide/clips/search.webp" alt="Searching the Games panel with the on-screen keyboard: the list narrows to the matching games" width="49%">
</p>

### Per-game tuning

- **Frame generation** with lsfg-vk and Lossless Scaling (2× / 3× / 4×), with a setup wizard.
- **Performance overlay** (MangoHud) with layouts and a live preview.
- **Proton switches** for Heroic and Steam games: Wayland, HDR, FSR4 and more.

Each can be set globally and per game; your own MangoHud and lsfg-vk configuration files are left untouched.

![The game strip at the bottom: the selected game's art fills the screen, the game's own page opens with its buttons and stats, below it every per-game setting](docs/user-guide/clips/game-page.webp)

### Couch mode automation

Turn your desktop gaming PC into a living-room console.

- Switch to your saved display and audio output.
- Power on your TV through HDMI-CEC, when supported.
- Automatically start the launcher when a Bluetooth controller connects.
- Close the desktop applications you chose (flatpak apps and native programs) when entering Couch mode.
- Restore your previous desktop setup when leaving Couch mode.

### Designed for controllers

The interface is built around gamepad navigation.

- Navigate menus and launch games without a mouse.
- Pair Bluetooth controllers and headsets, PIN devices included (on-screen keyboard); rename or forget them.
- Choose a main controller to trigger Couch mode.
- Customize the interface size, colour scheme (five palettes, OLED black and light among them), the on-screen keyboard layout (alphabetical, QWERTY or QWERTZ), navigation sounds and rumble.
- Use reduced motion and high-contrast options.

![Settings with a controller: the categories, the Controllers items, the button layout help, a switch turned on in place](docs/user-guide/clips/settings.webp)

### More useful features

- English and Hungarian interface.
- Emulator save backups and restore.
- Optional automatic save backups.
- Background updates of the added launchers, so no updater pops up when a game starts.
- Download indicator in the top bar: the icon of the launcher being installed or updated, or whose covers and game details are
  downloading, with a small progress bar under it.
- Wi-Fi network picker.
- Passive usage statistics.
- Idle screensaver with bouncing icons and a clock.
- Built-in diagnostics, log viewer and a one-press bug report package.
- A launcher whose program was uninstalled is marked *Not installed* on its tile, with *Install from Flathub* in its menu; a missing
  system command (pactl, flatpak, git …) is reported at startup.
- A duplicate-ROM clean-up tool for RetroArch collections (`npm run rom-dedupe`): finds identical copies across folders and moves the
  surplus ones into a quarantine folder, reversibly.
- First-run setup wizard.

## Requirements

Launchers Launcher is an Electron application designed primarily for **KDE Plasma on Wayland**. **GNOME on X11 and Wayland** is also supported, with some limitations.

The installer can install missing system packages and download a compatible Node.js version locally if needed.

| Requirement | Fedora | Arch | Debian / Ubuntu |
| --- | --- | --- | --- |
| Node.js 24+ / npm | Installed by `install.sh` if missing or too old | Same | Same |
| Desktop session | KDE Plasma 6 (Wayland) or GNOME (X11 / Wayland) | Same | Same (Kubuntu 24.04 ships Plasma 5: not supported) |
| `git` | `git` | `git` | `git` |
| `kscreen-doctor` (KDE only) | `libkscreen` | `libkscreen` | `libkscreen-bin` |
| `pactl` | `pulseaudio-utils` | `libpulse` | `pulseaudio-utils` |
| `bluetoothctl` | `bluez` | `bluez-utils` | `bluez` |
| `gdbus` | `glib2` | `glib2` | `libglib2.0-bin` |
| `ncat` (auto-start only) | `nmap-ncat` | `nmap` | `ncat` |
| `flatpak` (for Flatpak apps) | `flatpak` | `flatpak` | `flatpak` |
| `zstd` (smaller save backups) | `zstd` | `zstd` | `zstd` |

### Optional integrations

| Feature | Requirement |
| --- | --- |
| TV power-on / volume over CEC | HDMI-CEC adapter (`/dev/cec*`), `cec-ctl` (from `v4l-utils`), `cec-toolbox`, and membership in the `video` group |
| Steam games | Steam, native (`~/.steam`) or Flatpak (`com.valvesoftware.Steam`) |
| Heroic games | Heroic, native or Flatpak (`com.heroicgameslauncher.hgl`) |
| RetroArch ROMs | RetroArch, native or Flatpak (`org.libretro.RetroArch`), with scanned playlists |
| Frame generation | lsfg-vk 2.x (the setup wizard installs it) and Lossless Scaling, bought on Steam |
| Performance overlay | MangoHud |
| Proton switches | GE-Proton or a fork of it (Valve's Proton ignores them) |

Most desktop GPUs have **no HDMI-CEC hardware**. The launcher works without it, but TV power and volume controls will not be available.

## Installation

### Quick install

Run this command in a terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/GergelyMihalyi/Launchers-Launcher/main/get-launchers-launcher.sh | bash
```

To answer every installer prompt with yes:

```bash
curl -fsSL https://raw.githubusercontent.com/GergelyMihalyi/Launchers-Launcher/main/get-launchers-launcher.sh | bash -s -- --yes
```

### Manual installation

```bash
git clone https://github.com/GergelyMihalyi/Launchers-Launcher.git ~/launchers-launcher
cd ~/launchers-launcher
./install.sh --dry-run     # Preview the installation steps
./install.sh               # Install packages, Node.js, npm dependencies and menu entry
```

**Install location:** `~/launchers-launcher` is only the default — the one-line installer asks for the folder (or set
`LAUNCHERS_LAUNCHER_DIR=/path/to/folder` before it), and a manual clone can go anywhere. The folder must be writable by you
(the built-in updater pulls into it) and its path must not contain spaces or special characters (`% | & \ " ' $` and backtick).
The installer writes the actual path into the menu entry and the systemd units; after moving the folder, run `./install.sh` again
from the new place.

The installer:

- Lists missing system packages and installs them after confirmation (`apt-get`, `dnf` or `pacman` via `sudo`).
- Downloads the official Node.js build into `~/.local/share/launchers-launcher/node` if the installed version is missing or too old. This does not require `sudo`; the download is SHA-256 checked.
- Adds the Flathub remote for the current user and offers to add the `video` group if a CEC device is detected.
- Does not modify autologin or SDDM settings.
- Supports `--no-packages`, `--yes` and `--uninstall`.

If a dependency is still missing later, use **Settings → System → Diagnostics → Install missing**. This uses PackageKit (`pkcon`, falling back to `pkexec`) and may require a keyboard to enter your password.

You can also run the application without the installer:

```bash
npm install
npm start
```

### First launch

The setup wizard guides you through:

1. Interface language.
2. On-screen keyboard layout (alphabetical, QWERTY or QWERTZ).
3. Launchers and emulators to add.
4. Game folder (when you chose an emulator): one folder with a subfolder per system.
5. Startup monitor.
6. Audio output.
7. Main controller.
8. Button layout.

The last step lists what is missing and installs the chosen emulators from Flathub in one go. For a program already on the machine
elsewhere (e.g. a downloaded AppImage) you can give its path on the Launchers step instead; AppImages in `~/Applications`,
`~/AppImages` and `~/.local/bin` are found automatically.

Every step can be skipped. You can run the wizard again at any time from **Settings → System → Setup wizard**.

<p align="center">
  <img src="docs/user-guide/clips/setup-wizard.webp" alt="The setup wizard step by step: language, keyboard layout, launchers, game folder, monitor, audio output, main controller, button layout, done" width="360">
</p>

Settings and the wizard are controller-driven. Keyboard fallback is available for the home screen (the arrows move, Enter launches, Esc opens / closes the menu) and basic wizard navigation (Up / Down, Enter and Esc).

## Auto-start when a controller connects (optional)

The installer can configure this for you. It uses two `systemd --user` units:

1. **Watcher:** starts the launcher (`bin/start.sh`), owns a Unix socket and restarts the launcher after a crash.
2. **Bluetooth trigger:** listens for controller connections through BlueZ D-Bus and triggers Couch mode.

For a headless or cold boot where the trigger must run before login, enable lingering for your user:

```bash
loginctl enable-linger "$USER"
```

This is not needed when using kiosk autologin.

## User guide

The [User Guide](docs/user-guide/README.md) includes screenshots, setup instructions and additional usage details.

Useful topics:

- [Save backups](#save-backups)
- [Custom covers](#custom-covers)
- [Machine-specific settings](#machine-specific-settings)
- [Platform notes](docs/dev/platforms.md)

## Save backups

Open **Settings → System → Back up game saves** to back up supported emulator save folders, including memory cards, saved data and save states.

Supported systems include RetroArch, PCSX2, DuckStation, PPSSPP, Dolphin, Cemu, Ryujinx, RPCS3 and melonDS.

Backups are saved as `launchers-launcher-saves-<date>.tar.zst` (or `.tar.gz` if `zstd` is unavailable) in a folder you choose. An external drive can be used. The last five backups are kept.

Automatic backups can be configured to run after a game session or daily. When restoring a backup, the launcher first creates a safety backup of the current saves.

## Custom covers

To replace a missing or incorrect cover, place an image in one of these locations:

```text
~/Pictures/launchers-launcher/covers/<source>/<id>.png
~/Pictures/launchers-launcher/covers/retroarch/<system>/<title>.png
```

The supported image formats are PNG, JPG, JPEG and WebP.

`<source>` is the launcher ID (for example `steam`, `heroic`, `lutris`, `ryujinx`, `pcsx2`, `cemu`, `rpcs3`, `ppsspp`, `dolphin`, `melonds` or `duckstation`). `<id>` is the game's ID, such as a Steam app ID, Heroic app name or emulator serial / title ID.

The exact path for a game is shown in its details view (hold ✕ on a game in the Games panel). Custom covers are used throughout the interface and picked up on the next refresh; no restart is needed.

## Machine-specific settings

Machine-specific configuration is stored in:

```text
~/.config/launchers-launcher/config.json
```

Review these settings after installation:

| Setting | Description |
| --- | --- |
| `display` | Display connector and audio sink names. Configure these in **Settings → Couch mode → Startup display & audio**. The desktop-restore profile is captured on first launch. |
| `tvMode` | Applications to close and pre-commands to run when Couch mode starts (the key keeps the mode's former name, TV mode). |
| `mainController` | The paired controller allowed to trigger the launcher. An empty value allows any controller. |
| `display.tvIsStartupMonitor` | Forces CEC power-on at launch, useful with AVR pass-through or an always-on TV. |
| `display.cecTarget` | CEC logical address for volume, mute and power. Default `0` is the TV; `5` is an AVR / soundbar Audio System. |
| `display.standbyOnExit` | When `true`, puts the TV into standby when leaving Couch mode (Circle-hold). |

If no HDMI-CEC device (`/dev/cec*`) is present, TV-control UI and hints are hidden automatically.

CEC power-on normally runs only when the CEC adapter's connector matches the startup monitor, unless `display.tvIsStartupMonitor` overrides this behaviour.

## CEC-tested TVs

CEC behaviour varies by manufacturer and hardware. So far, the following setup has been tested:

| TV | Power on | Volume ± | Mute |
| --- | --- | --- | --- |
| LG TV (author's setup, AMD `amdgpu` CEC) | Yes | Yes | Yes |

If you get HDMI-CEC working with another TV, a pull request adding your setup to this table is welcome.

## Development

There is no build step, bundler or frontend framework.

- `main.js` — Electron main process; connects services, window, IPC and application lifecycle.
- `lib/**` — I/O logic grouped by area (`ipc/`, `launchers/`, `launch/`, `output/`, etc.). This code does not import Electron and can be unit-tested.
- `renderer/**` — UI, using plain JavaScript files.
- `docs/dev/` — architecture, module notes and platform / hardware details.

Run the tests:

```bash
npm test
```

To update, use `git pull` or **Settings → System → Update**. The in-launcher updater performs a fast-forward-only pull, relaunches the application and rolls back to the previous commit if the new version does not start. Updates are logged in [CHANGELOG.md](CHANGELOG.md).

## Contributing

Bug reports, compatibility reports and pull requests are welcome.

If you get Launchers Launcher working with a different TV, HDMI-CEC adapter, desktop environment or controller, sharing your setup would be especially helpful.

See [CONTRIBUTING.md](CONTRIBUTING.md) before submitting changes.

## Security

For security-related reports, see [SECURITY.md](SECURITY.md).

## Limitations

- **Desktop environments:** KDE Plasma on Wayland is the primary path. GNOME on X11 and Wayland works with limitations: foreground-window activation is unavailable, and launcher-window movement is restricted on Wayland. See [Platform Notes](docs/dev/platforms.md).
- **Hardware testing:** The project has been tested on a limited number of machines, including KDE / Wayland with an AMD GPU and LG TV over HDMI-CEC, and Debian GNOME / X11 on an older laptop. Tested controllers include DualSense, DualShock and Xbox controllers.
- **HDMI-CEC:** Behaviour depends on the TV, GPU and adapter. Most desktop GPUs do not include CEC hardware.
- **Updates:** Updates are delivered through Git (the in-launcher Update screen or `git pull`). There is currently no packaged AppImage release; this would conflict with the repository-based self-update model.
- **CEC volume feedback:** TVs do not reliably report volume levels, so CEC volume and mute controls do not provide numeric feedback.

## License

Launchers Launcher is released under the [MIT License](LICENSE).

Third-party material:

- Launcher icons in `assets/icons/` are trademarks of their respective owners, bundled for identification only. They are not covered by the MIT license and are removed on request.
- The application is built on [Electron](https://www.electronjs.org/) (MIT).
