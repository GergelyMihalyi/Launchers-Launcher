'use strict';

// A game holding the screen in a renderer test: the stub DOM's focus / visibility + a recording body class list, the home view's
// session hook; all restored after the test. Shared by test/gamepad.test.js (the parked input) and test/launching.test.js (the watchdog).

const { requireRenderer } = require('./renderer-env.js');

const state = requireRenderer('state.js');

function withScreen(t, { focused, hidden = false }) {
    const doc = globalThis.document;
    const saved = { hasFocus: doc.hasFocus, hidden: doc.hidden, classList: doc.body.classList };
    const classes = new Set();
    doc.hasFocus = () => screen.focused;
    doc.hidden = hidden;
    doc.body.classList = { add: (c) => classes.add(c), remove: (c) => classes.delete(c), toggle() {}, contains: (c) => classes.has(c) };
    const screen = { focused, classes };
    const savedHome = state.homeView;
    state.setHomeView({ ...(savedHome || {}), onSessionChanged() {} });
    t.after(() => {
        state.setHomeView(savedHome);
        Object.assign(doc, { hasFocus: saved.hasFocus, hidden: saved.hidden });
        doc.body.classList = saved.classList;
        state.setIsLaunching(false);
        state.setActiveSessionInfo(null);
    });
    return screen;
}

module.exports = { withScreen };
