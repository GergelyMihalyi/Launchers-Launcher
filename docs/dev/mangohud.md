# Performance overlay (MangoHud)

[MangoHud](https://github.com/flightlessmango/MangoHud) draws FPS, CPU/GPU load, temperatures and so on over a running game, as a
Vulkan layer. The launcher shows it in the emulators, with a controller-friendly settings view: a global default, a few ready-made
layouts, and a per-game override. As with frame generation, the launcher does not ship or reimplement anything. It uses the MangoHud
that is installed on the machine (the distro package for native emulators, the flatpak extension for flatpak ones).

- [What it does](#what-it-does)
- [Cover badge](#cover-badge)
- [How a launch gets it](#how-a-launch-gets-it)
- [Settings view](#settings-view)
- [Readiness](#readiness)
- [Verified facts and gotchas](#verified-facts-and-gotchas)
- [Known limits](#known-limits)

## What it does

- **Settings → Games → Performance overlay** (`renderer/settings/games/settings-mangohud.js`): on by default (yes/no), layout, position, size,
  background, the Custom layout's elements, reset the look; below them the readiness of the host and each emulator with its fixes.
  The rows come from the status by pure functions (`settings-mangohud-rows.js`: `mangohudViewRows`, the summary, the option stepping,
  the fix toasts). A live preview sits beside the rows (`settings-mangohud-preview.js`, `styles/09-mangohud-preview.css`). In the docked item list the
  row shows "On · Compact bar" and ◀▶ turns the default off/on.
- **Game details view:** a "Performance overlay" row (`renderer/games-panel/games-panel-mangohud.js`). ✕ steps it
  Default → On → Off. Default follows the global setting, and the label says which way (`default (on)`). Same games and same key as
  frame generation (`<kind>-game-<id>`, `retroarch-rom:<path>`, `custom-game-<id>`, `heroic-game-<appName>`).
- **Stored:** `mangohud` `{ enabled, preset, position, size, background, elements }` (the global settings; every field validated on
  its own, `lib/mangohud/mangohud-layout.js` `normalizeMangohudSettings`), `mangohudGames` `{ <game key>: true|false }` (no entry =
  the default). Both are portable (`config-transfer`).

Main side: `lib/mangohud/` holds these modules:
- `mangohud-layout.js`: the tables as data (`MANGOHUD_PRESETS`, `MANGOHUD_ELEMENTS`, positions, sizes, backgrounds), the validation,
  the resolved layout and the `MANGOHUD_CONFIG` string. Pure.
- `mangohud-store.js`: the two config keys.
- `mangohud-host.js`: the host layer detection, a launcher's readiness (`mangohudAppReady`) and the launch env.

The IPC is `lib/ipc/mangohud-ipc.js` (`get-mangohud-status`, `set-mangohud-settings`, `reset-mangohud-look`, `get-mangohud-game`,
`set-mangohud-game`, `install-mangohud-layer`, `get-mangohud-games` — the cover badge). It is registered inside `registerGamesDomainIpc` (`lib/ipc/ipc-groups.js`) because of
the `main.js` line cap. That group also returns `launchEnvs` (frame generation + MangoHud), the env providers of
`lib/launch/game-launch-env.js`.

## Cover badge

A game whose overlay will be on (its own choice, or the default on a source that takes it) shows a badge on its cover, in the shared
badge row ([games-panel.md](games-panel.md#cover-badges)). `get-mangohud-games` → `{ ok, defaultOn, games, badge, badgeTile }`:
the per-game choices, and the renderer applies the default itself.

The picture is **MangoHud's own installed icon** (`lib/mangohud/mangohud-icon.js` `findMangohudIcon`,
`share/icons/hicolor/scalable/apps/io.github.flightlessmango.mangohud.svg`). It looks in the host package (`/usr/share`,
`/usr/local/share`, `~/.local/share`) first, then the newest branch of the `VulkanLayer.MangoHud` flatpak extension (user, then system
installation). It is not in the repo. Neither found (`badge: null`) → our own drawing, `assets/icons/mangohud-badge.svg`.

**The icon has an opaque cream square background, and the badge drops it.** MangoHud ships no transparent variant; the 0.8 icon paints
the cream `#fffae3` in two shapes: the full-size `<rect>` and half of the inner drawing's canvas. `stripSvgBackground` is pure. It takes
the fill of the `<rect>` that covers the whole viewBox as the background colour, and drops every plain shape filled with it. The bird's
neck is cream too, so it becomes see-through, which is how the logo reads on a dark backdrop. `mangohudBadgeIcon` writes the result to
`~/.local/share/launchers-launcher/badges/mangohud.svg`, only when the content changed. A `file://` URL keeps the 22 KB out of every
cover's HTML, which a data URL would not. If no such rect is found (a future icon), `badgeTile: true` sends the original, and
`img.mh-tile` rounds its corners.

## How a launch gets it

**Env only, never a config file.** `mangohud-ipc` `launchEnv(key)` returns, when the overlay is on for the game:

```
MANGOHUD=1  MANGOHUD_CONFIG=position=top-left,font_size=32,background_alpha=0.4,horizontal,fps,frame_timing=0,cpu_stats,…
```

- `MANGOHUD=1` is the `enable_environment` of MangoHud's implicit Vulkan layer.
- **Without `read_cfg` MangoHud uses only `MANGOHUD_CONFIG`**: the user's own `~/.config/MangoHud/MangoHud.conf` is not read and
  never written (MangoHud README: "`read_cfg`: add to MANGOHUD_CONFIG as first parameter to also load config file. Otherwise only
  MANGOHUD_CONFIG parameters are used").
- **Every element of the table is written out**, on (`param`) or off (`param=0`). MangoHud turns `fps`, `frame_timing`, `cpu_stats`
  and `gpu_stats` on by default, so leaving one out would not hide it. `fps_only` (the "FPS only" layout) is sent alone, as the README
  asks.
- Every value comes from the tables, so nothing typed by the user can reach the comma-separated string.
- The env is merged with the frame-generation env and the user's launch options in `game-launch-env.js`. The user's own
  `NAME=value` wins, so `MANGOHUD_CONFIG=…` in a game's launch options still overrides everything here.
- There is no readiness check at launch. Without the layer the env does nothing, and the settings view shows what is missing.

## Settings view

- **Ready-made layouts** (`MANGOHUD_PRESETS`): **FPS only** (`fps_only`), **Compact bar** (`horizontal`: FPS, CPU load + temperature,
  GPU load + temperature), **Detailed** (FPS + frametime graph, CPU and GPU load / temperature, GPU clock and power, VRAM, RAM),
  **Custom** (the user's element list; an "Elements…" row opens it inside the view, ○ returns).
- **Elements** (`MANGOHUD_ELEMENTS`): fps, frametime graph, CPU load, CPU temperature, GPU load, GPU temperature / clock / power / fan,
  VRAM, RAM, clock. A temperature, clock, power or fan value is part of its CPU/GPU row (`requires`), so it only shows (and only gets
  `=1`) when that row is on. The element list says so ("needs: GPU load").
- **Size** = `font_size` 22 / 32 / 48 px, **background** = `background_alpha` 0 / 0.4 / 0.8, **position** = MangoHud's six corner /
  centre values.
- Every change is saved at once (`set-mangohud-settings` validates the whole patch, `validMangohudPatch`) and the response carries the
  resolved layout the preview draws, so main is the one source of which elements show. The preview's text is larger than the real
  proportion (readable from the couch); its colours are MangoHud's defaults.
- **Reset the look** (confirmed): the defaults, the global on/off is kept.
- Input: ▲▼ rows, ◀▶ steps a value (clamped) or sets a switch, ✕ steps a value (wrapping) / flips a switch / opens the element list /
  arms then runs a fix, △ re-reads the status, ○ back.

## Readiness

`get-mangohud-status` returns `{ ok, host: { installed, manifest }, apps, settings, layout, options }`. The host + apps part is cached
with a TTL (`GAMES_CACHE_TTL_MS`); `{ refresh: true }` and the install invalidate it. The settings are read fresh.

- **Host layer** (`detectMangohudLayer`): `MangoHud.json` or `MangoHud.x86_64.json` in any implicit-layer folder (the same folders as
  lsfg-vk). `MangoHud.x86.json` alone is the 32-bit layer, which an emulator does not load.
- **Apps:** the same launchers as frame generation (`envFeatureLaunchers`, lib/launch/game-launch-env.js: path-based registry emulators, the registry's `freshEnv`
  sources — RecompLauncher —, RetroArch, Heroic, Steam, custom ROM-source launchers). A native one is ready when the host layer is there; a flatpak one when the
  `org.freedesktop.Platform.VulkanLayer.MangoHud//<branch>` extension is installed (the branch from the runtime's metadata, the shared
  `lib/flatpak/flatpak-vulkan-layer.js` `createVulkanLayerExtension`, see [frame-gen.md](frame-gen.md#flatpak)). Both need a **Vulkan renderer**
  (`rendererState`, lib/frame-gen/emulator-vulkan.js); melonDS has none: unsupported.
- **Fixes:** "Vulkan" calls the frame-generation wizard's `set-emulator-vulkan` (same backup, same "close it first" rule);
  "install" runs `install-mangohud-layer`, only for an app the fresh status reports as missing it (the renderer sends only an
  `appId`). The IPC timeout is overridden for it (`IPC_HANDLE_TIMEOUT_OVERRIDES`). A missing host package is only reported (the
  distro's `mangohud` package).

## Verified facts and gotchas

- **Verified on the machine (2026-12-03, Fedora 45, MangoHud 0.8.3~rc1):** the host manifest is
  `/usr/share/vulkan/implicit_layer.d/MangoHud.x86_64.json` with `enable_environment: { MANGOHUD: "1" }`; the flatpak extension is
  installed on 25.08 and 26.08; `mangohudctl` is present. The `read_cfg` behaviour, the default-on elements and the `param=0` form are
  from the packaged README (`/usr/share/doc/mangohud/README.md`).
- **Verified on the machine (2026-12-03, user test):** real launches with the layouts in native and flatpak emulators, the overlay in
  the chosen corner / size / background, the per-game Default / On / Off override, the user's own `MangoHud.conf` having no effect,
  and the overlay together with frame generation.

## Known limits

- **Path-based launches + Heroic + Steam**, like frame generation: Lutris launches by URL and cannot carry env. Steam games get it
  through the env wrapper in their Steam launch option ([proton.md](proton.md#steam-games); verified with MangoHud on the machine,
  2026-12-03). Heroic gets it through a NEW Heroic process, which passes its env on to the game ([launching.md](launching.md#heroic-with-frame-generation-or-mangohud); a
  running Heroic is closed on confirmation first). Heroic's own "MangoHud" switch (`mangohud --dlsym` wrapper, the user's
  `MangoHud.conf`) is independent of ours; with both on, our `MANGOHUD_CONFIG` decides the look. **RecompLauncher games** get it the
  same way, through a NEW RecompLauncher process ([launching.md](launching.md#recomplauncher-with-frame-generation-or-mangohud); verified on the machine with
  TotK Recomp, 2026-12-03) — the details row + the cover badge by `gameEnvFeaturesSupported` / `coverBadgeKeyTakesEnv`, as for frame
  generation ([frame-gen.md](frame-gen.md#recomps-recomplauncher)).
- **OpenGL only on Steam games.** `MANGOHUD=1` turns on the Vulkan layer only; an OpenGL game needs MangoHud's shim preloaded, as
  the `mangohud` command does (`LD_PRELOAD` += `/usr/$LIB/mangohud/libMangoHud_shim.so`, `$LIB` expanded by ld.so). The Steam wrapper
  gets it as an append line (`LD_PRELOAD+=…`, `mangohudEnv(settings, { glShim })` when `launchEnv` is asked with `hostPreload` and
  `hostGlShimInstalled()`): Steam already sets `LD_PRELOAD` (its overlay), the wrapper adds ours to the end, once. **Verified
  2026-12-03 on Brotato** (Godot 3, OpenGL through Wine's `opengl32` → the host `libGL`/`libEGL`, GE-Proton with the Wayland driver):
  with `MANGOHUD=1` alone the Vulkan layer loaded but drew nothing; with the shim, pressure-vessel copied it into the container
  (`/tmp/pressure-vessel-libs-*/${LIB}/libMangoHud_shim.so`), `libMangoHud_opengl.so` loaded and the overlay showed — then also with the launcher's own `LD_PRELOAD+=` line (and on Battletoads, DXVK). Spawned launches
  (emulators, Heroic) do not get it: a flatpak's sandbox has no host `/usr/lib64/mangohud` ([open-items.md](open-items.md)).
- **No FPS limit on purpose.** An emulator's speed is tied to its frame rate: limiting a 60 fps game to 30 makes it run at half
  speed — the slowdown the frame-generation warning is about, not a cure for it. The one exception: a Zink game with frame
  generation gets `fps_limit` at the OUTPUT rate (base cap × multiplier) — its only working limiter; with MangoHud off for that game
  the layer is turned on hidden (`no_display`) just for it — or with `read_cfg` when the Steam launch option runs MangoHud itself
  ([frame-gen.md](frame-gen.md#known-limits)).
- **No in-game toggle yet.** MangoHud's own toggle is a keyboard key (`Shift_R+F12`). A controller combo through `mangohudctl` and
  MangoHud's control socket (also inside a flatpak sandbox) is the planned 2nd step, see [open-items.md](open-items.md).
