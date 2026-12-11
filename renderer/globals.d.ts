// Global declarations of the renderer typecheck (jsconfig.renderer.json). The renderer files are ES modules that import each other's
// names (and the shared/*.js modules); the one global coming from OUTSIDE the renderer is `window.launcher`.

// `window.launcher` — the API exposed by preload.js via `contextBridge`. The type comes from the preload's `api` constant: a mistyped /
// nonexistent `window.launcher.x()` call fails at compile time.
type PreloadApi = typeof import('../preload.js').api;
// Mapped type: the type of an object literal defined in a JS file is "open" (TS JSLiteral — accessing an unknown property on it is NOT an
// error); the copied type is closed, so a mistyped `window.launcher.lisGames()` gives an error.
type LauncherApi = { [K in keyof PreloadApi]: PreloadApi[K] };

interface Window {
    launcher: LauncherApi;
}
