# Frame generation (lsfg-vk)

Per-game frame generation for the emulators, using **lsfg-vk**: Lossless Scaling's frame generation running as a Vulkan layer on
Linux. The launcher does not reimplement or ship anything. It uses the layer that is installed on the machine and the DLL from
the user's own copy of Lossless Scaling, which they bought on Steam (`lsfg-vk.dll` on the Steam "lsfg-vk" beta branch, `Lossless.dll`
otherwise).

- [What it does](#what-it-does)
- [How a launch gets it](#how-a-launch-gets-it)
- [PC games (Heroic)](#pc-games-heroic)
- [Recomps (RecompLauncher)](#recomps-recomplauncher)
- [Readiness and the status view](#readiness-and-the-status-view)
- [The setup wizard](#the-setup-wizard)
- [Cover badge](#cover-badge)
- [Flatpak](#flatpak)
- [Verified facts and gotchas](#verified-facts-and-gotchas)
- [Known limits](#known-limits)
- [OptiScaler research (not built)](#optiscaler-research-not-built)

## What it does

- **Game details view:** a "Frame generation" row. ✕ steps it Off → 2× → 3× → 4× → Off. The row is shown for the games that take
  launch options: the path-based launches (registry emulators except the `idLaunch` ones — RPCS3 —, RetroArch, custom ROM sources),
  and for the **Heroic games** (see [PC games (Heroic)](#pc-games-heroic)), the **Steam games** (through their launch option's
  wrapper) and the **RecompLauncher games** (see [Recomps (RecompLauncher)](#recomps-recomplauncher)). The value is stored in
  `frameGenGames` under the **same key as the launch options** (`<kind>-game-<id>`, `retroarch-rom:<path>`, `custom-game-<id>`,
  `heroic-game-<appName>`, `steam-game-<appid>`, `recomplauncher-game-<recompId>`).
  Renderer: `renderer/games-panel/games-panel-frame-gen.js`. When a 60 fps game × the multiplier exceeds the display's refresh rate,
  the row says the game will slow down (see [Known limits](#known-limits)).
- **Flow scale** (2026-12-05): while a multiplier is on, a "Flow scale" row under it (every game, PC or emulator; not for an
  `unsupported` emulator). ✕ steps 100% (default) → 75% → 50% → 25% → 100% (`LSFG_FLOW_SCALES`, mirrored in the renderer): the
  resolution lsfg-vk estimates the motion at — lower is lighter on the GPU, the motion less precise (a high output resolution, e.g. a
  4K TV, usually needs less). Stored in `frameGenFlowScale` (`{ <key>: 0.75|0.5|0.25 }`, the same key; the default is not stored),
  `set-frame-gen-flow-scale`; `get-frame-gen` returns it as `flowScale`. A change resyncs the Steam env files like the multiplier.
- **Settings → Games → Frame generation** is a 3-step **setup wizard** (see [The setup wizard](#the-setup-wizard)): lsfg-vk,
  Lossless Scaling on Steam, the emulators. The last step also shows the **display** the game will show on (`frameGenDisplay`: the
  primary active output) with its refresh rate and the game fps each multiplier still fits (60 Hz → 2× ≤ 30 fps, 3× ≤ 20, 4× ≤ 15),
  and the global **light mode** (`frameGenPerformance` → `LSFGVK_PERFORMANCE_MODE=1`).
- **Cover badge:** Lossless Scaling's duck in the bottom-right corner of every game with frame generation on (see [Cover badge](#cover-badge)).
- Only **lsfg-vk 2.x** is supported. A 1.x install is recognised and the view asks for an update. 2.0 renamed the env variables
  (`LSFG_*` → `LSFGVK_*`), the layer manifest and the `conf.toml` schema, so supporting both would mean two of everything.

Main side: `lib/frame-gen/` holds these modules:
- `lsfg-vk.js`: host layer detection, Lossless Scaling on Steam (`findLosslessInstall`: installed, beta branch, DLL) and the env
  builder;
- `lsfg-flatpak.js`: the sandbox checks and the extension install (the branch lookup / install itself is the shared
  `lib/flatpak/flatpak-vulkan-layer.js` `createVulkanLayerExtension`, also used by MangoHud — [mangohud.md](mangohud.md));
- `frame-gen-store.js`: the stored choices;
- `frame-gen-rules.js`: the pure rules — a launcher's readiness (`appReady`), the display the game shows on (`frameGenDisplay`) and
  the PC-game base-FPS cap (`fpsCapEnv`); which launchers the env-only features reach is `envFeatureLaunchers` in
  `lib/launch/game-launch-env.js` (shared with MangoHud);
- `lsfg-install.js`: the pinned lsfg-vk 2.x install and the 1.x leftovers;
- `emulator-vulkan.js` (+ the pure `lib/emu-config/emulator-config-edit.js`): the emulators' renderer, read and set to Vulkan.

The IPC is `lib/ipc/frame-gen-ipc.js` (status, multipliers, the two flatpak fixes) and `lib/ipc/frame-gen-setup-ipc.js` (the wizard's
other actions), both registered inside `registerGamesDomainIpc` (`lib/ipc/ipc-groups.js`) because of the `main.js` line cap.

## How a launch gets it

**Env-only mode, never `conf.toml`.** `frame-gen-ipc` `launchEnv(key)` returns:

```
LSFGVK_ENV=1  LSFGVK_MULTIPLIER=<n>  [LSFGVK_PERFORMANCE_MODE=1]  [LSFGVK_FLOW_SCALE=<pct>e-2]  LSFGVK_DLL_PATH=<real path of the DLL>
```

With `LSFGVK_ENV=1` lsfg-vk takes its settings from these variables and ignores the profiles in `~/.config/lsfg-vk/conf.toml`.
**The user's own config is never read or written.** `lib/launch/game-launch-env.js` merges this env with the user's launch options;
the user's explicit `NAME=value` wins. `applyLaunchOptions` then turns it into `--env=` arguments for flatpak and into the spawn env
for native launches.

- **`LSFGVK_FLOW_SCALE` goes without a decimal point** (`75e-2`, `lsfg-vk.js` `flowScaleEnvValue`): the layer parses it with `stof`,
  which follows the GAME's locale. A Qt emulator switches to the user's (hu_HU: decimal comma), `0.75` then reads as 0, and the layer
  refuses to start — no frame generation at all, only an `[ERROR]` line on the game's stderr. The exponent form reads the same in
  every locale. Sent only when it is not 100%.
- `LSFGVK_DLL_PATH` is always passed, as the **real path**: the symlinked `~/.steam/steam` is resolved. Inside a sandbox the layer
  cannot search the host's Steam folders by itself, and a flatpak permission has to name the real folder.
- If at launch the layer is not 2.x, or the DLL is missing, the game launches **without** frame generation and the log gets a
  `WARN` line. A multiplier env without a working layer would do nothing anyway.
- Lutris launches by URL and cannot carry env, which is why it is out of scope. Heroic is launched by URL too, but through a NEW
  Heroic process that passes its env on: see [PC games (Heroic)](#pc-games-heroic). Steam games get the env through the wrapper in
  their Steam launch option ([proton.md](proton.md#steam-games)) — a PC game like Heroic's (`PC_GAME_LAUNCHERS`, FPS cap row).
  Verified on the machine 2026-12-03 (Battletoads, 2×, 120 Hz: lsfg-vk hooked, DXVK capped at 60). RecompLauncher games get it
  through a NEW RecompLauncher process: see [Recomps (RecompLauncher)](#recomps-recomplauncher).

## PC games (Heroic)

- The env reaches the game through Heroic ([launching.md](launching.md#heroic-with-frame-generation-or-mangohud): `--env=` on the
  Heroic command; an already running Heroic is closed on the user's confirmation first). Heroic is in `envFeatureLaunchers`
  (`PC_GAME_LAUNCHERS`): the status / wizard show it with the flatpak fixes (layer extension on the Heroic runtime's branch, DLL read
  access); it has no renderer to set (`rendererOf` → `null`), its games run on Vulkan through DXVK / vkd3d-proton under Proton
  (`sv.frameGenAppReadyPc`).
- **A PC game does not slow down** when game fps × multiplier exceeds the refresh rate (its speed does not follow its frame output, as
  an emulator's does), so the details row shows no warning. Instead it gets an **FPS cap** row (only while frame generation is on, ✕
  toggles; on by default, `frameGenFpsCap` stores only `{ <key>: false }`): at launch `fpsCapEnv` caps the base FPS to
  round(refresh ÷ multiplier) of the display the game will show on (`frameGenDisplay`, asked at launch time — TV or monitor) with
  `DXVK_FRAME_RATE` (Direct3D 8–11) and `VKD3D_FRAME_RATE` (Direct3D 12) — the generated frames then fill the display exactly. A
  native Linux game ignores both; Heroic's own "Limit DirectX games FPS" setting wins over ours (its env comes later).

## Recomps (RecompLauncher)

Since 2026-12-06. The native PC recomps of [RecompLauncher](launchers/recomplauncher.md) are played THROUGH it (`--bigpicture --play
<id>`), so the env goes the registry's `freshEnv` way, the same as MangoHud's
([launching.md](launching.md#recomplauncher-with-frame-generation-or-mangohud)): `launchIdEmulatorGame` puts it on a NEW RecompLauncher
process, which passes it on to the recomp it starts.

- **Where it is offered:** the details row + the cover badge (`gameEnvFeaturesSupported` takes the `freshEnv` sources), and the
  status / wizard (`envFeatureLaunchers`: `!e.idLaunch || e.freshEnv`). RPCS3, the other `idLaunch` source, stays out (no `freshEnv`).
- **Renderer:** none to set (`rendererOf` → `null`): each recomp picks its own. In `PC_GAME_LAUNCHERS` → the status line
  `sv.frameGenAppReadyPc` ("for games running on Vulkan / DXVK"). On the machine (2026-12-06, RecompLauncher's
  `game-output/<id>.log`) both installed recomps run on Vulkan: HeyListen (RADV, Vulkan 1.4) and TotK Recomp (SDL, Vulkan swapchain). A
  recomp on OpenGL gets nothing: the layer only hooks Vulkan. RecompLauncher's own UI is WebKitGTK (OpenGL), so it is not touched.
- **No "slows down" warning and no FPS cap row** (user decision, 2026-12-06): whether a recomp slows down when the display holds back
  its frames is not measured (and the warning assumes a 60 fps game, which a recomp need not be), and `DXVK_FRAME_RATE` /
  `VKD3D_FRAME_RATE` mean nothing to a native Vulkan recomp. The renderer keeps two lists: `FRAME_GEN_PC_LAUNCHERS` (no warning; the
  mirror of `PC_GAME_LAUNCHERS`, a test compares them) and `FRAME_GEN_FPS_CAP_LAUNCHERS` (Heroic, Steam: the cap row).
- **A running RecompLauncher hands EVERY game the env it was started with** (`--play` only passes the job to it). So for these
  launches the running instance's frame generation must be **exactly** this launch's (`freshLauncherReady` `exactFrameGen`): its
  `/proc/<pid>/environ` (`running.js` `processEnvOf`) and the launch env are compared on their `LSFGVK_*` entries
  (`lsfg-vk.js` `sameFrameGenEnv`). Any difference — on vs off, 2× vs 3×, another flow scale / light mode — holds the launch and asks for
  the restart (`launcher-restart-needed`, the same game again confirms). This is checked even when the game generates no env at all,
  so every RecompLauncher launch asks `isLauncherRunning` first. An unreadable env (a flatpak's `flatpak ps` PID) counts as no
  difference. A MangoHud leftover is still accepted (the overlay is harmless; [launching.md](launching.md#recomplauncher-with-frame-generation-or-mangohud)).
- **A game RecompLauncher will ask the setup of goes WITHOUT the env** (`launch.envBlocked` → 'setup', 2026-12-06): its setup window
  would hand the multiplier to every game the player starts from it. The details row says "… on from the next launch"
  (`get-frame-gen` `envBlocked`, `frameGenRowLabel`), with a toast when it is switched on and when the game is launched from the
  details (`frameGenLaunchNotice`). How the setup is recognised: [recomplauncher.md](launchers/recomplauncher.md).
- **Known limit:** a game started in RecompLauncher's own window (not through our launcher) gets the env of the launch that opened the
  window — our launcher never sees it. The instance of a `--play` closes with its game, so this needs a game that did not start, or
  the player staying in RecompLauncher.
- **Verified on the machine (2026-12-06):** lsfg-vk hooks HeyListen through RecompLauncher (its `game-output/heylisten.log`:
  `Loaded lsfg-vk layer version 2.0.0`, `Multiplier: 2`), the frame rate doubled. Still to test: TotK after its setup, and the
  restart question with a frame-generated RecompLauncher left open ([open-items.md](open-items.md)).

## Readiness and the status view

`get-frame-gen-status` returns `{ ok, layerVersion, supportedVersion, dll, release, legacy, lossless, performance, apps, display }`. The readiness part is cached
with a TTL (`GAMES_CACHE_TTL_MS`); `{ refresh: true }` and every fix invalidate it. `display` (`{ name, refresh }` or `null`) is
queried fresh on every call (`displays.listMonitors()`; the `Monitor` has a `refresh` field since this), because the output changes
with TV mode or a monitor switch.
- **Host layer** (`detectLayer`): the implicit-layer manifests in `~/.local/share/vulkan/implicit_layer.d`,
  `/etc/vulkan/implicit_layer.d`, `/usr/local/share/…` and `/usr/share/…`. `VkLayer_LSFGVK_frame_generation.json` means 2.x,
  `VkLayer_LS_frame_generation.json` means 1.x. The newest version found wins.
- **Leftover 1.x** (`findLegacyLayers`): a `VkLayer_LS_frame_generation.json` in any of those folders, `user` (under home) or
  `system` scope.
- **DLL** (`findLosslessInstall`): every Steam library in `libraryfolders.vdf` → `appmanifest_993090.acf` `installdir` (default
  `Lossless Scaling`) → `steamapps/common/<installdir>/` + `lsfg-vk.dll`, else `Lossless.dll` (`LOSSLESS_DLLS`). The Steam root comes from `defaultSteamRoot`, so the native and
  flatpak Steam variants are both covered.
- **Apps** (`envFeatureLaunchers`): the added launchers that can carry it (registry emulators except the `idLaunch` ones — a `freshEnv` one,
  RecompLauncher, is in —, RetroArch, Heroic, Steam, launchers with a custom ROM source). Each gets its `renderer` (`rendererState`, below). A native one is ready when the host is ready and the renderer
  is Vulkan; a flatpak one also needs the layer extension and DLL visibility. melonDS has no Vulkan renderer: `unsupported`. A custom
  ROM-source launcher's renderer is unknown (`null`) and does not block.
- **Fixes run only for what the fresh status reports as missing.** The renderer sends only an `appId`, never a branch or a folder.

## The setup wizard

`renderer/settings/games/settings-frame-gen.js` (view, step navigation, actions) + `settings-frame-gen-steps.js` (each step's rows from the
status, pure). It opens on the first step that is not done; ◀▶ or the Next/Back rows move between steps, △ re-reads the status. Every
change is armed (✕ ✕); opening Steam and the light mode act at once. The game details view adds a "Set up frame generation…" row while
a multiplier is on but the emulator is not ready; it closes the details and the Games panel and opens the wizard, because Settings
sits below them in the overlay order visually. The launcher menu's settings page (□ on an emulator tile, `renderer/home/card-menu.js`)
has a "Frame generation (Lossless Scaling)" row for every launcher of the status `apps` that is not `unsupported`. Both open the
wizard **scoped to that emulator** (`openFrameGenWizardFor(launcherId)` → `openSettingsView('frame-gen')`; `scopeFrameGenData`
narrows `apps` to it): step 3 shows only its rows and carries its name, and its readiness alone decides whether step 3 is done. Opened
from the Settings menu the wizard is not scoped.

1. **lsfg-vk** (`lib/frame-gen/lsfg-install.js`): the launcher installs the **pinned** release (`LSFG_VK_RELEASE`: version + sha256,
   checked by hand) without sudo: download into `~/.cache/launchers-launcher/` → sha256 → `tar -tJf` listing checked
   (`checkArchiveEntries`: only `bin/`, `lib/`, `share/`, no absolute path, no `..`) → every target folder writable (`unwritableDirs`;
   on this machine `~/.local/lib` once belonged to a foreign UID — the toast then names the `chown` command) →
   `tar -xJf … -C ~/.local --no-same-owner --no-overwrite-dir`. Only when no 2.x is installed (never over a distro package). **A new
   upstream release = a new version + sha256 in `LSFG_VK_RELEASE`.** A leftover 1.x: under home the manifest and its library are deleted;
   a system one is removed with the package manager (`pkcon remove`, else `pkexec dnf/apt-get/pacman`; the owning package from
   `rpm -qf` / `dpkg -S` / `pacman -Qqo`, and **only a package whose name contains "lsfg"** — never a driver by accident). The polkit
   dialog pauses the foreground guard (`onHostInstall`, the same hook as the host-package install).
2. **Lossless Scaling** (`findLosslessInstall`): done when the DLL is `lsfg-vk.dll`, i.e. the Steam **"lsfg-vk" beta branch** is
   chosen (`"BetaKey" "lsfg-vk"` in the appmanifest). The branch cannot be set from outside Steam: the row opens Steam Big Picture on
   the game's page (`steam://nav/games/details/993090`, or `steam://store/993090` when not installed) through the launch controller,
   like the Steam card. The user picks Properties → Betas → lsfg-vk there and presses △ back in the wizard.
3. **Emulators** (`lib/frame-gen/emulator-vulkan.js`): `VULKAN_TARGETS`, one row per emulator — file (from the library's config root,
   so the native/flatpak variant is followed), key, Vulkan value, how to read the current one. Setting it: only while the emulator is
   not running (it rewrites its config on exit), after a backup `<file>.launchers-launcher.bak`, written atomically. Then the two
   flatpak fixes (extension, DLL access).

| Emulator | File | Key | Vulkan | Note |
|---|---|---|---|---|
| DuckStation | `settings.ini` | `[GPU] Renderer` | `Vulkan` | `Automatic` counts as Vulkan (verified: the layer hooked it) |
| PCSX2 | `inis/PCSX2.ini` | `[EmuCore/GS] Renderer` | `14` | `-1` = automatic, offered to set |
| Dolphin | `Dolphin.ini` | `[Core] GFXBackend` | `Vulkan` | missing = OpenGL (Linux default) |
| PPSSPP | `PSP/SYSTEM/ppsspp.ini` | `[Graphics] GraphicsBackend` | `3 (VULKAN)` | the file has a UTF-8 BOM (kept) |
| Cemu | `settings.xml` | `<Graphic><api>` | `1` | another `<api>` sits in `<Audio>` — only the `<Graphic>` block |
| Ryujinx | `Config.json` | `graphics_backend` | `Vulkan` | rewritten with its own indent |
| RetroArch | `retroarch.cfg` | `video_driver` | `"vulkan"` | a core without Vulkan support falls back on its own |
| melonDS | — | — | — | no Vulkan renderer: unsupported |

The text edits (`lib/emu-config/emulator-config-edit.js`) change only that one value; comments, order, spacing, CRLF and a BOM stay byte-identical.
On the machine (2026-12-03): DuckStation automatic, PCSX2 automatic, Dolphin and PPSSPP OpenGL, Cemu and Ryujinx Vulkan, RetroArch `gl`.

## Cover badge

Lossless Scaling's own duck, **read from the user's Steam cache at runtime** (`lsfg-vk.js` `findLosslessLogo`:
`<steamRoot>/appcache/librarycache/993090/logo.png`, older clients `993090_logo.png`) — the logo is their brand, so the public repo never
ships it; `get-frame-gen-games` passes it as a `file://` URL (`badge`). The Steam logo is 640×360 (the duck on the left, white
"LOSSLESS SCALING" text on the right): `img.fg-logo` crops the duck square with `object-view-box: inset(8.333% 53.125% 8.333% 0)`
(x 0–300, y 30–330) and gives it a dark drop-shadow, since it has no background of its own. No logo in the cache (`badge: null`) →
our own drawing (`assets/icons/frame-gen-duck.svg`, a duck on a dark disc). Shown in the bottom-right corner of every game with
frame generation on: the Games panel cells (grid, ALL view, RetroArch
drill-down) and the sidebar strip tiles. It is the last badge of the shared row
([games-panel.md](games-panel.md#cover-badges)). The renderer keeps `frameGenGames` (`get-frame-gen-games` at startup, updated when the details
row changes it) and matches the key the launch uses: `frameGenRowKey` (RetroArch by ROM path, otherwise the favorite key).

## Flatpak

- **The extension branch comes from the app's RUNTIME metadata, not the runtime version.** `flatpak info --show-runtime <app>` →
  `flatpak info --show-metadata <runtime>` → the `version` (or the first of `versions`) under
  `[Extension org.freedesktop.Platform.VulkanLayer]`. Verified on the machine: `org.kde.Platform` 6.10 and 6.11 both want **25.08**,
  `org.freedesktop.Platform` 26.08 wants 26.08. The spacing around `=` differs between runtimes. The format-drift probe is
  `flatpak-runtime-metadata`. The lookup is shared by MangoHud and lsfg-vk (`createBranchResolver`, `lib/flatpak/flatpak-vulkan-layer.js`):
  one `--show-runtime` per app at a time (a game's details ask for both rows together), and a runtime ref's metadata is read once.
- Extension: `org.freedesktop.Platform.VulkanLayer.lsfgvk//<branch>`. Flathub has 24.08, 25.08 and 26.08 (checked 2026-12). It is
  installed with `flatpak install --user --noninteractive flathub <ref>`, after `remote-add --user --if-not-exists`. The IPC timeout
  is overridden for `install-frame-gen-layer`.
- **DLL access:** `flatpak override --user --filesystem=<DLL folder>:ro <app>`, through `lib/launchers/flatpak-grants.js`
  (`grant(…, { readOnly: true })`). It is recorded in `flatpakGrants`, so Settings → Launchers → ROM folder permissions can revoke it.
  The folder must pass `isSafeGrantDir`. Visibility is checked with the ROM-access matcher (`flatpakSees`).
- The upstream docs' flatpak example also sets `LSFGVK_CONFIG` and grants `~/.config/lsfg-vk`. That is not needed in env-only mode.

## Verified facts and gotchas

- **MangoHud shows the OUTPUT frame rate when both run** (2026-12-03, Battletoads on a 120 Hz display, 2×, cap 60: MangoHud read
  120). The Vulkan loader orders implicit layers by search path, user data dir first: lsfg-vk (`~/.local/share/vulkan/…`) sits
  nearer the game, MangoHud (`/usr/share/vulkan/…`) below it and counts every present, generated frames included. So "120 FPS with
  a 60 FPS cap" is 60 real + 60 generated, not a cap that failed; the real rate is refresh ÷ multiplier (3× → MangoHud still ~120).

- **Verified on the machine (2026-12-02):**
  - the runtime → VulkanLayer branch mapping above, and the Flathub branches;
  - a 1.0.0 rpm layer (`VkLayer_LS_frame_generation.json`, reads only `version = 1` / `[[game]]`) sitting next to a 2.x-style
    `conf.toml` (`version = 2`, `[[profile]]`). That 1.x layer rejects the config file. This mismatch is why only 2.x is supported
    and why the status view names the installed version.
- **Verified on the machine (2026-12-03), lsfg-vk 2.0.0 from the tarball:** `lsfg-vk-cli healthcheck` clean; the layer binary
  contains exactly the env names used here (`LSFGVK_ENV`, `LSFGVK_MULTIPLIER`, `LSFGVK_PERFORMANCE_MODE`, `LSFGVK_DLL_PATH`); the
  tarball also installs a 32-bit `VkLayer_LSFGVK_frame_generation.x86.json` next to the 64-bit manifest. **2.0.0 has no `gpu`
  profile key** (`lsfg-vk-cli validate`: "Unknown key in profile section: gpu" on a config written by a newer UI) — one more reason
  the launcher does not depend on `conf.toml`.
- **A real 2.x env-only launch works (2026-12-03):** Tekken 3 in the flatpak DuckStation at 2× on a 120 Hz output.
- **Flow scale and pacing env, verified 2026-12-05** on the host 2.0.0 layer and both Flathub extension builds (25.08, 26.08 —
  `unknown.r1.g2333707`, the same env names and checks), with `vkcube` and a small `vkCreateInstance` probe that first calls
  `setlocale(LC_ALL, "hu_HU.UTF-8")` like a Qt program: `LSFGVK_FLOW_SCALE=0.75` → `LSFGVK_FLOW_SCALE must be between 0.25 and 1.0`
  under hu_HU (fine under C); `75e-2` → "Flow scale: 0.75" under both. Outside 0.25–1.0 (0.2, 1.5) the layer refuses to start;
  so does an unknown `LSFGVK_PACING_MODE` ("Invalid pacing mode: bogus"). 2.0.0 accepts `none` and `vsync`.
- **A real flow-scale launch works (2026-12-05, user test):** a PS1 game in the flatpak DuckStation (a Qt program) at 2× with 75%
  (`--env=LSFGVK_FLOW_SCALE=75e-2` in the log) on the 4K TV at 120 Hz — MangoHud read 120 FPS, so the layer started and generated
  (without it: 60).
- **Not yet verified on the machine:** the wizard's own lsfg-vk install / 1.x removal / Steam page round trip (does the launcher stay
  behind Big Picture until the user comes back?), and the Vulkan switch in each emulator (see [open-items.md](open-items.md)).

- **Upgrading the machine to 2.x** (lsfg-vk.dev docs): remove 1.x first (here the `lsfg-vk` rpm), switch Lossless Scaling to the
  **"lsfg-vk" Steam beta branch** (made for 2.x; appmanifest `"BetaKey" "lsfg-vk"`; it adds `lsfg-vk.dll` next to `Lossless.dll`,
  verified 2026-12-03 — both names are searched, `lsfg-vk.dll` first), then unpack `builds.lsfg-vk.dev/lsfg-vk-<ver>.tar.xz` into `~/.local` (manifest:
  `~/.local/share/vulkan/implicit_layer.d/VkLayer_LSFGVK_frame_generation.json`). `lsfg-vk-cli healthcheck` reports leftover 1.x files.

## Known limits

- **The display's refresh rate caps the multiplier — verified on the machine (2026-12-03).** Tekken 3 (60 fps) in DuckStation on the
  TV at 60 Hz with 2×/4× ran at half/quarter speed: the extra frames cannot be shown, the present blocks, and the emulator (whose
  speed follows its frame output) slows down. The rule: game fps × multiplier ≤ refresh rate. The details row warns
  (`frameGenTooFast`: a 60 fps game assumed, 1% tolerance so 119.88 Hz still takes 2×) and the toast names the fps limit — a warning,
  not a block, since the launcher does not know the game's real fps (many PS1/N64-era 3D games run at 30 or 20). Overriding the
  present mode (`LSFGVK_OVERRIDE_PRESENT_MODE`) would stop the slowdown but drop the generated frames, so there is no gain; not used.

- Works **only with Vulkan rendering.** An emulator or RetroArch core running on OpenGL gets nothing. The launcher does not detect
  the backend; the status view's hint says so. The same for an OpenGL PC game (Brotato on Proton, 2026-12-03: Wine's `opengl32`):
  no generated frames, and no FPS cap either (`DXVK_FRAME_RATE`/`VKD3D_FRAME_RATE` only act in DXVK / VKD3D). **Zink**
  (`MESA_LOADER_DRIVER_OVERRIDE=zink` in the launch option before the wrapper, OpenGL on Vulkan) brings the frame generation back —
  machine-verified 2026-12-03 on Brotato (GE-Proton11-16, Wine Wayland driver): Mesa's `zink` shader cache and `libvulkan_radeon` in
  the game's maps, lsfg-vk "Initializing lsfg-vk instance" in the journal (Steam's stdout), MangoHud drawn by its Vulkan layer (the
  OpenGL part not loaded; MangoHud read 120 on the 120 Hz TV, the game smooth). Since then a Proton switch, "OpenGL → Vulkan (Zink)"
  ([proton.md](proton.md#the-switches)).
- **The FPS cap of a Zink game goes through MangoHud** (`lib/frame-gen/zink-fps-limit.js`, 2026-12-03). `DXVK_FRAME_RATE` does
  nothing without DXVK, and MangoHud's OpenGL limiter stays off under Zink; left is the MangoHud Vulkan layer's `fps_limit`. That
  layer sits BELOW lsfg-vk (the user data dir's implicit layer comes first, it counts the generated frames too), so it limits the
  OUTPUT: `fps_limit` = base cap × multiplier (60 × 2 = 120 on the 120 Hz TV), which holds the game at the base cap. Applied to the
  merged env when it has `MESA_LOADER_DRIVER_OVERRIDE=zink` + `LSFGVK_MULTIPLIER` + `DXVK_FRAME_RATE` (Heroic spawn and the Steam
  env file alike; an `fps_limit` already in the config is left alone). MangoHud off for the game → `MANGOHUD=1` with
  `no_display,fps_limit=…`: the layer only limits — **unless the Steam launch option runs MangoHud itself** (`mangohud %command%`,
  `MANGOHUD=1`; `launchOptionRunsMangoHud`): then `read_cfg,fps_limit=…`, the user's own `MangoHud.conf` and overlay kept (`no_display`
  hid the overlay the user turned on, review 2026-12-09). Heroic's own MangoHud switch is not read yet (its config key is unverified on
  this machine — open-items). Needs the MangoHud Vulkan layer (host package for Steam, the extension for a
  flatpak Heroic) — without it nothing limits. With vsync on, the display already holds the output at the refresh rate; the limit
  matters without vsync / with VRR. Log: `[frame-gen] <key>: Zink — FPS cap through MangoHud (fps_limit=120)`.
- **No pacing choice** (`LSFGVK_PACING_MODE`), deliberately (2026-12-05): there is only one pacing behaviour. The lsfg-vk.dev
  "Pacing modes" page lists `vsync` alone ("No frame pacing. Frames are generated and presented as soon as they are ready … requires
  Vsync"; "There are no other pacing modes available at this time"), earlier docs called the same thing `none`, and 2.0.0 accepts
  both names. A name the installed layer does not know switches frame generation off entirely (see above), so the env is not sent;
  the layer's default applies. Revisit when upstream documents a second mode: a row like the flow scale one, values from the docs.
- RPCS3 (title-ID launch) has no launch options, so it gets no frame generation either.
- Lutris games would need a `conf.toml` `active_in` profile per exe name (or an env wrapper like Steam's). That is a separate, later step.
- Heroic: only Vulkan (DXVK / vkd3d-proton) games — an OpenGL game gets nothing. Verified on the machine (2026-12-03, user test)
  with the FPS cap; see [launching.md](launching.md#heroic-with-frame-generation-or-mangohud).

## OptiScaler research (not built)

Researched 2026-12-03 for the PC games; **deferred** — the plan and the open decisions are in
[open-items.md](open-items.md#deferred-features). Nothing here is verified on the machine unless it says so.

**What it is.** A Windows DLL put next to a game's executable. It intercepts the game's upscaler calls (DLSS 2+, FSR 2+, XeSS
inputs) and runs another upscaler instead (FSR 3.1, FSR4, XeSS, DLSS); it also adds frame generation (OptiFG / FSR-FG / XeFG) to
games without their own, and turns DLSS frame generation into FSR-FG (Nukem's `dlssg_to_fsr3`). On Linux it runs under Proton/Wine.
Latest release seen: **0.9.5 (16 Nov)**, bundling Fakenvapi 1.4.1, Nukem 0.130, FFX SDK 2.4 (FSR 4.1.2, FSR-FG 4.0.2) and XeSS 3.0.2;
the 0.9 branch is in maintenance, new work goes to the v10 nightlies. The project has no official website or manager app: only the
GitHub repo, its Discord and Nitec's NexusMods page are genuine.

**Where it would apply in this launcher.**

| Source | Fit | Why |
|---|---|---|
| Heroic games | best first target | Proton/Wine games, and the env already reaches the game through a fresh Heroic ([PC games (Heroic)](#pc-games-heroic)) — `WINEDLLOVERRIDES` would travel the same way |
| Steam games | possible | the env wrapper of the launch option ([proton.md](proton.md#steam-games)) carries env since 2026-12-03 — `WINEDLLOVERRIDES` could travel the same way |
| Lutris | hard | URL launch, the same problem as Steam |
| Emulators | no | native Linux programs with no DLSS/FSR calls to intercept — lsfg-vk stays their only frame generation |

**What it would give on this machine** (RX 9070 XT / RDNA4, Mesa 26.2.7, Proton 11 + GE-Proton11-16 — the stated requirements are met):
- **FSR4 in DLSS-only or XeSS-only games.** DLSS inputs on AMD need GPU spoofing + fakenvapi. This is the main gain.
- **FSR 3.1 → FSR4** does **not** need OptiScaler: GE-Proton's `PROTON_FSR4_UPGRADE=1` does it without touching the game folder
  (the launcher sets it per Heroic game: [proton.md](proton.md))
  (it covers only FSR 3.1 games). Valve's Proton Experimental was reported falling back to FSR3 on RDNA4 (Proton issue #9908).
- **Better frame generation for PC games than lsfg-vk**: it uses the game's motion vectors and depth, so fewer artefacts, a clean HUD,
  lower latency — but only in games that have an upscaler. lsfg-vk interpolates the finished image and works on anything.

**Linux requirements from the release notes.** Recent Proton with current vkd3d-proton (FSR 4.1.1 / FFX SDK 2.3+); native FSR4 on
Vulkan needs Proton 11+ ("RADV may have a massive performance drop compared to AMDVLK"); FSR4-FG on Vulkan is only in the v10
nightlies; FSR4-FG (DX12) needs Mesa 25.2+ and a Windows 11 Wine prefix. The FSR4 driver DLL (`amdxcffx64.dll`) is **not** in the
release; where it comes from under Proton (GE-Proton's FSR4 mechanism / vkd3d) is unverified.

**Install facts (wiki, "Automated Installation").** All files go next to the **main game executable** — for Unreal Engine the
`*-Shipping.exe` in `<Game>/Binaries/Win64` (or `WinGDK`), not the root stub or the `Engine` folder; other engines e.g. `bin/x64`.
The DLL is renamed to one of `dxgi.dll`, `winmm.dll`, `d3d12.dll`, `dbghelp.dll`, `version.dll`, `wininet.dll`, `winhttp.dll`
(or `OptiScaler.asi` with an ASI loader). `OptiScaler.ini` must keep its name. Linux: `WINEDLLOVERRIDES=dxgi=n,b` (the renamed
name). The in-game menu is **keyboard/mouse only** (Insert; Page Up stats, Page Down mode, End toggles FG) — in this kiosk the settings
would have to be written into `OptiScaler.ini` from our own UI. FSR4 ini keys seen: `Fsr4ForceEnableInt8`, `Fsr4EnableWatermark`,
`Fsr4Update` (not on unsupported GPUs).

**Prior art on Linux.**
- **fgmod** (FakeMichau) / **Decky Framegen**: a launch-option wrapper (`~/fgmod/fgmod %command%`) copies the files into the game
  folder at launch; `fgmod-uninstaller.sh %command%` restores. It takes per-game ini values as env on the launch line (the wrapper
  writes them, not OptiScaler). Non-Steam games (Heroic/Lutris) need the wrapper added by hand. Its uninstaller once corrupted game
  files on a second launch (fixed in v0.15.1) — the restore path is the risky part.
- **GOverlay `bgmod`**: a compiled replacement of fgmod, `bgmod … %command%`, per-game config folder (OptiScaler.ini, fakenvapi.ini
  …), backups of overwritten files, `bgmod-uninstaller`; skips native ELF games.
- **0ptiscaler4linux**: an installer script with GPU profiles.

**Risks and difficulties.**
- **It writes into the game folder** — a break from the "env only, never touch the user's files" rule of lsfg-vk/MangoHud. Needs a
  manifest of what was added/backed up, an exact restore that does not clobber a file a game update replaced meanwhile, and a check
  for an existing `dxgi.dll` (ReShade, other mods).
- **Anti-cheat**: an injected DLL in an EAC/BattlEye online game risks a ban; not detectable reliably → at least a warning.
- **Per-game tuning**: spoofing, fakenvapi and NT DLL hooks crash some games (reports: disabling fakenvapi fixed an FSR4 crash in
  DCS World; an RX 6700 user needed spoofing and NT DLL hooks off). No setting fits every game.
- **Moving target**: pin version + sha256 by hand (the `LSFG_VK_RELEASE` pattern); the archive format and file list were not
  checked (if 7z: `bsdtar`/`7z` on the host), and it needs the same entry check as the lsfg-vk tarball.
- **Never both frame generations in one game**: OptiScaler FG and lsfg-vk must be mutually exclusive in the details view.

**Sources** (read 2026-12-03):
- [OptiScaler on GitHub](https://github.com/optiscaler/OptiScaler) · [Releases](https://github.com/optiscaler/OptiScaler/releases) ·
  [Automated Installation wiki](https://github.com/optiscaler/OptiScaler/wiki/Automated-Installation) ·
  [FSR4 Compatibility List](https://github.com/optiscaler/OptiScaler/wiki/FSR4-Compatibility-List/838cc85518a84d60c998764a83268946f46ce681) ·
  [issue #1013 — crash in Wine](https://github.com/optiscaler/OptiScaler/issues/1013)
- [GamingOnLinux — OptiScaler 0.9.0 (2026-04)](https://www.gamingonlinux.com/2026/04/optiscaler-tool-gets-a-huge-new-release-with-more-upscaling-and-frame-generation-goodies/)
- [Proton issue #9908 — FSR4 on RDNA4](https://github.com/ValveSoftware/Proton/issues/9908) ·
  [CachyOS forum — FSR4 on RDNA4](https://discuss.cachyos.org/t/how-to-use-fsr4-on-rdna4-gpus-outdated/9004?page=2)
- [Decky Framegen releases](https://github.com/xXJSONDeruloXx/Decky-Framegen/releases) ·
  [GOverlay README](https://github.com/benjamimgois/goverlay/blob/main/README.md) ·
  [0ptiscaler4linux](https://github.com/ind4skylivey/0ptiscaler4linux)
