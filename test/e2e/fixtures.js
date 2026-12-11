'use strict';

// Fake `window.launcher` data for the e2e smoke (test/e2e/harness.js) — with the REAL response
// shapes of the main.js handlers (see the individual `ipcMain.handle` calls). No Electron
// dependency, the stub preload requires it. Intentionally deterministic (no Math.random).

const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const catalog = require(path.join(root, 'data', 'launcher-catalog.json'));
const mangohudLayout = require(path.join(root, 'lib', 'mangohud', 'mangohud-layout.js'));

let mangohudState = mangohudLayout.normalizeMangohudSettings({}); // the e2e session's MangoHud settings (set-mangohud-settings)

// 5 launchers from the catalog (more than one row of tiles on the Launchers view).
const LAUNCHER_IDS = ['steam', 'heroic', 'retroarch', 'pcsx2', 'melonds'];
const launchers = LAUNCHER_IDS
    .map((id) => catalog.find((c) => c.id === id))
    .filter(Boolean)
    .map((c, i) => ({
        ...c,
        custom: true,
        usage: { count: 5 - i, lastLaunchedAt: new Date(Date.UTC(2026, 8, 20 - i)).toISOString() },
        running: i === 1,
        recentGames: i === 0 ? [
            { key: 'steam-game-1', name: 'Portal 2', cover: null, kind: 'steam', params: { appid: '1' } },
            { key: 'steam-game-2', name: 'Hades', cover: null, kind: 'steam', params: { appid: '2' } },
        ] : [],
    }));

const WORDS = ['Super', 'Mega', 'Zelda', 'Metroid', 'Sonic', 'Kirby', 'Contra', 'Castle', 'Street', 'Final',
    'Dragon', 'Star', 'Tetris', 'Pilot', 'Racer', 'Quest', 'Legend', 'Blaster', 'Ninja', 'Galaxy'];

// ~16 000 RetroArch ROMs, grouped by system (the shape of `list-retroarch-all-games`).
function retroAllGames(total = 16000) {
    const systems = ['Nintendo - Nintendo Entertainment System', 'Nintendo - Super Nintendo Entertainment System',
        'Sega - Mega Drive - Genesis', 'Sony - PlayStation'];
    const per = Math.ceil(total / systems.length);
    return systems.map((system, s) => ({
        system,
        games: Array.from({ length: per }, (_, i) => {
            const n = s * per + i;
            const label = `${WORDS[n % WORDS.length]} ${WORDS[(n * 7) % WORDS.length]} ${n}`;
            return { label, path: `/roms/${s}/${n}.zip`, cover: null };
        }),
    }));
}

const RETRO_ALL = retroAllGames();

// The first ROM of the system list is a collapsed title (main's `variants`, lib/games/retroarch-lists.js) — the details card's
// "Versions" row.
function withVersions(games) {
    const [first, ...rest] = games;
    const variants = [{ label: first.label, path: first.path, cover: null }, { label: `${first.label} (Europe)`, path: `${first.path}.eu`, cover: null }];
    return [{ ...first, variants }, ...rest];
}

const steamGames = Array.from({ length: 40 }, (_, i) => ({
    name: `${WORDS[i % WORDS.length]} Steam ${i}`, source: 'steam', appid: String(1000 + i), cover: null,
}));
// lib/ipc/game-details-ipc.js `getGameFacets` (the Games panel's △ filter): every Steam game PC with a genre in turn, every 3rd for 4 players,
// every 5th played; the RetroArch systems with their platform, every 4th ROM a platformer.
const GAME_FACET_GENRES = ['action', 'rpg', 'platformer', 'racing'];
const RETRO_PLATFORMS = {
    'Nintendo - Nintendo Entertainment System': 'nes', 'Nintendo - Super Nintendo Entertainment System': 'snes',
    'Sega - Mega Drive - Genesis': 'megadrive', 'Sony - PlayStation': 'psx',
};
const GAME_FACETS = {
    ok: true,
    keys: Object.fromEntries(steamGames.map((g, i) => [`steam-game-${g.appid}`, {
        platform: 'pc', genres: [GAME_FACET_GENRES[i % GAME_FACET_GENRES.length]], ...(i % 3 === 0 ? { players: 4 } : {}),
        ...(i % 5 === 0 ? { played: true } : {}),
    }])),
    retro: Object.fromEntries(RETRO_ALL.map((grp) => [grp.system, {
        platform: RETRO_PLATFORMS[grp.system],
        games: Object.fromEntries(grp.games.filter((_, i) => i % 4 === 0).map((g) => [g.label, { genres: ['platformer'] }])),
    }])),
};
// The `get-proton-game` payload of a Heroic game (other keys: no Proton runner); `mode` = the fsr4 row's mode, `own` = the value rows' values.
function protonGameFixture(key, mode, own = {}) {
    if (!String(key).startsWith('heroic-game-')) return { ok: true, available: false, runner: '', readsSwitches: false, switches: [], values: [] };
    const sw = (id, env, extra = {}) => ({ id, env, requires: null, mode: 'default', defaultOn: false, on: false, heroic: null, blocked: false, active: false, ...extra });
    const fsr4On = mode === 'default' || mode === 'on';
    return {
        ok: true, available: true, client: 'heroic', runner: 'GE-Proton10-34', runnerMissing: false, wrapped: true, readsSwitches: true,
        switches: [
            sw('wayland', 'PROTON_ENABLE_WAYLAND', { heroic: '1', active: true }),
            sw('hdr', 'PROTON_ENABLE_HDR', { requires: 'wayland' }),
            sw('fsr4', 'PROTON_FSR4_UPGRADE', { mode, defaultOn: true, on: fsr4On, active: fsr4On }),
            sw('fsr4Indicator', 'PROTON_FSR4_INDICATOR'),
            sw('xess', 'PROTON_XESS_UPGRADE'),
            sw('ds5AsDs4', 'PROTON_SONY_DUALSENSE_AS_DUALSHOCK4'),
            sw('sonyXinput', 'PROTON_SONY_HIDRAW_XINPUT'),
            sw('pipewire', 'PROTON_ENABLE_PIPEWIRE'),
            sw('log', 'PROTON_LOG'),
            sw('wined3d', 'PROTON_USE_WINED3D'),
            sw('noNtsync', 'PROTON_NO_NTSYNC'),
            sw('zink', 'MESA_LOADER_DRIVER_OVERRIDE', { value: 'zink', anyProton: true, heroic: 'zink', heroicOn: true, active: true }),
        ],
        values: [
            { id: 'waylandMonitor', env: 'PROTON_WAYLAND_MONITOR', requires: 'wayland', value: own.waylandMonitor || '', heroic: null,
                blocked: false, active: !!own.waylandMonitor,
                options: [{ value: 'DP-3', label: 'DP-3 — 2560×1080' }, { value: 'HDMI-A-1', label: 'HDMI-A-1 — 3840×2160' }] },
            { id: 'fsr4Version', env: 'PROTON_FSR4_UPGRADE', requires: 'fsr4', value: own.fsr4Version || '', heroic: null,
                blocked: !fsr4On, active: fsr4On && !!own.fsr4Version, options: [{ value: '4.1.1', label: '4.1.1' }, { value: '4.0.0', label: '4.0.0' }] },
        ],
    };
}

const heroicGames = Array.from({ length: 12 }, (_, i) => ({
    name: `${WORDS[(i + 3) % WORDS.length]} GOG ${i}`, source: 'gog', appName: `gog${i}`, cover: null,
}));

const ok = (items) => ({ ok: true, items });

const GAME_DETAILS_BASE = {
        ok: true,
        launcher: { count: 3, totalMs: 5400000, lastLaunchedAt: '2026-09-20T10:00:00.000Z' },
        native: { playtimeMs: null, lastPlayedAt: 1758362400000, label: 'Steam' },
        file: null,
        cover: { override: null, suggestion: '/home/e2e/Pictures/launchers-launcher/covers/steam/1.png' },
        // where the pictures come from (lib/games/art-origin.js)
        art: {
            source: 'Steam',
            cover: { origin: 'source', path: '/home/e2e/.steam/steam/appcache/librarycache/1/library_600x900.jpg' },
            hero: { origin: 'none' },
        },
    };
// A RetroArch game: the fields of RetroArch's own content database (lib/games/metadata/retroarch-metadata.js) — "Max. players" among them.
const RETRO_DETAILS = {
    ...GAME_DETAILS_BASE, native: null, metadata: { developer: 'Square', genres: ['Role-playing (RPG)'], year: 1993, players: 3 },
    art: {
        source: 'RetroArch',
        cover: { origin: 'source', service: 'libretro-thumbnails', path: '/home/e2e/.config/retroarch/thumbnails/NES/Named_Boxarts/x.png' },
        hero: { origin: 'none' },
    },
};

// invoke calls: method name -> return value (the stub wraps it in Promise.resolve).
const INVOKE = {
    getLaunchers: launchers,
    getCustomSections: [],
    // save-custom-section: a create answers with a fixed new id (the sidebar then switches to it).
    saveCustomSection: (p) => ({ ok: true, sections: [{ id: p.id || 'section-e2e', name: p.name, icon: p.icon }], id: p.id || 'section-e2e' }),
    removeCustomSection: () => ({ ok: true, sections: [] }),
    getContinueGames: [
        { key: 'steam-game-1', name: 'Portal 2', cover: null, kind: 'steam', params: { appid: '1' }, lastLaunchedAt: '2026-09-20T10:00:00.000Z' },
        // With art: a portrait "cover" + (getGameDetails below) a landscape hero — the sidebar games view's selected card / backdrop.
        { key: 'steam-game-2', name: 'Ashen Frontier', cover: path.join(root, 'assets', 'logo', 'logo-512.png'), kind: 'steam', params: { appid: '2' },
          lastLaunchedAt: '2026-09-19T10:00:00.000Z' },
    ],
    getFavoriteGames: [],
    // toggle-favorite-game: the stub keeps no state — a pin answers with the one pinned entry, the sidebar Favorites view then shows it.
    toggleFavoriteGame: (entry) => ({ favorited: true, list: [entry] }),
    // set-favorite-order: no state — answers "saved" with an empty list (the renderer keeps its own optimistic order on `ok`).
    setFavoriteOrder: () => ({ ok: true, list: [] }),
    // The game collections: no state either — a create answers with the one new collection (+ its first game), a toggle with the one
    // collection holding the game.
    getGameCollections: [],
    saveGameCollection: (p) => ({
        ok: true, id: p.id || 'collection-e2e',
        collections: [{ id: p.id || 'collection-e2e', name: p.name, icon: p.icon || 'folder', games: p.game ? [p.game] : [] }],
    }),
    removeGameCollection: () => ({ ok: true, collections: [] }),
    toggleGameInCollection: (id, entry) => ({ ok: true, added: true, collections: [{ id, name: 'Kanapé co-op', icon: 'users', games: [entry] }] }),
    // The preference keys (lib/prefs.js PREFS) over the generic `getPref(key)`; an unlisted key → undefined (the renderer's default).
    getPref: (key) => ({
        language: 'hu',
        uiScale: 'normal',
        colorScheme: 'mint',
        keyboardLayout: 'abc',
        gameStripBottom: false,
        mainController: null,
        controllerAutostart: true,
        alwaysOnTop: true,
        startWithSystem: false,
        coverDownload: true,
        retroOneVariant: true,
        launcherStayOpen: { recomplauncher: false },
        idleTimeout: 3,
        volumeStep: 5,
        volumeMax: 100,
        tvExitHold: 5,
        screenDim: 0,
        nightMode: 0,
        autoSuspend: 0,
        idleDisconnect: 0,
        doNotDisturb: true,
        appAutoUpdate: true,
        forceCloseCombo: true,
        disconnectOnExit: true,
        gamesHiddenSources: [],
        gamesViewMode: {},
        seenTips: [],
        hiddenGames: [],
        gamesSortMode: {},
        feedback: { sound: false, rumble: false, motion: true, contrast: false },
        protonDefaults: { wayland: false, hdr: false, fsr4: true, fsr4Indicator: false, xess: false, ds5AsDs4: false, sonyXinput: false, pipewire: false, log: false, wined3d: false, noNtsync: false },
    })[key],
    getTvCapabilities: { cec: false },
    getSleepTimer: { minutes: 0, endsAt: null },
    readClipboardText: { ok: true, text: '' },
    getGamesWarmupState: { running: false, done: 0, total: 0 },
    getDownloadActivity: { ok: true, items: [] },
    getSetupState: { done: true },
    getChangelog: { pending: false, heading: '', lines: [] },
    getGamesCacheInfo: ok([{ id: 'covers', path: '/home/e2e/.local/share/launchers-launcher/covers', bytes: 48200000, files: 812 }, { id: 'scan', path: '/home/e2e/.local/share/launchers-launcher/scan-cache', bytes: 910000, files: 4 }]),
    clearGamesCache: { ok: true, freedBytes: 49110000 },
    noteGamesSeen: { ok: true, newKeys: [] },
    listCoverImages: { ok: true, items: [] },
    setArtFromScreenshot: (p) => ({ ok: true, dest: `/home/e2e/Pictures/launchers-launcher/${p && p.target === 'hero' ? 'heroes' : 'covers'}/x.png` }),
    clearHeroOverride: { ok: true, removed: 1 },
    listSettingsExports: { ok: true, items: [] },
    forgetWifi: { ok: true, removed: 1 },
    getGameLaunchOption: { ok: true, text: '' },
    getFrameGen: { ok: true, multiplier: 0, fpsCap: true, flowScale: 1 },
    setFrameGenFpsCap: { ok: true, on: false },
    setFrameGenFlowScale: { ok: true, flowScale: 0.75 },
    setFrameGen: { ok: true, multiplier: 2 },
    setFrameGenPerformance: { ok: true, on: true },
    installFrameGenLayer: { ok: true },
    grantFrameGenDll: { ok: true },
    // the duck badge: a sidebar strip card (the selected one with art) + a PCSX2 cell of the Games panel
    getFrameGenGames: { ok: true, games: { 'steam-game-2': 2, 'pcsx2-game-SLUS-0': 2 } },
    // The cover badges: the overlay on for one PS2 game (default off), a Proton switch active for one Heroic game; no icons → our own.
    getMangohudGames: { ok: true, defaultOn: false, games: { 'pcsx2-game-SLUS-0': true, 'pcsx2-game-SLUS-1': false }, badge: null },
    getProtonGames: { ok: true, games: ['heroic-game-gog0'], badge: null },
    // lib/ipc/steam-env-ipc.js: Hades (steam-game-2) has the env wrapper in its Steam launch option (its duck badge shows), Portal 2 not.
    getSteamEnvGames: { ok: true, games: ['2'] },
    getSteamEnvGame: (key) => (String(key).startsWith('steam-game-')
        ? { ok: true, available: true, supported: true, wrapped: key === 'steam-game-2', seen: true, option: '' }
        : { ok: true, available: false }),
    copySteamLaunchOption: { ok: true, text: '/home/e2e/.local/share/launchers-launcher/steam-env.sh %command%', wrapped: false, copied: true },
    installLsfgVk: { ok: true, version: '2.0.0' },
    removeLsfgVkLegacy: { ok: true, removed: [], manual: [] },
    openLosslessSteam: { ok: true },
    setEmulatorVulkan: { ok: true },
    getFrameGenStatus: {
        ok: true, layerVersion: 2, supportedVersion: 2, dll: '/home/e2e/.local/share/Steam/steamapps/common/Lossless Scaling/lsfg-vk.dll',
        performance: false, display: { name: 'HDMI-A-1', refresh: 60 }, release: '2.0.0', legacy: [],
        lossless: { installed: true, betaKey: 'lsfg-vk', dllName: 'lsfg-vk.dll' },
        apps: [
            { launcherId: 'retroarch', name: 'RetroArch', appId: null, flatpak: false, branch: null, layerInstalled: null, dllVisible: null, checkFailed: false, renderer: { supported: true, state: 'other', label: 'OpenGL', ok: false }, ready: false },
            { launcherId: 'pcsx2', name: 'PCSX2', appId: 'net.pcsx2.PCSX2', flatpak: true, branch: '25.08', layerInstalled: false, dllVisible: false, checkFailed: false, renderer: { supported: true, state: 'auto', label: 'Automatic', ok: false }, ready: false },
        ],
    },
    // MangoHud: the real layout module, so the preview gets what main would send; a stateful settings store for the e2e session
    getMangohudStatus: () => ({
        ok: true, host: { installed: true, manifest: '/usr/share/vulkan/implicit_layer.d/MangoHud.x86_64.json' },
        apps: [
            { launcherId: 'retroarch', name: 'RetroArch', appId: null, flatpak: false, branch: null, layerInstalled: null, checkFailed: false, renderer: { supported: true, state: 'other', label: 'OpenGL', ok: false }, unsupported: false, ready: false },
            { launcherId: 'pcsx2', name: 'PCSX2', appId: 'net.pcsx2.PCSX2', flatpak: true, branch: '25.08', layerInstalled: false, checkFailed: false, renderer: { supported: true, state: 'vulkan', label: 'Vulkan', ok: true }, unsupported: false, ready: false },
        ],
        settings: mangohudState, layout: mangohudLayout.resolveMangohudLayout(mangohudState), options: mangohudLayout.mangohudOptions(),
    }),
    setMangohudSettings: (patch) => {
        if (!mangohudLayout.validMangohudPatch(patch)) return { ok: false };
        mangohudState = mangohudLayout.normalizeMangohudSettings({ ...mangohudState, ...patch });
        return { ok: true, settings: mangohudState, layout: mangohudLayout.resolveMangohudLayout(mangohudState) };
    },
    resetMangohudLook: () => {
        mangohudState = mangohudLayout.normalizeMangohudSettings({ enabled: mangohudState.enabled });
        return { ok: true, settings: mangohudState, layout: mangohudLayout.resolveMangohudLayout(mangohudState) };
    },
    getMangohudGame: { ok: true, mode: 'default', defaultOn: false },
    setMangohudGame: (key, mode) => ({ ok: true, mode, defaultOn: mangohudState.enabled }),
    // lib/ipc/proton-ipc.js `getGame` — a Heroic game on GE-Proton, FSR4 on by default, Wayland set in Heroic itself.
    getProtonGame: (key) => protonGameFixture(key, 'default'),
    setProtonGame: (key, id, mode) => protonGameFixture(key, mode),
    setProtonGameValue: (key, id, value) => protonGameFixture(key, 'default', { [id]: value }),
    installMangohudLayer: { ok: true },
    getActiveSession: null,
    listRomGrants: { ok: true, items: [] },
    getGamesSortStats: { ok: true, items: {} },
    getGameFacets: GAME_FACETS,
    getMelondsRomDirs: [],
    getRomAccess: { ok: true, items: [] },
    // lib/ipc/emu-setup-ipc.js `getEmuSetup` — a game folder with NES games, no PS2 BIOS yet, PCSX2 not started yet
    getEmuSetup: {
        ok: true, romRoot: '/home/user/ROMs', suggested: { path: '/home/user/ROMs', exists: true }, biosDir: '/home/user/ROMs/bios',
        biosDirCustom: false, scanning: false, emulatorIds: ['duckstation', 'pcsx2', 'ppsspp', 'dolphin', 'cemu', 'ryujinx', 'melonds', 'retroarch'],
        emulators: [
            { id: 'retroarch', name: 'RetroArch', checks: [
                { id: 'folder', state: 'ok', params: { folders: 'nes, snes, gba', files: 12 } },
                { id: 'retroBios', state: 'info', params: { systems: '' } },
                { id: 'cores', state: 'todo', params: { folders: 'snes' } },
            ] },
            { id: 'pcsx2', name: 'PCSX2', checks: [
                { id: 'folder', state: 'info', params: { folders: 'ps2', files: 0 } },
                { id: 'bios', state: 'todo', params: { system: 'PS2', count: 0 } },
                { id: 'seed', state: 'info', params: { by: 'pending' } },
            ] },
            { id: 'melonds', name: 'melonDS', checks: [{ id: 'folder', state: 'ok', params: { folders: 'nds', files: 3 } }] },
        ],
    },
    setRomRoot: { ok: true, created: 0, granted: 0, biosCopied: 0, scanning: false },
    refreshEmuSetup: { ok: true, created: 0, granted: 0, biosCopied: 0, scanning: false },
    setBiosDir: (dir) => ({ ok: true, biosDir: dir || '/home/user/ROMs/bios' }),
    importBios: { ok: true, found: 0, copied: 0, failed: 0 },
    scanRetroarch: { ok: true, started: true },
    getDisplayConfig: { monitor: 'DP-3', sink: null, desktop: null },
    getAppInfo: { version: '1.0.0', electron: process.versions.electron || '?', node: process.versions.node, chrome: process.versions.chrome || '?', gpu: 'enabled', gpuReason: null, ozone: 'wayland', desktop: 'kde', formatDrift: [],
        execStats: { total: 240, since: 0, elapsedMs: 20 * 60000, commands: [{ cmd: 'ps', count: 110 }, { cmd: 'flatpak ps', count: 110 }, { cmd: 'pactl list', count: 20 }] },
        // lib/update/installed-copies-check.js: the /usr/local/bin watcher is older than the repo's
        installedCopies: {
            state: 'differs',
            copies: [
                { id: 'watcher-script', path: '/usr/local/bin/launchers-launcher-watcher.sh', status: 'differs' },
                { id: 'watcher-unit', path: '/home/user/.config/systemd/user/launchers-launcher-watcher.service', status: 'same' },
                { id: 'bt-trigger-unit', path: '/home/user/.config/systemd/user/launchers-launcher-bt-trigger.service', status: 'same' },
                { id: 'desktop-entry', path: '/home/user/.local/share/applications/launchers-launcher.desktop', status: 'same' },
            ],
            fixes: [{ ids: ['watcher-script'], cmd: 'sudo cp ~/launchers-launcher/bin/launchers-launcher-watcher.sh /usr/local/bin/' }],
        } },
    getStartupTimeline: [{ name: 'appReady', ms: 180 }, { name: 'windowCreated', ms: 640 }, { name: 'launchersRendered', ms: 1350 }],
    getSelftest: [{ cmd: 'pactl', ok: true }, { cmd: 'kscreen-doctor', ok: false }],
    installHostPackages: {
        ok: true, installer: 'pkcon', packages: ['libkscreen-bin'], unmapped: [], missingAfter: [],
        selftest: [{ cmd: 'pactl', ok: true }, { cmd: 'kscreen-doctor', ok: true }],
    },
    getUsageStats: ok([
        { key: 'steam', kind: 'launcher', name: 'Steam', count: 5, totalMs: 3600000, lastSessionMs: 60000, lastLaunchedAt: '2026-09-20T10:00:00.000Z' },
    ]),
    getVolume: 40,
    checkUpdate: { state: 'up-to-date' },
    getAppUpdates: {
        enabled: true, running: false, cancelled: false, lastRunAt: Date.UTC(2026, 11, 3, 9, 30),
        items: [
            { id: 'net.pcsx2.PCSX2', name: 'PCSX2', status: 'updated', from: 'v2.8.2', to: 'v2.8.3' },
            { id: 'rpcs3', name: 'RPCS3', status: 'skipped', reason: 'running' },
            { id: 'org.ppsspp.PPSSPP', name: 'PPSSPP', status: 'up-to-date', to: '1.20.4' },
        ],
    },
    checkDependencies: {
        ok: true,
        outdated: [{ name: 'typescript', current: '5.9.3', wanted: '5.9.3', latest: '7.0.2', major: true }],
        audit: { total: 0, critical: 0, high: 0, moderate: 0, low: 0 },
    },
    listGames: ok([...steamGames, ...heroicGames]),
    getSaveBackupState: {
        ok: true, dir: '/home/e2e/launchers-launcher-saves', isDefaultDir: true, running: false, compressor: 'zstd', keep: 5,
        sources: [
            { id: 'pcsx2', name: 'PCSX2', bytes: 17300000, paths: [{ path: '/home/e2e/.var/app/net.pcsx2.PCSX2/config/PCSX2/memcards', bytes: 17300000 }] },
            { id: 'retroarch', name: 'RetroArch', bytes: 400000, paths: [{ path: '/home/e2e/.var/app/org.libretro.RetroArch/config/retroarch/saves', bytes: 400000 }] },
        ],
        backups: [{ name: 'launchers-launcher-saves-2026-09-24_210000.tar.zst', bytes: 6840871, mtimeMs: 1790276400000 }],
    },
    setSaveBackupDir: { ok: true, dir: '/home' },
    getGameDetails: (entry) => (entry && entry.key === 'steam-game-2' ? {
        ok: true,
        launcher: { count: 9, totalMs: 511200000, lastLaunchedAt: new Date(Date.now() - 86400000).toISOString() },
        native: null,
        file: null,
        cover: { override: null, suggestion: null },
        metadata: { genres: ['Akció', 'Szerepjáték'], year: 2023, achievements: { achieved: 38, total: 52 },
            // `full` = the zoomed viewer's list (the files the launcher saved itself): the 3 thumbnails + more; index 5 was deleted
            // meanwhile (does not load → a note instead of the image).
            screenshots: { count: 26, thumbs: ['dusk', 'carbon', 'aurora'].map((b) => path.join(root, 'test', 'fixtures', 'e2e-images', `${b}.svg`)),
                full: ['dusk', 'carbon', 'aurora', 'ember', 'forest', 'deleted-meanwhile', ...Array(20).fill('ember')]
                    .map((b) => path.join(root, 'test', 'fixtures', 'e2e-images', `${b}.svg`)) },
            developer: 'Ember Forge', description: 'A short summary from the launcher or the metadata source: what the game is about, genre, developer. At most three lines; the full text opens with the details button.', hero: path.join(root, 'test', 'fixtures', 'e2e-images', 'aurora.svg'),
            logo: path.join(root, 'test', 'fixtures', 'e2e-images', 'wordmark.svg') },
    } : entry && entry.kind === 'retroarch' ? RETRO_DETAILS : GAME_DETAILS_BASE),
    listRetroarchSystems: ok(RETRO_ALL.map((g) => ({ system: g.system, count: g.games.length }))),
    // The RetroArch launcher menu's "Download missing covers" page (renderer/home/card-menu-covers.js).
    getRetroarchCoverPlan: {
        ok: true, downloadOn: true, job: { current: null, queue: [], finished: null },
        items: [
            { system: 'Nintendo - Nintendo Entertainment System', games: 2833, missing: 2811 },
            ...['Nintendo - Nintendo 64', 'Nintendo - Super Nintendo Entertainment System', 'Sega - Mega Drive - Genesis', 'Sega - Game Gear',
                'Sega - Master System - Mark III', 'Sony - PlayStation', 'MAME 2003-Plus', 'DOS'].map((system) => ({ system, games: 100, missing: 0 })),
        ],
    },
    estimateRetroarchCovers: (system) => ({ ok: true, system, known: true, missing: 2811, available: 2707, bytes: 1450000000 }),
    listRetroarchAllGames: ok(RETRO_ALL),
    listRetroarchGames: ok(withVersions(RETRO_ALL[0].games.slice(0, 500))),
    // The shared `list-emulator-games` { source } — per source; the rest are empty.
    listEmulatorGames: ({ source } = {}) => ({
        pcsx2: ok(Array.from({ length: 30 }, (_, i) => ({ id: `SLUS-${i}`, name: `PS2 ${WORDS[i % WORDS.length]} ${i}`, path: `/ps2/${i}.iso`, serial: `SLUS-${i}`, cover: null }))),
        melonds: ok(Array.from({ length: 10 }, (_, i) => ({ id: `NDS${i}`, name: `DS ${WORDS[i]} ${i}`, path: `/nds/${i}.nds`, gamecode: `A${i}`, cover: null }))),
        // id-launched (`recompId`), one recomp + one game of a multi-game recomp
        recomplauncher: ok([
            { id: 'zelda64recomp', recompId: 'zelda64recomp', name: 'Zelda 64: Recompiled', path: '/g/zelda64recomp', cover: null, lastPlayedAt: null, playtimeMs: 0 },
            { id: 'cogbox--gow1', recompId: 'cogbox--gow1', name: 'God of War', path: '/g/cogbox', cover: null, lastPlayedAt: null, playtimeMs: 0 },
        ]),
    }[source] || ok([])),
    listAudioSinks: ok([{ name: 'alsa_output.hdmi', description: 'HDMI / TV' }, { name: 'alsa_output.usb', description: 'USB headphones' }]),
    listMonitors: ok([
        { name: 'DP-3', label: 'DP-3 — 2560×1080', active: true, priority: 1 },
        { name: 'HDMI-A-1', label: 'HDMI-A-1 — 3840×2160', active: false, priority: 0 },
    ]),
    listBtDevices: ok([
        { mac: 'AA:BB:CC:DD:EE:FF', name: 'DualSense', btName: 'DualSense', customName: false, connected: true, battery: 80, type: 'dualsense' },
        { mac: '11:22:33:44:55:66', name: 'Left pad', btName: 'DualSense', customName: true, connected: false, battery: null, type: 'dualsense' },
    ]),
    setBtDeviceName: ok([{ mac: 'AA:BB:CC:DD:EE:FF', name: 'Right pad', btName: 'DualSense', customName: true, connected: true, battery: 80, type: 'dualsense' }]),
    listWifi: { ok: true, device: true, radio: true, items: [
        { ssid: 'Home', signal: 80, active: true, security: 'WPA2', secured: true, enterprise: false, saved: true },
        { ssid: 'Neighbor 5G', signal: 40, active: false, security: 'WPA2 WPA3', secured: true, enterprise: false, saved: false },
    ] },
    setWifiRadio: { ok: true },
    listLauncherCatalog: ok(catalog.map((c) => ({ ...c, installed: true, active: LAUNCHER_IDS.includes(c.id), known: true }))),
    findLauncherExecutables: { ok: true, guess: false, items: [{ path: '/opt/ryujinx/Ryujinx', name: 'Ryujinx' }] },
    setLauncherPath: { ok: true },
    listConfigBackups: ok([{ name: 'config.json.bak-2026-09-23', kind: 'daily', date: '2026-09-23', mtimeMs: 0, size: 2048 }]),
    listTvModeApps: {
        running: ['org.mozilla.firefox'], selected: ['com.spotify.Client'], closeNative: ['soffice.bin'], nativeRunning: [],
        preCommands: ['ssh nas sleep'],
    },
    listIcons: ok([]),
    listInstalledApps: ok([
        { key: 'flatpak:org.foo.Bar', kind: 'flatpak', name: 'Bar Game', appId: 'org.foo.Bar', cmd: 'flatpak', args: ['run', 'org.foo.Bar'], icon: null, known: false },
        { key: 'desktop:firefox', kind: 'native', name: 'Firefox', desktopId: 'firefox', cmd: 'firefox', args: [], icon: null, known: false },
    ]),
    readLog: ok([
        { text: '[2026-09-24T10:00:00.000Z] start', level: 'info' },
        { text: '[2026-09-24T10:00:01.000Z] WARN TV power-on skipped', level: 'warn' },
        { text: '[2026-09-24T10:00:02.000Z] ERROR [renderer] boom', level: 'error' },
    ]),
    exportLog: { ok: true, file: '/home/e2e/launchers-launcher-log-2026-09-25_120000.txt', bytes: 100 },
    exportBugReport: { ok: true, file: '/home/e2e/launchers-launcher-bug-report-2026-12-04_120000.zip', bytes: 1000 },
    browseDir: { ok: true, path: '/home', parent: '/', dirs: [] },
    resolveComboPad: { ok: false, matched: false, mac: null },
};

module.exports = { INVOKE, launchers, RETRO_ALL, WORDS };
