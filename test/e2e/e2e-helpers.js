'use strict';

// The e2e scenarios' shared steps (test/e2e/harness.js, test/e2e/perf-guards.js): a body run in the page, waiting for a condition or for
// an element's animations, the empty pad frame.

const { RENDERER_SCOPE } = require('./renderer-scope.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The body is an async function TEST string; it runs in the page's global scope (the `let`s are reachable).
function ev(win, body) {
    return win.webContents.executeJavaScript(`(async () => { ${RENDERER_SCOPE}\n${body} })()`);
}

async function waitFor(win, cond, timeoutMs = 8000) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
        if (await ev(win, `return !!(${cond});`)) return true;
        await sleep(50);
    }
    throw new Error(`timeout: ${cond}`);
}

// A CSS transition / animation runs with the offscreen frames, not the wall clock (few frames with software rendering, e.g. a CI runner
// without a GPU): wait for the element's own animations to finish — never a fixed sleep(). The two frames first let a transition just
// started by a class change show up in getAnimations(). Only for elements without an infinite animation (its `finished` never settles).
async function animationsDone(win, selector) {
    await ev(win, `
        await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
        await Promise.all(document.querySelector(${JSON.stringify(selector)}).getAnimations().map((a) => a.finished.catch(() => {})));
        return 0;`);
}

// A pad frame with nothing pressed — the `gp` of a `close(gp)` that syncs the parent's edge state.
const FAKE_PAD = '{ buttons: [], axes: [] }';

module.exports = { sleep, ev, waitFor, animationsDone, FAKE_PAD };
