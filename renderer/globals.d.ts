// Global declarations of the renderer typecheck (jsconfig.renderer.json). The renderer files are ES modules that import each other's
// names; only the globals coming from OUTSIDE the renderer are needed here.

// `window.launcher` — the API exposed by preload.js via `contextBridge`. The type comes from the preload's `api` constant: a mistyped /
// nonexistent `window.launcher.x()` call fails at compile time.
type PreloadApi = typeof import('../preload.js').api;
// Mapped type: the type of an object literal defined in a JS file is "open" (TS JSLiteral — accessing an unknown property on it is NOT an
// error); the copied type is closed, so a mistyped `window.launcher.lisGames()` gives an error.
type LauncherApi = { [K in keyof PreloadApi]: PreloadApi[K] };

interface Window {
    launcher: LauncherApi;
}

// controller-id.js — loads as a <script src> (BEFORE the renderer) and writes its functions onto `window` (IIFE + module.exports guard,
// shared with the main process). `var` (not `const`): controller-id.js writes them as properties of `window`/`globalThis`.
declare var classifyController: typeof import('../shared/controller-id.js').classifyController;
declare var controllerSymbols: typeof import('../shared/controller-id.js').controllerSymbols;
declare var CONTROLLER_SYMBOLS: typeof import('../shared/controller-id.js').CONTROLLER_SYMBOLS;

// launcher-registry.js — the same pattern (the shared registry of the Games panel's emulator sources).
declare var EMULATOR_REGISTRY: typeof import('../shared/launcher-registry.js').EMULATOR_REGISTRY;
declare var launchParamsFor: typeof import('../shared/launcher-registry.js').launchParamsFor;
declare var CUSTOM_GAMES_SOURCE_ID: typeof import('../shared/launcher-registry.js').CUSTOM_GAMES_SOURCE_ID;

// facet-vocabulary.js — the same pattern (the shared vocabulary of the Games panel's △ filter).
declare var GAME_PLATFORMS: typeof import('../shared/facet-vocabulary.js').GAME_PLATFORMS;
declare var GAME_GENRES: typeof import('../shared/facet-vocabulary.js').GAME_GENRES;
declare var FACET_PLAYER_STEPS: typeof import('../shared/facet-vocabulary.js').FACET_PLAYER_STEPS;

// game-key.js — the same pattern (the game key format shared with the main process).
declare var gameKey: typeof import('../shared/game-key.js').gameKey;
declare var parseGameKey: typeof import('../shared/game-key.js').parseGameKey;
declare var steamAppIdOf: typeof import('../shared/game-key.js').steamAppIdOf;
declare var retroarchEntryKey: typeof import('../shared/game-key.js').retroarchEntryKey;
declare var parseRetroarchEntryKey: typeof import('../shared/game-key.js').parseRetroarchEntryKey;
declare var retroarchRomKey: typeof import('../shared/game-key.js').retroarchRomKey;
declare var retroarchRomPathOf: typeof import('../shared/game-key.js').retroarchRomPathOf;
// shared/tri-state.js
declare var TRI_STATE_MODES: typeof import('../shared/tri-state.js').TRI_STATE_MODES;
declare var triStateMode: typeof import('../shared/tri-state.js').triStateMode;
declare var triStateValue: typeof import('../shared/tri-state.js').triStateValue;
declare var nextTriState: typeof import('../shared/tri-state.js').nextTriState;
