'use strict';

// Loads a renderer ES module from Node (require(esm)) in a page-like global scope. A module brings its whole import graph along (the
// real implementations — a test no longer swaps a dependency through `globalThis`; it sets state through the owner's setter), and that
// graph's top level runs once per test process. So before the first require the scope gets what the page has before the renderer:
//   - the `shared/*.js` classic scripts (index.html loads them first; each puts its names on globalThis: EMULATOR_REGISTRY, gameKey, …),
//   - an inert DOM + browser surface (dom-stub.js: document, window === globalThis, navigator, location, requestAnimationFrame, …),
//   - `window.launcher` as a Proxy that answers every call with a resolved `undefined` (a test's spy: `launcher = stubLauncher({ x() {} })`).

const path = require('node:path');
const { stubDocument, stubLauncher, browserGlobals } = require('./dom-stub.js');

const root = path.join(__dirname, '..', '..');

// index.html's shared/ scripts, in its order.
const SHARED_SCRIPTS = ['controller-id', 'launcher-registry', 'facet-vocabulary', 'game-key', 'tri-state'];

let installed = false;

function installRendererEnv() {
    if (installed) return;
    installed = true;
    const g = /** @type {any} */ (globalThis);
    for (const name of SHARED_SCRIPTS) require(path.join(root, 'shared', `${name}.js`)); // each puts its page names on globalThis itself
    for (const [k, v] of Object.entries(browserGlobals())) {
        Object.defineProperty(g, k, { value: v, writable: true, configurable: true, enumerable: true });
    }
    g.window = g;
    g.self = g;
    g.document = stubDocument();
    g.launcher = stubLauncher();
}

/** require() a renderer module by its path under renderer/ (`'games-panel/games-panel-render.js'`). @param {string} rel */
function requireRenderer(rel) {
    installRendererEnv();
    return require(path.join(root, 'renderer', rel));
}

module.exports = { requireRenderer, installRendererEnv, stubLauncher };
