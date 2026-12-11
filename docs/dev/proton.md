# Proton switches (Heroic and Steam games)

GE-Proton reads a set of `PROTON_*` environment variables: the Wayland driver, HDR, the FSR 3.1 → FSR4 upgrade and others. The
launcher lets the user set these with a controller: a global default for each switch, and a per-game override in the game's details
view. Like MangoHud and frame generation, this is **env only**. Heroic's and Steam's own config is read, never written. A Steam game
gets the env through a one-line wrapper in its Steam launch option ([Steam games](#steam-games)); the same wrapper carries MangoHud
and frame generation to Steam games.

- [What it does](#what-it-does)
- [How a launch gets it](#how-a-launch-gets-it)
- [The switches](#the-switches)
- [Value rows](#value-rows)
- [Heroic's own switches](#heroics-own-switches)
- [Steam games](#steam-games)
- [Cover badge](#cover-badge)
- [Verified facts and gotchas](#verified-facts-and-gotchas)
- [Known limits](#known-limits)

## What it does

- **Settings → Games → Proton** (`renderer/settings/games/settings-proton.js`, the `createMultiToggleSubview` factory): one on/off row per
  switch. These are the global defaults, **all off** unless set. The rows come from main as the keys of the `protonDefaults` pref,
  in table order, so the renderer holds no copy of the table.
- **Game details view of a Heroic or Steam game** (`renderer/games-panel/games-panel-proton.js`): a **"Proton" row** listing the switches the
  game will run with (`Proton: Wayland · FSR4`, or "nothing on"). It shows only when the game's runner is Proton. ✕ opens the switch
  list inside the view:
  - The first line is the runner (`Runner: GE-Proton10-34`). A note above the list says when the switches will not work
    (`protonListWarning`): a Steam game without the wrapper in its launch option, a Steam tool that is not installed, a runner that is
    not GE-Proton or a fork.
  - Each switch row cycles Default → On → Off with ✕. "Default" says which way the global default goes.
  - A row's notes show the client's own value of the same variable (`in Heroic: on` / `in the Steam launch option: on`), and a
    missing requirement (`no effect without Wayland`).
  - The focused switch's one-line explanation sits under the list (`proton.swHint.<id>`).
  - **Value rows** sit indented right under the switch they need: the Wayland monitor under Wayland, the FSR4 version under FSR4
    ([Value rows](#value-rows)). ✕ steps automatic → each choice → automatic. Per game only: there is no global default for them.
  - ○ goes back to the card.
- **Stored:** `protonDefaults` `{ <switch id>: boolean }` (a field-level merge, like `feedback`; it travels over the generic
  `get-pref`/`set-pref` channel). `protonGames` `{ "heroic-game-<appName>" | "steam-game-<appid>": { <switch id>: boolean } }` holds the per-game choices;
  a switch with no entry follows the default, and an empty game entry is removed. Both keys are portable (`config-transfer`).
  `protonGameValues` `{ <game key>: { <value id>: string } }` holds the value rows (no field = automatic). It is **not** portable: a
  connector name and the FSR4 version that suits the GPU belong to the machine.

Main side:
- `lib/proton/proton-switches.js` (pure): the `PROTON_SWITCHES` and `PROTON_VALUES` tables and the resolution (`resolveProtonSwitches`,
  `resolveProtonValues`, `protonSwitchEnv`).
- `lib/proton/proton-store.js`: the three config keys.
- `lib/proton/proton-game-state.js`: a game's state — the owning client (the `CLIENTS` table: Heroic, Steam), its runner and the
  resolved switch / value rows (from the client's own config + the stored choices); a config read error = no runner, logged.
- `lib/proton/proton-value-options.js`: the value rows' choices (the active monitors, GE-Proton's cached FSR4 versions). `lib/prefs.js` `PREFS.protonDefaults` points at its `defaults`/`setDefaults`.
- `lib/proton/heroic-proton-config.js`: what Heroic itself does for the game (read-only).
- `lib/proton/steam-proton-config.js`: the same for a Steam game — its Proton tool, its launch option's own env, the wrapper (read-only).
- `lib/proton/proton-logo.js`: Proton's logo for the cover badge, from the Steam cache.
- `lib/ipc/proton-ipc.js`: `get-proton-game` (+ the value rows with their `options`), `set-proton-game`, `set-proton-game-value`,
  `get-proton-games` (the cover badge), and `launchEnv(key)`. It is registered inside
  `registerGamesDomainIpc` (`lib/ipc/ipc-groups.js`), and its `launchEnv` is the third item of `launchEnvs`. The clients are the
  `CLIENTS` table of `proton-game-state.js` (`heroic` / `steam`: the key → the client's id of the game, and what the client itself
  sets) — a new client is a row.

## How a launch gets it

`proton-ipc` `launchEnv(key)` is one of the `envProviders` of `lib/launch/game-launch-env.js`.
1. It returns `{}` for anything but a `heroic-game-<appName>` / `steam-game-<appid>` key whose runner is Proton.
2. Otherwise it returns `<ENV>=1` for every switch that is on (the game's choice, else the default) and not blocked by its
   requirement, then `<ENV>=<value>` for every value row that is set and whose switch is active.
3. It skips a variable that the client sets itself. Heroic's env reaches the game after ours and wins, and an env we add for nothing
   would close a running Heroic for nothing. A Steam game's own launch option (`PROTON_ENABLE_HDR=1 … %command%`) wins the same way.

The env travels the same way as MangoHud's and frame generation's (see
[launching.md](launching.md#heroic-with-frame-generation-or-mangohud)): it goes on a **fresh** Heroic process. An already running
Heroic is closed after the user confirms. **Because the defaults are off, a Heroic game with no switch on still launches through a
running Heroic as before.**

## The switches

A new switch is one row in `PROTON_SWITCHES` plus its `proton.sw.<id>` and `proton.swHint.<id>` i18n keys in both languages. The
`test/proton/proton-switches.test.js` test checks that the keys exist. `requires` names another switch that must be on, in our
resolution or in Heroic's env. `value` = the env value that turns it on (default `1`; with a `value`, only that value in the client's
own env counts as on — `heroicOn`); `anyProton` = read by the graphics stack, not by Proton (works with Valve's Proton too).

| id | env | What GE-Proton does with it |
|---|---|---|
| `wayland` | `PROTON_ENABLE_WAYLAND` | `wayland` compat flag → Wine's Wayland driver (only when `WAYLAND_DISPLAY` is set) |
| `hdr` | `PROTON_ENABLE_HDR` (requires `wayland`) | `hdr` → `DXVK_HDR=1`. GE-Proton 11 calls it a legacy opt-in: it detects HDR from the Wine Wayland output on its own |
| `fsr4` | `PROTON_FSR4_UPGRADE` | FSR 3.1 → FSR4: downloads `amdxcffx64.dll` at launch. Only for FSR 3.1 games |
| `fsr4Indicator` | `PROTON_FSR4_INDICATOR` | `fsr4hud` → `FSR_WATERMARK=1`, `FSR_FG_WATERMARK=1` (shows whether FSR4 really runs) |
| `xess` | `PROTON_XESS_UPGRADE` | `xess` → a newer XeSS DLL (protonfixes `setup_upscalers`) |
| `ds5AsDs4` | `PROTON_SONY_DUALSENSE_AS_DUALSHOCK4` | winebus: *"exposing DualSense hidraw controller … directly as DualShock 4"* — for a game with DS4 support but none for DS5 (GE sets it itself for a few Steam app ids) |
| `sonyXinput` | `PROTON_SONY_HIDRAW_XINPUT` | winebus: *"mapping Sony hidraw controller … to XInput"* — the game sees an Xbox pad (Xbox prompts) |
| `pipewire` | `PROTON_ENABLE_PIPEWIRE` | `pipewire` → `WINE_AUDIO_DRIVER=pipewire,pulse,alsa` (winepipewire.drv) |
| `log` | `PROTON_LOG` | troubleshooting: logging to `$PROTON_LOG_DIR/steam-$SteamGameId.log` (an old file of the same name is deleted at launch), with verbose `WINEDEBUG` / `DXVK_LOG_LEVEL` / `VKD3D_DEBUG` defaults (`setdefault` — Heroic's own `WINEDEBUG=+fixme` stays) |
| `wined3d` | `PROTON_USE_WINED3D` | troubleshooting: `wined3d` → OpenGL instead of DXVK for D3D 9-11. The Vulkan layers (MangoHud, frame generation) then get nothing |
| `noNtsync` | `PROTON_NO_NTSYNC` | troubleshooting: `nontsync` → no `WINENTSYNC`, falls back to fsync/esync |
| `zink` | `MESA_LOADER_DRIVER_OVERRIDE=zink` (`value`, `anyProton`) | not Proton: Mesa runs OpenGL on Vulkan (Zink), so an OpenGL game presents through Vulkan and the Vulkan layers work on it — frame generation, MangoHud. D3D games (DXVK / VKD3D) are untouched. Verified on Brotato, 2026-12-03 — also as the switch from the launcher (plain wrapper line: the env file had it, lsfg-vk initialized, MangoHud showed; [frame-gen.md](frame-gen.md#known-limits)); the FPS cap goes through MangoHud's `fps_limit` at the output rate ([frame-gen.md](frame-gen.md#known-limits)) |

The two Sony switches only matter for a Sony pad; GE reads them in `winebus` (not in the `proton` script, verified in GE-Proton11-11).
**Where the Proton log goes under Heroic:** Heroic sets `PROTON_LOG_DIR` and `SteamGameId=heroic-<install folder name>` on the launch
line (seen in `launch.log`). The flatpak's `PROTON_LOG_DIR` is `~/.var/app/com.heroicgameslauncher.hgl`, so the file is e.g.
`~/.var/app/com.heroicgameslauncher.hgl/steam-heroic-APlagueTale.log`. The switch hint names both places: Heroic's data folder, and `~/steam-<appid>.log` for a Steam game.

**Removed: `PROTON_USE_SDL` / `PROTON_PREFER_SDL`** ("SDL controller", user test 2026-12-03: the DualSense stopped working in a
Heroic game). The cause, from GE-Proton11-11's own files:
- `sdlinput` sets `PROTON_DISABLE_HIDRAW=1`, so winebus.sys drops the pad's hidraw device.
- winebus.so's SDL bus skips Sony pads: *"ignoring SDL Sony controller %s; hidraw handles native reports."*
- So a DualSense / DualShock is on neither bus.

It is not needed either. GE 11 keeps Sony pads on hidraw and adds an automatic XInput fallback (`PROTON_SONY_AUTO_XINPUT=1`, the
script's default), so an XInput-only game sees the pad as well. `test/proton/proton-switches.test.js` keeps the switch out.

## Value rows

Two GE variables take a value instead of `1`. They are the `PROTON_VALUES` table (`lib/proton/proton-switches.js`): `id`, `env`,
`requires` (the switch the row needs and sits under) and `pattern` (a valid value — it ends up in an env line: Heroic's env, the Steam
env file). A new value row = one table row + `proton.val.<id>` / `proton.valAuto.<id>` / `proton.valMissing.<id>` / `proton.valHint.<id>`
in both languages + its choices in `proton-value-options.js`.

| id | env | needs | choices | automatic (not set) |
|---|---|---|---|---|
| `waylandMonitor` | `PROTON_WAYLAND_MONITOR` | `wayland` | the **active** outputs' connectors (`lib/output/displays.js` `listMonitors`; label "DP-3 — 2560×1080") — Wine's Wayland driver sees only those | GE asks its bundled `xrandr` for the primary output: on KDE the priority-1 output, which the launcher's startup monitor already is |
| `fsr4Version` | `PROTON_FSR4_UPGRADE` (the fsr4 switch's own env: the version replaces its `1`) | `fsr4` | the `fsr_40_drv` versions (not the dev builds) of GE-Proton's upscaler manifest, newest first | the newest |

What GE does with them (read in GE-Proton11-16, 2026-12-05):
- `PROTON_WAYLAND_MONITOR` → `WAYLANDDRV_PRIMARY_MONITOR`, only with the Wayland driver on. Without it GE runs `xrandr` and takes the
  `connected primary` line. A connector that is not there is passed on as is (expected: Wine falls back to its own pick — untested).
- `PROTON_FSR4_UPGRADE`: `check_environment` treats any value but `0` as on. protonfixes `get_version` takes any value but `0`/`1` as a
  version, matched as a substring against the manifest's `version` fields; no match → the newest. So a stale version still works.
- **The manifest is GE-Proton's, and we only read it.** protonfixes downloads `https://loathingkernel.github.io/proton-upscalers/manifest.json`
  at a launch with an upscaler and caches it in `<XDG cache>/protonfixes/upscalers/manifest.json` (~160 KB; parsed again only when its
  mtime/size changes). The three caches read: `~/.cache` (host: native Steam, native Heroic), `~/.var/app/com.heroicgameslauncher.hgl/cache`
  and `~/.var/app/com.valvesoftware.Steam/cache`; their versions are merged. **Before GE ever ran FSR4 on the machine there is no
  list**: the row only offers automatic, and the hint says why. On this machine (2026-12-05) it lists 4.0.0 and 4.1.1.

The details row's label shows an active value after its switch: `Proton: Wayland HDMI-A-1 · FSR4 4.0.0`. A stored value that is no
longer offered (a monitor unplugged, a version gone from the list) still shows, with a "not connected" / "not on GE-Proton's list"
note, and the next ✕ goes back to automatic. A client that sets the same variable itself wins, like with the switches (the row notes
`in Heroic: …`). A failed choices lookup (`listMonitors`, the manifest) leaves the rows without choices; it never fails the payload.

Ideas not in the table yet. All of them exist in the GE-Proton11-16 script.
- Display: `PROTON_FORCE_HDR` (HDR on an output KWin reports as SDR — the README warns of faded colours and hangs on real SDR
  monitors), `PROTON_NO_WM_DECORATION`.
- NVIDIA only: `PROTON_DLSS_UPGRADE`.

## Heroic's own switches

Heroic 2.22 has a per-game "Wine-Wayland" and "HDR" switch. Its `setupWineEnvVars` (read in `app.asar`) does this:
- With a Proton runner, `enableWineWayland` → `PROTON_ENABLE_WAYLAND=1`, and `+ enableHDR` → `PROTON_ENABLE_HDR=1`.
- With a Wine runner it sets `DISPLAY=""` / `DXVK_HDR=1` instead.

The game's "Environment variables" list (`enviromentOptions`, Heroic's own spelling) is added on top. `heroic-proton-config.js`
rebuilds this env from:
- `GamesConfig/<appName>.json` → `<appName>` (a never-configured game's file is `{}`),
- laid over `config.json` → `defaultSettings`.

The row then shows Heroic's value, and a Heroic-side Wayland counts for the HDR requirement.

## Steam games

A Steam game is launched with `steam://rungameid/<appid>` on the running client, so no env of ours reaches it that way. Instead the
user puts **one line** into the game's Steam launch option, once:

```
/home/<user>/.local/share/launchers-launcher/steam-env.sh %command%
```

The wrapper (`bin/launchers-launcher-steam-env.sh`) reads `steam-env/<SteamAppId>.env` next to itself, exports each `NAME=value` line
that is **not already set**, appends each `NAME+=value` line to its `:` list (once — MangoHud's OpenGL shim to the `LD_PRELOAD` Steam
sets; an env provider returns it as an `NAME+` key when asked with `hostPreload`), and `exec`s the game. Nothing is evaluated; a missing file or a bad line just starts the game. So every
per-game env feature reaches Steam games: the Proton switches, MangoHud and frame generation (+ the FPS cap, `steam` is in
`PC_GAME_LAUNCHERS`).

Files:
- `lib/steam-env/steam-env-files.js`: copies the wrapper from the repo to its **fixed** path (`~/.local/share/launchers-launcher/steam-env.sh`
  — the launch options point there, so a moved repo does not break them) and writes the per-game env files (`0600`, rewritten only
  when they change, removed when empty). **The launcher never deletes the wrapper** (a game whose launch option names it would not
  start), and `install.sh --uninstall` leaves it too.
- `lib/steam-env/steam-launch-option.js` (pure): is the wrapper in a launch option, the option with it added (right before
  `%command%`, the user's text kept; the old args-only form becomes `<wrapper> %command% <args>`), and the env the option sets itself.
- `lib/launchers/steam-config.js`: reads Steam's `userdata/<id>/config/localconfig.vdf` (`LaunchOptions`, the newest user's) and
  `config/config.vdf` (`CompatToolMapping`) with `lib/launchers/shared/vdf-text.js`; re-read only when the files change.
- `lib/ipc/steam-env-ipc.js`: `get-steam-env-game` (the details row), `copy-steam-launch-option` (the line on the clipboard),
  `get-steam-env-games` (the cover badges); `prepareGame(appid)` and `resync()`.

When the env files are written:
- `prepareGame(appid)` right before a Steam launch from the launcher (`lib/ipc/launch-ipc.js` `launchSteamGame`), with the current
  display's FPS cap. A game with env but no wrapper gets a `WARN` line in the log.
- `resync()` for every installed Steam game: at startup (a `lib/sidecars/sidecar-sync.js` step) and after every saved change of the
  three features (`onEnvChanged` of the frame-gen / MangoHud / Proton handlers, wired in `ipc-groups`; the `protonDefaults` pref's
  side effect in `prefs-ipc`). So a game started from Steam itself also gets the current env. One run at a time; a request during a
  run asks for one more.

UI: the details view of a Steam game has a **"Steam launch option" row** (`renderer/games-panel/games-panel-steam-env.js`): set /
missing. ✕ puts the line on the clipboard (`withWrapper` of the current option, through `lib/clipboard-text.js` — Electron's own write
does not reach the clipboard from a gamepad-driven Wayland window, see [infrastructure.md](infrastructure.md#process-execution-and-logging)).
After ✕ the row reads "on the clipboard — paste it in Steam" and a note right under it shows the line, where it goes (in place of the
old line — the copied text already holds the game's own options) and that Steam saves it only when the game starts; when the clipboard
did not read back (`copied: false`) the row says "type it" and the same note shows the line to type. The handed-out line is kept for
the session (`steamEnvCopied`), so the row does not fall back to "missing" before Steam has saved it. **Steam's files are
never written** (user decision 2026-12-03: detection + copy; writing `localconfig.vdf` while Steam is closed is a possible later
step). The Proton / MangoHud / frame-generation rows show for every Steam game; a Steam game's **cover badges** show only when its
launch option runs the wrapper (`steamKeyWrapped`, `games-panel-badges.js`).

The Proton tool of a Steam game (`steamCompatToolOf`): its own `CompatToolMapping` entry; without one, Steam's default (`"0"`) — but
only if the game has a Proton prefix (`steamapps/compatdata/<appid>`; a native Linux game has none) — searched in every library of
`libraryfolders.vdf`: Steam keeps the prefix in the game's own library (a game on a second drive was "not Proton" until 2026-12-09). A custom tool that is not in
`compatibilitytools.d/` (folder name or its `compatibilitytool.vdf` name) is `installed: false` → `runnerMissing`.

**Verified on the machine (2026-12-03, native Steam, Battletoads on GE-Proton11-11, a probe script as the launch option):**
- Steam runs the launch option with `/bin/sh -c`, `%command%` replaced. The wrapper is the **outermost** process, on the host (no
  pressure-vessel yet): its arguments are `steam-launch-wrapper -- reaper SteamLaunch AppId=… -- …/SteamLinuxRuntime_4/_v2-entry-point
  --verb=waitforexitandrun -- …/GE-Proton11-11-x86_64/proton waitforexitandrun …/Battletoads.exe`.
- `SteamAppId`, `SteamGameId` and `STEAM_COMPAT_APP_ID` are all set; `STEAM_COMPAT_TOOL_PATHS` names the Proton tool that runs.
- The env reaches everything: `PROTON_LOG=1` made GE write `~/steam-1244950.log`; its "Inherited environment" listed `MANGOHUD: 1`
  and the overlay showed; the marker variable was in `/proc/<pid>/environ` of `Battletoads.exe` inside the container.
- `gameoverlayrenderer.so … wrong ELF class: ELFCLASS32` lines in the output are harmless: Steam preloads both overlay builds into
  any launch-option command (a 64-bit bash here).
- Steam wrote the new launch option into `localconfig.vdf` when the game started — a line pasted into Steam shows in the launcher only
  after that (or after Steam exits).
- **First user test (2026-12-03): the game ran at 120 FPS despite the 60 FPS cap, and the row kept saying "missing".** The cause: the
  ✕ copy never reached the clipboard (Electron + Wayland + gamepad, above), so the old probe line was pasted back; Steam saved that
  one, and the env file (`DXVK_FRAME_RATE=60`, `LSFGVK_*`) never reached the game — only the probe's own `MANGOHUD=1` did. The launch
  logged `WARN … the launch option Steam last saved lacks the wrapper`.
- **Second test (2026-12-03, after the clipboard fix, launched from the launcher): everything reaches the game.** `Battletoads.exe`'s
  `/proc/<pid>/environ` holds the whole env file; its maps load `liblsfg-vk-layer.so` and `libMangoHud.so`; GE's log shows lsfg-vk
  "Multiplier: 2" hooking the Vulkan device, DXVK `dxgi.maxFrameRate = 60` (the FPS cap of a DX11 game) and the Wayland driver
  (`winewayland.drv`). Steam saved the pasted line at that launch.

## Cover badge

A Heroic game that will run with at least one switch active (ours or Heroic's own, e.g. its Wine-Wayland) shows a Proton badge on
its cover, in the shared badge row ([games-panel.md](games-panel.md#cover-badges)).
- `get-proton-games` → `{ ok, games: ["heroic-game-<appName>" | "steam-game-<appid>"], badge }`. Main lists Heroic's `GamesConfig/*.json`
  (`listHeroicAppNames`) and the Steam games whose launch option runs the wrapper (`listWrappedSteamAppIds`), and resolves each game
  exactly like the details row. That is about twenty small JSON reads, done once at startup and after each
  change.
- **The picture is Proton's own logo, read from the user's Steam cache at runtime.** It is Valve's brand, so the repo never ships it.
  `lib/proton/proton-logo.js` `findProtonLogo` looks for `appcache/librarycache/<appid>/header.jpg` (and the older
  `<appid>_header.jpg`, and a hashed subfolder) for Proton Experimental `1493710`, Proton Hotfix `2180100` and Proton 11.0 `4628710`,
  in that order. Any Steam user who has run a Proton game has at least one of them.
- The header is 460×215: the logo sits left on a dark grey background, with the name ("Proton Experimental", "Proton Hotfix",
  "Proton 11.0") to its right. All three have the same layout (checked on the machine), so one crop fits every one. `img.proton-logo` crops
  the logo square with `object-view-box: inset(22.326% 70.87% 22.326% 3.261%)` (x 15–134, y 48–167, measured on the machine).
- **Steam keeps it only as a JPEG, so the badge makes it transparent itself.** Steam has no transparent Proton logo (the Proton apps have
  only `header.jpg` in the cache, no `logo.png`). The `#protonLogoKey` SVG filter in `index.html` (a `feColorMatrix`, in sRGB)
  turns every pixel white and maps luminance to alpha on a ramp from 0.33 to 0.88. The grey background (luminance ≈ 0.16–0.27,
  measured) goes away, the white logo stays, and the anti-aliased edges stay smooth. A drop-shadow then outlines it like the duck.
  The filter only reads the image on the GPU, so the `file://` image needs no canvas, and there is no taint problem.
- No Steam cache (`badge: null`) → our own drawing, `assets/icons/proton-badge.svg` (a wine glass on a dark tile).

## Verified facts and gotchas

- **The variables only work with GE-Proton (and its forks).** GE-Proton11-16's `proton` script reads every variable of the table
  through `check_environment` (verified 2026-12-03). Valve's Proton 11.0 script reads none of them. `readsProtonSwitches` matches
  `GE-Proton`, `proton-ge`, `cachyos` and `Proton-EM` in the runner name.
- **`=0` turns a switch off in GE** (`check_environment` discards the compat flag), but the launcher never sends `0`. "Off" means
  "not set by us", so a game with nothing on adds no env and does not close a running Heroic.
- `PROTON_FSR4_RDNA3_UPGRADE` is obsolete in GE (no effect). `PROTON_FSR4_UPGRADE` covers RDNA3 too.
- The runner comes from Heroic's config, not from the launch. On this machine (2026-12-03) the installed Heroic games run
  GE-Proton10-32/34 and GE-Proton11-7/11/16; a few have "Default Wine - Not Found" and get no row.
- **User test (2026-12-03, A Plague Tale: Innocence, GE-Proton11-11):**
  - The env reaches Proton. Heroic's `launch.log` shows the Wayland driver running (`waylanddrv` lines).
  - protonfixes logs "Automatic FSR4 upgrade enabled", and `amdxcffx64.dll` (4.1.1) lands in the prefix's `system32`.
  - **The FSR4 indicator did not show, and that is expected:** the game has no FSR at all. The watermark only appears while the game
    runs FSR 3.1 upscaling (turned on in its graphics settings).
  - None of the Heroic games installed on this machine has FSR 3.1, so the visible FSR4 effect is still untested
    ([open-items.md](open-items.md)).
- Heroic's per-game log is `~/.var/app/com.heroicgameslauncher.hgl/.local/state/Heroic/logs/games/<appName>_<runner>/launch.log` (flatpak).
  It holds the env line, umu / protonfixes output and Wine's stderr — the first place to check whether a switch arrived.

## Known limits

- **Steam games: only with the wrapper line in their launch option** ([Steam games](#steam-games)), and **only with the native
  Steam**: the flatpak Steam's sandbox does not see `~/.local/share/launchers-launcher/` (not tested on a machine with it;
  [open-items.md](open-items.md)). The row says "not supported with the flatpak Steam yet".
- **Lutris: no.** It is a URL launch: the env would need the same kind of wrapper.
- **Value rows are per game only** (user decision 2026-12-05): no global default in Settings → Games → Proton. The FSR4 version is
  per-game troubleshooting, and the automatic monitor already follows the launcher's startup monitor.
- The FSR4 version can't be a path to a DLL of your own (protonfixes would take one): only the manifest's versions.
