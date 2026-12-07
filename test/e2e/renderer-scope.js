'use strict';

// The renderer's ES module exports as page globals for an e2e / user-guide `ev()` body (a classic script in the page): a module's names
// are not globals, so the first `ev()` of a page imports every renderer module (the same, already loaded instances) and defines each
// export on `window` as a LIVE getter — a reassigned exported `let` is read as it is now. Writing one throws: state another file (or a
// test) changes goes through its setter (`setGamesPanelFocusIndex(0)`), as in the app.

const { ENTRY_PAGES } = require('../helpers/entry-pages.js');

const FILES = [...ENTRY_PAGES[0].modules];

const RENDERER_SCOPE = `await (window.__rendererScope ||= (async () => {
    for (const f of ${JSON.stringify(FILES)}) {
        const ns = await import(new URL(f, document.baseURI).href);
        for (const k of Object.keys(ns)) {
            if (k in window) continue; // a browser global of the same name is left alone
            Object.defineProperty(window, k, {
                configurable: true,
                get: () => ns[k],
                set: () => { throw new TypeError(k + ' is a module binding: write it through its setter'); },
            });
        }
    }
})());`;

module.exports = { RENDERER_SCOPE };
