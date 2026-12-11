// @ts-check
const { contextBridge, ipcRenderer } = require('electron');

// The IPC channel names are written as literals right in the methods below — each channel appears ONCE in this file, the direction is the
// call: `invoke` = renderer -> main with a value (ipcMain.handle), `send` = fire-and-forget (ipcMain.on), `on` = a main -> renderer push
// (sendToRenderer). The other side is the `lib/ipc` modules (the same literals); the preload is sandboxed and cannot require a shared
// constants file, so test/contracts/ipc-channels.test.js checks the two sides against each other at source level.

// Synchronous boot state (the safe-mode reason + a corrupt-config rescue of this start) — known BEFORE the first paint. `sendSync`; the
// main handler is registered at module load.
/** @type {{ safeMode: string|null, configRecovery: { backupDate: string|null } | null }} */
let bootState = { safeMode: null, configRecovery: null };
try {
    const s = ipcRenderer.sendSync('get-boot-state');
    if (s && typeof s === 'object') bootState = s;
} catch (err) { /* the preload never runs before the main handler, but stay defensive */ }

// The preference keys reachable over the generic `get-pref` / `set-pref` / `pref-changed` triple — `PREFS` of lib/prefs.js (the preload is
// sandboxed and cannot require it; test/contracts/pref-keys.test.js checks the two lists match). A mistyped key fails the renderer typecheck.
/** @typedef {'language' | 'uiScale' | 'colorScheme' | 'keyboardLayout' | 'mainController' | 'controllerAutostart' | 'alwaysOnTop' | 'startWithSystem' |
 *     'coverDownload' | 'idleTimeout' | 'volumeStep' | 'volumeMax' | 'tvExitHold' | 'screenDim' | 'nightMode' | 'disconnectOnExit' |
 *     'playtimeReminder' | 'autoSuspend' | 'idleDisconnect' | 'doNotDisturb' | 'forceCloseCombo' | 'appAutoUpdate' | 'gamesHiddenSources' |
 *     'gamesViewMode' | 'seenTips' | 'hiddenGames' | 'gamesSortMode' | 'feedback' | 'protonDefaults' | 'retroOneVariant' |
 *     'gameStripBottom' | 'launcherStayOpen'} PrefKey */

// The API exposed to the renderer (`window.launcher`). A separate constant so its type is available
// to the renderer typecheck (`renderer/globals.d.ts` → `LauncherApi`) — a mistyped / nonexistent
// `window.launcher.x()` call fails at compile time.
const api = {
    // 'crashes' | 'renderer' | 'env' | null — the safe-mode bar (renderer/main.js), see lib/startup/safe-mode.js.
    initialSafeMode: bootState.safeMode || null,
    // `{ backupDate }` — a corrupt config.json was set aside at this start and the daily backup of that date restored (`null` = no
    // intact backup, clean settings); `null` = nothing happened. The one-time toast of renderer/home/config-recovery-toast.js.
    initialConfigRecovery: bootState.configRecovery || null,
    // Preferences (lib/prefs.js PREFS): the stored value / write (validated by main, confirmed by the `pref-changed` push
    // `{ key, ok, value }` — on a failed write `value` is the old one).
    /** @param {PrefKey} key */
    getPref: (key) => ipcRenderer.invoke('get-pref', key),
    /** @param {PrefKey} key @param {any} value */
    setPref: (key, value) => ipcRenderer.send('set-pref', { key, value }),
    /** @param {(data: { key: PrefKey, ok: boolean, value: any }) => void} cb */
    onPrefChanged: (cb) => { ipcRenderer.on('pref-changed', (_, data) => cb(data)); },
    getLaunchers: () => ipcRenderer.invoke('get-launchers'),
    getContinueGames: () => ipcRenderer.invoke('get-continue-games'),
    getFavoriteGames: () => ipcRenderer.invoke('get-favorite-games'),
    toggleFavoriteGame: (entry) => ipcRenderer.invoke('toggle-favorite-game', entry),
    setFavoriteOrder: (keys) => ipcRenderer.invoke('set-favorite-order', keys),
    // The user's game collections (lib/ipc/game-collections-ipc.js): save = create (+ its first `game`) / rename.
    getGameCollections: () => ipcRenderer.invoke('get-game-collections'),
    saveGameCollection: (payload) => ipcRenderer.invoke('save-game-collection', payload),
    removeGameCollection: (id) => ipcRenderer.invoke('remove-game-collection', id),
    toggleGameInCollection: (id, entry) => ipcRenderer.invoke('toggle-game-in-collection', { id, entry }),
    setLauncherOrder: (ids) => ipcRenderer.send('set-launcher-order', ids),
    setLauncherAccent: (payload) => ipcRenderer.send('set-launcher-accent', payload),
    // `{ id, category }` — a built-in category (launcher/emulator/media) or a custom section id.
    setLauncherCategory: (payload) => ipcRenderer.send('set-launcher-category', payload),
    getCustomSections: () => ipcRenderer.invoke('get-custom-sections'),
    // `{ id?, name, icon }` — no id = create. → `{ ok, sections, id }`
    saveCustomSection: (payload) => ipcRenderer.invoke('save-custom-section', payload),
    removeCustomSection: (id) => ipcRenderer.invoke('remove-custom-section', id),
    listLauncherCatalog: () => ipcRenderer.invoke('list-launcher-catalog'),
    // Manually set native launcher: `{ id, dir }` → the programs found in the
    // folder; `{ id, path, apply? }` → save (null path = clear).
    findLauncherExecutables: (payload) => ipcRenderer.invoke('find-launcher-executables', payload),
    setLauncherPath: (payload) => ipcRenderer.invoke('set-launcher-path', payload),
    // "+ Add launcher" wizard: installed flatpak + native (.desktop) apps, with icons — { ok, items }
    listInstalledApps: () => ipcRenderer.invoke('list-installed-apps'),
    listIcons: () => ipcRenderer.invoke('list-icons'),
    addLauncher: (payload) => ipcRenderer.send('add-launcher', payload),
    removeLauncher: (id) => ipcRenderer.send('remove-launcher', id),
    undoRemoveLauncher: (id) => ipcRenderer.send('undo-remove-launcher', id),
    // Switch a dual-variant catalog launcher native ↔ flatpak (`{ id, variant }`).
    setLauncherVariant: (payload) => ipcRenderer.send('set-launcher-variant', payload),
    installFlatpak: (payload) => ipcRenderer.send('install-flatpak', payload),
    // the setup wizard's batch: the chosen, not installed catalog launchers in one transaction (`{ ids }`)
    installFlatpaks: (ids) => ipcRenderer.send('install-flatpaks', { ids }),
    launch: (appId) => ipcRenderer.send('launch-app', appId),
    // A game of any source: { kind: 'steam' | 'heroic' | 'retroarch' | 'lutris' | 'custom' | <registry emulator id>, name, …params }
    launchGame: (payload) => ipcRenderer.send('launch-game', payload),
    quit: () => ipcRenderer.send('quit-launcher'),
    readClipboardText: () => ipcRenderer.invoke('read-clipboard-text'),
    exitTvMode: () => ipcRenderer.send('exit-tv-mode'),
    listAudioSinks: () => ipcRenderer.invoke('list-audio-sinks'),
    setAudioSink: (name) => ipcRenderer.send('set-audio-sink', name),
    listMonitors: () => ipcRenderer.invoke('list-monitors'),
    getDisplayConfig: () => ipcRenderer.invoke('get-display-config'),
    getAppInfo: () => ipcRenderer.invoke('get-app-info'),
    getStartupTimeline: () => ipcRenderer.invoke('get-startup-timeline'),
    reportStartupMark: (name) => ipcRenderer.send('startup-mark', name),
    rendererHeartbeat: (state) => ipcRenderer.send('renderer-heartbeat', state), // `{ idle, hidden }` — the hang watchdog (renderer/heartbeat.js)
    getSelftest: () => ipcRenderer.invoke('get-selftest'),
    installHostPackages: () => ipcRenderer.invoke('install-host-packages'),
    getUsageStats: () => ipcRenderer.invoke('get-usage-stats'),
    getTvCapabilities: () => ipcRenderer.invoke('get-tv-capabilities'),
    checkUpdate: () => ipcRenderer.invoke('check-update'),
    listConfigBackups: () => ipcRenderer.invoke('list-config-backups'),
    getSaveBackupState: () => ipcRenderer.invoke('get-save-backup-state'),
    exportLog: () => ipcRenderer.invoke('export-log'),
    // the bug-report package (Diagnostics): `{ devices }` = the view's own query results → `{ ok, file, bytes }` (lib/bug-report/)
    exportBugReport: (payload) => ipcRenderer.invoke('export-bug-report', payload),
    checkDependencies: () => ipcRenderer.invoke('check-dependencies'),
    // the background launcher update: `{ enabled, running, cancelled, lastRunAt, items }` (lib/update/app-updates.js)
    getAppUpdates: () => ipcRenderer.invoke('get-app-updates'),
    setSaveBackupDir: (dir) => ipcRenderer.invoke('set-save-backup-dir', dir),
    runSaveBackup: () => ipcRenderer.send('run-save-backup'),
    setSaveBackupAuto: (mode) => ipcRenderer.invoke('set-save-backup-auto', mode),
    getSaveBackupContents: (name) => ipcRenderer.invoke('get-save-backup-contents', name),
    restoreSaveBackup: (payload) => ipcRenderer.send('restore-save-backup', payload),
    applyUpdate: () => ipcRenderer.send('apply-update'),
    runAppUpdates: () => ipcRenderer.send('run-app-updates'),
    restoreConfigBackup: (name) => ipcRenderer.send('restore-config-backup', name),
    systemAction: (action) => ipcRenderer.send('system-action', action),
    getSleepTimer: () => ipcRenderer.invoke('get-sleep-timer'),
    setSleepTimer: (minutes) => ipcRenderer.send('set-sleep-timer', minutes),
    getChangelog: () => ipcRenderer.invoke('get-changelog'),
    dismissChangelog: () => ipcRenderer.send('dismiss-changelog'),
    setStartupMonitor: (name) => ipcRenderer.send('set-startup-monitor', name),
    confirmStartupMonitor: () => ipcRenderer.send('confirm-startup-monitor'),
    revertStartupMonitor: () => ipcRenderer.send('revert-startup-monitor'),
    setStartupSink: (name) => ipcRenderer.send('set-startup-sink', name),
    setOutputBehavior: (patch) => ipcRenderer.send('set-output-behavior', patch),
    listTvModeApps: () => ipcRenderer.invoke('list-tv-mode-apps'),
    setTvMode: (patch) => ipcRenderer.send('set-tv-mode', patch),
    disconnectIdleControllers: () => ipcRenderer.send('disconnect-idle-controllers'),
    // Cache: { ok, items: [{ id, bytes, files }] } / { ok, freedBytes }.
    getGamesCacheInfo: () => ipcRenderer.invoke('get-games-cache-info'),
    clearGamesCache: () => ipcRenderer.invoke('clear-games-cache'),
    exportSettings: () => ipcRenderer.invoke('export-settings'),
    listSettingsExports: () => ipcRenderer.invoke('list-settings-exports'),
    importSettings: (name) => ipcRenderer.send('import-settings', name),
    listCoverImages: () => ipcRenderer.invoke('list-cover-images'),
    setCoverOverride: (key, path) => ipcRenderer.invoke('set-cover-override', { key, path }),
    clearCoverOverride: (key) => ipcRenderer.invoke('clear-cover-override', key),
    setArtFromScreenshot: (payload) => ipcRenderer.invoke('set-art-from-screenshot', payload),
    clearHeroOverride: (key) => ipcRenderer.invoke('clear-hero-override', key),
    noteGamesSeen: (keys) => ipcRenderer.invoke('note-games-seen', keys),
    getGameLaunchOption: (key) => ipcRenderer.invoke('get-game-launch-option', key),
    setGameLaunchOption: (key, text) => ipcRenderer.invoke('set-game-launch-option', { key, text }),
    // Frame generation (lsfg-vk, lib/ipc/frame-gen-ipc.js): status `{ ok, layerVersion, dll, performance, apps }`, per-game multiplier
    // (0 = off) + FPS cap + flow scale (1 = default), light mode, and the two confirmed flatpak fixes `{ appId }` → `{ ok }`.
    getFrameGenStatus: (opts) => ipcRenderer.invoke('get-frame-gen-status', opts || {}),
    getFrameGen: (key) => ipcRenderer.invoke('get-frame-gen', key),
    setFrameGen: (key, multiplier) => ipcRenderer.invoke('set-frame-gen', { key, multiplier }),
    setFrameGenFpsCap: (key, on) => ipcRenderer.invoke('set-frame-gen-fps-cap', { key, on }),
    setFrameGenFlowScale: (key, flowScale) => ipcRenderer.invoke('set-frame-gen-flow-scale', { key, flowScale }),
    setFrameGenPerformance: (on) => ipcRenderer.invoke('set-frame-gen-performance', !!on),
    installFrameGenLayer: (appId) => ipcRenderer.invoke('install-frame-gen-layer', { appId }),
    grantFrameGenDll: (appId) => ipcRenderer.invoke('grant-frame-gen-dll', { appId }),
    getFrameGenGames: () => ipcRenderer.invoke('get-frame-gen-games'),
    installLsfgVk: () => ipcRenderer.invoke('install-lsfg-vk'),
    removeLsfgVkLegacy: () => ipcRenderer.invoke('remove-lsfg-vk-legacy'),
    openLosslessSteam: () => ipcRenderer.invoke('open-lossless-steam'),
    setEmulatorVulkan: (launcherId) => ipcRenderer.invoke('set-emulator-vulkan', { launcherId }),
    // MangoHud (lib/ipc/mangohud-ipc.js): status `{ ok, host, apps, settings, layout, options }`, a settings patch → `{ ok, settings,
    // layout }`, the per-game override (`default`/`on`/`off`), the confirmed flatpak extension install `{ appId }` → `{ ok }`.
    getMangohudStatus: (opts) => ipcRenderer.invoke('get-mangohud-status', opts || {}),
    setMangohudSettings: (patch) => ipcRenderer.invoke('set-mangohud-settings', patch),
    resetMangohudLook: () => ipcRenderer.invoke('reset-mangohud-look'),
    getMangohudGame: (key) => ipcRenderer.invoke('get-mangohud-game', key),
    setMangohudGame: (key, mode) => ipcRenderer.invoke('set-mangohud-game', { key, mode }),
    installMangohudLayer: (appId) => ipcRenderer.invoke('install-mangohud-layer', { appId }),
    // Proton switches of a Heroic / Steam game (lib/ipc/proton-ipc.js): `{ ok, available, client, runner, runnerMissing, wrapped,
    // readsSwitches, switches, values }`; set = one switch's `default`/`on`/`off`, or a value row's value (`''` = automatic) → the same payload.
    getProtonGame: (key) => ipcRenderer.invoke('get-proton-game', key),
    setProtonGame: (key, id, mode) => ipcRenderer.invoke('set-proton-game', { key, id, mode }),
    setProtonGameValue: (key, id, value) => ipcRenderer.invoke('set-proton-game-value', { key, id, value }),
    // The cover badges: `{ ok, games: [<key>], badge }` (Proton) / `{ ok, defaultOn, games: { <key>: bool }, badge }` (MangoHud).
    getProtonGames: () => ipcRenderer.invoke('get-proton-games'),
    getMangohudGames: () => ipcRenderer.invoke('get-mangohud-games'),
    // The Steam env wrapper (lib/ipc/steam-env-ipc.js): a game's status `{ ok, available, supported, wrapped, seen, option }`, its launch
    // option with the wrapper put on the clipboard `{ ok, text, wrapped }`, the games whose launch option runs it `{ ok, games: [<appid>] }`.
    getSteamEnvGame: (key) => ipcRenderer.invoke('get-steam-env-game', key),
    copySteamLaunchOption: (key) => ipcRenderer.invoke('copy-steam-launch-option', key),
    getSteamEnvGames: () => ipcRenderer.invoke('get-steam-env-games'),
    getGamesSortStats: () => ipcRenderer.invoke('get-games-sort-stats'),
    // The Games panel filter's data: `{ ok, keys: { <favorite key>: facets }, retro: { <system>: { platform, games } } }`.
    getGameFacets: () => ipcRenderer.invoke('get-game-facets'),
    getGamesWarmupState: () => ipcRenderer.invoke('get-games-warmup-state'),
    // The Games panel's manual "Refresh" — rescans every source (Promise).
    refreshGames: () => ipcRenderer.invoke('refresh-games'),
    getSetupState: () => ipcRenderer.invoke('get-setup-state'),
    finishSetup: (data) => ipcRenderer.send('finish-setup', data),
    listBtDevices: (kind) => ipcRenderer.invoke('list-bt-devices', kind),
    setBtDeviceName: (kind, mac, name) => ipcRenderer.invoke('set-bt-device-name', { kind, mac, name }),
    // Wi-Fi (lib/network/wifi.js): { ok, device, radio, items } / { ok, errorKey?, already?, ssid }
    listWifi: (opts) => ipcRenderer.invoke('list-wifi', opts || {}),
    connectWifi: (ssid, password, hidden) => ipcRenderer.invoke('connect-wifi', { ssid, password: password == null ? null : password, hidden: hidden === true }),
    forgetWifi: (ssid) => ipcRenderer.invoke('forget-wifi', ssid),
    setWifiRadio: (on) => ipcRenderer.invoke('set-wifi-radio', !!on),
    // PS combo: which controller (MAC) pressed it — { ok, matched, mac }, see lib/evdev/evdev-pads.js
    resolveComboPad: () => ipcRenderer.invoke('resolve-combo-pad'),
    readLog: () => ipcRenderer.invoke('read-log'),
    listGames: () => ipcRenderer.invoke('list-games'),
    listRetroarchSystems: () => ipcRenderer.invoke('list-retroarch-systems'),
    listRetroarchGames: (system) => ipcRenderer.invoke('list-retroarch-games', system),
    listRetroarchAllGames: () => ipcRenderer.invoke('list-retroarch-all-games'),
    ensureRetroarchGameCovers: (payload) => ipcRenderer.invoke('ensure-retroarch-game-covers', payload),
    // RetroArch launcher menu → "Download missing covers": { ok, items: [{ system, games, missing }], downloadOn, job } / one system's
    // { ok, known, missing, available, bytes } / start (system or null = all) / cancel; the job state arrives on onRetroarchCoversState
    getRetroarchCoverPlan: () => ipcRenderer.invoke('get-retroarch-cover-plan'),
    estimateRetroarchCovers: (system) => ipcRenderer.invoke('estimate-retroarch-covers', system),
    startRetroarchCovers: (system) => ipcRenderer.send('start-retroarch-covers', system),
    cancelRetroarchCovers: () => ipcRenderer.send('cancel-retroarch-covers'),
    listEmulatorGames: (payload) => ipcRenderer.invoke('list-emulator-games', payload),
    ensureEmulatorCovers: (payload) => ipcRenderer.invoke('ensure-emulator-covers', payload),
    // Custom ROM-folder sources: { ok, items } / { ok, sources } / { ok, sources, reason? }
    listCustomGames: () => ipcRenderer.invoke('list-custom-games'),
    getCustomGameSources: () => ipcRenderer.invoke('get-custom-game-sources'),
    setCustomGameSource: (payload) => ipcRenderer.invoke('set-custom-game-source', payload),
    getGameDetails: (entry) => ipcRenderer.invoke('get-game-details', entry),
    browseDir: (dirPath) => ipcRenderer.invoke('browse-dir', dirPath),
    getMelondsRomDirs: () => ipcRenderer.invoke('get-melonds-rom-dirs'),
    // sandbox visibility of the flatpak emulators' ROM folders (`{ refresh? }` → `{ ok, items }`)
    getRomAccess: (opts) => ipcRenderer.invoke('get-rom-access', opts),
    cancelLaunch: () => ipcRenderer.invoke('cancel-launch'),
    getActiveSession: () => ipcRenderer.invoke('get-active-session'),
    resumeActiveSession: (opts) => ipcRenderer.invoke('resume-active-session', opts),
    listRomGrants: () => ipcRenderer.invoke('list-rom-grants'),
    grantRomAccess: (payload) => ipcRenderer.invoke('grant-rom-access', payload),
    revokeRomAccess: (payload) => ipcRenderer.invoke('revoke-rom-access', payload),
    // Emulator setup: the game folder, the BIOS folder, the checklist (lib/ipc/emu-setup-ipc.js)
    getEmuSetup: () => ipcRenderer.invoke('get-emu-setup'),
    setRomRoot: (dir) => ipcRenderer.invoke('set-rom-root', dir),
    refreshEmuSetup: () => ipcRenderer.invoke('refresh-emu-setup'),
    setBiosDir: (dir) => ipcRenderer.invoke('set-bios-dir', dir),
    importBios: () => ipcRenderer.invoke('import-bios'),
    scanRetroarch: () => ipcRenderer.invoke('scan-retroarch'),
    setMelondsRomDirs: (dirs) => ipcRenderer.send('set-melonds-rom-dirs', dirs),
    btConnect: (kind, mac) => ipcRenderer.send('bt-connect', { kind, mac }),
    btDisconnect: (kind, mac) => ipcRenderer.send('bt-disconnect', { kind, mac }),
    btForget: (kind, mac) => ipcRenderer.send('bt-forget', { kind, mac }),
    btScan: (kind) => ipcRenderer.send('bt-scan', { kind }),
    btPair: (kind, mac) => ipcRenderer.send('bt-pair', { kind, mac }),
    btPairRespond: (mac, accept, value) => ipcRenderer.send('bt-pair-respond', { mac, accept, value }),
    changeVolume: (delta) => ipcRenderer.send('change-volume', delta),
    // Renderer-side error into main's log file (the renderer scope may be dead, hence
    // fire-and-forget send). See renderer/errors.js
    logClientError: (payload) => ipcRenderer.send('log-client-error', payload),
    onLaunchersChanged: (cb) => { ipcRenderer.on('launchers-changed', (_, data) => cb(data)); },
    onCustomSectionsChanged: (cb) => { ipcRenderer.on('custom-sections-changed', (_, data) => cb(data)); },
    onGameCollectionsChanged: (cb) => { ipcRenderer.on('game-collections-changed', (_, data) => cb(data)); },
    onGameFacetsChanged: (cb) => { ipcRenderer.on('game-facets-changed', () => cb()); },
    onRunningChanged: (cb) => { ipcRenderer.on('running-changed', (_, data) => cb(data)); },
    onGamesWarmupState: (cb) => { ipcRenderer.on('games-warmup-state', (_, data) => cb(data)); },
    onRetroarchCoversState: (cb) => { ipcRenderer.on('retroarch-covers-state', (_, data) => cb(data)); },
    // payload: `{ appId, sessionMs, totalMs }` of the finished game session, or undefined
    onAppClosed: (cb) => { ipcRenderer.on('app-closed', (_, summary) => cb(summary)); },
    onAppError: (cb) => { ipcRenderer.on('app-error', (_, data) => cb(data)); },
    // A game launch held because its launcher already runs and needs a fresh start (Heroic + frame generation / MangoHud env).
    onLauncherRestartNeeded: (cb) => { ipcRenderer.on('launcher-restart-needed', (_, data) => cb(data)); },
    onAudioSinkChanged: (cb) => { ipcRenderer.on('audio-sink-changed', (_, data) => cb(data)); },
    onMonitorConfigChanged: (cb) => { ipcRenderer.on('monitor-config-changed', (_, data) => cb(data)); },
    onMonitorConfigReverted: (cb) => { ipcRenderer.on('monitor-config-reverted', (_, data) => cb(data)); },
    onBtDeviceChanged: (cb) => { ipcRenderer.on('bt-device-changed', (_, data) => cb(data)); },
    onBtScanResult: (cb) => { ipcRenderer.on('bt-scan-result', (_, data) => cb(data)); },
    onBtPairRequest: (cb) => { ipcRenderer.on('bt-pair-request', (_, data) => cb(data)); },
    onVolumeChanged: (cb) => { ipcRenderer.on('volume-changed', (_, data) => cb(data)); },
    onUpdateFailed: (cb) => { ipcRenderer.on('update-failed', (_, data) => cb(data)); },
    onConfigRestoreFailed: (cb) => { ipcRenderer.on('config-restore-failed', (_, data) => cb(data)); },
    onSaveBackupDone: (cb) => { ipcRenderer.on('save-backup-done', (_, data) => cb(data)); },
    onLauncherRevealed: (cb) => { ipcRenderer.on('launcher-revealed', () => cb()); },
    // The startup window (created hidden while the outputs switch) was shown — the boot splash starts over (renderer/boot/boot-splash.js).
    onStartupWindowShown: (cb) => { ipcRenderer.on('startup-window-shown', () => cb()); },
    onLauncherReturning: (cb) => { ipcRenderer.on('launcher-returning', () => cb()); },
    onActiveSession: (cb) => { ipcRenderer.on('active-session', (_, data) => cb(data)); },
    onSettingsImportFailed: (cb) => { ipcRenderer.on('settings-import-failed', (_, data) => cb(data)); },
    onSaveRestoreDone: (cb) => { ipcRenderer.on('save-restore-done', (_, data) => cb(data)); },
    onApplyUpdateProgress: (cb) => { ipcRenderer.on('apply-update-progress', (_, data) => cb(data)); },
    onAppUpdatesChanged: (cb) => { ipcRenderer.on('app-updates-changed', (_, data) => cb(data)); },
    onSystemActionFailed: (cb) => { ipcRenderer.on('system-action-failed', (_, data) => cb(data)); },
    onFlatpakInstallProgress: (cb) => { ipcRenderer.on('flatpak-install-progress', (_, data) => cb(data)); },
    onFlatpakInstallDone: (cb) => { ipcRenderer.on('flatpak-install-done', (_, data) => cb(data)); },
    // The downloads in progress per launcher (lib/ipc/downloads-ipc.js) → the top bar's chips (renderer/home/download-status.js).
    getDownloadActivity: () => ipcRenderer.invoke('get-download-activity'),
    onDownloadActivity: (cb) => { ipcRenderer.on('download-activity-changed', (_, data) => cb(data)); },
    onOutputBehaviorChanged: (cb) => { ipcRenderer.on('output-behavior-changed', (_, data) => cb(data)); },
    onTvModeChanged: (cb) => { ipcRenderer.on('tv-mode-changed', (_, data) => cb(data)); },
    onMelondsRomDirsChanged: (cb) => { ipcRenderer.on('melonds-rom-dirs-changed', (_, data) => cb(data)); },
    onEmuSetupChanged: (cb) => { ipcRenderer.on('emu-setup-changed', (_, data) => cb(data)); },
    onSleepTimerChanged: (cb) => { ipcRenderer.on('sleep-timer-changed', (_, data) => cb(data)); },
    onSleepTimerWarning: (cb) => { ipcRenderer.on('sleep-timer-warning', (_, data) => cb(data)); },
};

contextBridge.exposeInMainWorld('launcher', api);

// Type export only (the sandboxed preload's CommonJS wrapper provides `module`; guarded so a
// future Electron change cannot make it throw — `window.launcher` does not depend on it).
if (typeof module !== 'undefined' && module.exports) module.exports = { api };
