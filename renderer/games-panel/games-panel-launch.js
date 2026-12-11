// Games panel — the SHARED entry of a game-level launch (`startGameLaunch`): the root and system views, the details view AND the sidebar's
// game strips (`launchRecentGame`) call it — the `kind → launch-game payload` mapping in one place. Background: docs/dev/games-panel.md#the-panel-ui

import { feedback } from '../feedback.js';
import { tr } from '../i18n/i18n.js';
import { armLaunchWatchdog } from '../launching.js';
import { showLoading } from '../overlays.js';
import { homeView, isLaunching, setIsLaunching } from '../state.js';
import { setLaunchLeftPanel, takeLauncherRestart } from './games-panel-restart.js';
import { EMULATOR_SOURCE_BY_ID } from './games-panel-sources.js';
import { closeGamesPanel, gamesPanel } from './games-panel.js';

// One `launch-game` { kind, name, … } IPC (main routes it by `kind`, lib/ipc/launch-ipc.js `launchGame`), through main's normal
// `spawnGame()` — hence the same `isLaunching` + `showLoading` + `armLaunchWatchdog` for every kind.
//   kind      — 'steam' | 'heroic' | 'retroarch' | 'lutris' | 'custom' | the id of a registry emulator (launcher-registry.js)
//   params    — the launch parameters (steam: {appid}; heroic: {appName, runner}; retroarch: {system, path}; lutris: {id}; custom:
//               {launcherId, path}; emulator: the registry's `launchParams`)
//   name/cover — the loading overlay's title + cover (also booked as the "recently played" cover)
//   fromPanel — the Games overlay must be closed first (a held launch reopens it, games-panel-restart.js; the details view opened from a
//               sidebar strip also passes it, with the panel closed)

/**
 * @param {{ kind: string, params?: Object, name?: string, cover?: string|null, fromPanel?: boolean }} opts
 */
export function startGameLaunch({ kind, params, name, cover, fromPanel }) {
    if (isLaunching) return;
    const gameParams = params || {};
    // The kind's own fields (built only when the launch goes ahead: `takeLauncherRestart` consumes a held restart).
    const fields = {
        steam: () => ({ appid: gameParams.appid, cover: cover || null }),
        heroic: () => ({
            appName: gameParams.appName, runner: gameParams.runner, cover: cover || null, closeRunning: takeLauncherRestart('heroic', gameParams.appName),
        }),
        retroarch: () => ({ system: gameParams.system, path: gameParams.path }),
        lutris: () => ({ id: gameParams.id }),
        custom: () => ({ launcherId: gameParams.launcherId, path: gameParams.path }),
    }[kind] || (EMULATOR_SOURCE_BY_ID[kind]
        // A registry emulator: `params` come from the registry's `launchParams` (`launch(row)` of games-panel-sources.js); `cover` is
        // needed for the "recently played" booked at launch time. A `freshEnv` source's launch held for a running program: the same
        // game again confirms its restart (games-panel-restart.js).
        ? () => ({
            ...gameParams, cover: cover || null,
            closeRunning: !!EMULATOR_SOURCE_BY_ID[kind].freshEnv && takeLauncherRestart(kind, String(gameParams[EMULATOR_SOURCE_BY_ID[kind].idField] || '')),
        })
        : null);
    if (!fields) return;
    const leftPanel = !!fromPanel && gamesPanel.isOpen();
    setLaunchLeftPanel(leftPanel);
    if (leftPanel) closeGamesPanel();
    feedback('launch');
    setIsLaunching(true);
    homeView.onLaunchStart();
    showLoading(name, tr('verb.launching'), kind, cover);
    window.launcher.launchGame({ ...fields(), kind, name });
    armLaunchWatchdog();
}
