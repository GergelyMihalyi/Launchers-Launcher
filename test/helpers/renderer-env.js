'use strict';

// Loads a renderer ES module from Node (require(esm)) in a page-like global scope. A module brings its whole import graph along (the
// real implementations — a test no longer swaps a dependency through `globalThis`; it sets state through the owner's setter), and that
// graph's top level runs once per test process. So before the first require the scope gets what the page has before the renderer:
//   - an inert DOM + browser surface (dom-stub.js: document, window === globalThis, navigator, location, requestAnimationFrame, …),
//   - `window.launcher` as a Proxy that answers every call with a resolved `undefined` (a test's spy: `launcher = stubLauncher({ x() {} })`).
// A page's timers keep nothing alive, a Node process's do: the toast queue (1.8–3 s, chained), a settle poll, a wait budget kept a test
// process running seconds after its last test. So the page "closes" once the file's tests are done: its pending timers are cleared.

const path = require('node:path');
const { after } = require('node:test');
const { stubDocument, stubLauncher, browserGlobals } = require('./dom-stub.js');

const root = path.join(__dirname, '..', '..');

let installed = false;

/** The timers set since the env was installed (fired ones too — clearing those is a no-op). */
const pageTimers = new Set();

// At the top level of the module = on the file's root test (a hook registered inside a running test would run after that test only).
after(() => {
    for (const handle of pageTimers) clearTimeout(handle); // clears an interval too (Node)
    pageTimers.clear();
});

/** @param {any} g */
function trackPageTimers(g) {
    for (const name of ['setTimeout', 'setInterval']) {
        const set = g[name];
        g[name] = (/** @type {any[]} */ ...args) => {
            const handle = set(...args);
            pageTimers.add(handle);
            return handle;
        };
    }
}

function installRendererEnv() {
    if (installed) return;
    installed = true;
    const g = /** @type {any} */ (globalThis);
    for (const [k, v] of Object.entries(browserGlobals())) {
        Object.defineProperty(g, k, { value: v, writable: true, configurable: true, enumerable: true });
    }
    g.window = g;
    g.self = g;
    g.document = stubDocument();
    g.launcher = stubLauncher();
    trackPageTimers(g);
}

/** require() a renderer module by its path under renderer/ (`'games-panel/games-panel-render.js'`). @param {string} rel */
function requireRenderer(rel) {
    installRendererEnv();
    return require(path.join(root, 'renderer', rel));
}

module.exports = { requireRenderer, installRendererEnv, stubLauncher };
