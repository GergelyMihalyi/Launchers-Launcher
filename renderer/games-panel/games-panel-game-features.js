// Which per-game launch features a game's source takes, and the game's per-game key — shared by the details view's rows
// (games-panel-details.js), the cover badges (games-panel-badges.js) and the sidebar strips. Pure. Background:
// docs/dev/games-panel.md#details-view

import { retroarchRomKey } from '../../shared/game-key.js';
import { EMULATOR_REGISTRY } from '../../shared/launcher-registry.js';

// Launch options only make sense for a path-based launch (emulators, RetroArch, custom ROM source) — the URL-based launch of
// Steam/Heroic/Lutris takes no extra arguments. The registry's `idLaunch` sources (RPCS3, RecompLauncher) are left out.
export function gameOptionsSupported(kind) {
    const reg = EMULATOR_REGISTRY.find((e) => e.id === kind);
    return kind === 'retroarch' || kind === 'custom' || (!!reg && !reg.idLaunch);
}

// Frame generation + the performance overlay (env-only features): the games with launch options + the Heroic games (their env goes
// through Heroic — lib/ipc/launch-ipc.js `launchHeroicGame`) + the games of a `freshEnv` registry source (RecompLauncher: a fresh process
// of the program passes its env on to the game — `freshLauncherReady`) + the Steam games (through their launch option's env wrapper —
// lib/ipc/steam-env-ipc.js).
export function gameEnvFeaturesSupported(kind) {
    const reg = EMULATOR_REGISTRY.find((e) => e.id === kind);
    return gameOptionsSupported(kind) || kind === 'heroic' || kind === 'steam' || (!!reg && !!reg.freshEnv);
}

// The main-side key (lib/ipc/launch-ipc.js `withLaunchOptions`): for RetroArch the ROM path (the playlist label is not known at selection
// time), otherwise the game's favorite key.
export function gameOptionsKey(entry) {
    if (!entry) return '';
    if (entry.kind === 'retroarch') return entry.params && entry.params.path ? retroarchRomKey(entry.params.path) : '';
    return entry.key || '';
}
