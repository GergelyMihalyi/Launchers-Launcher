'use strict';

// A permissive stand-in for the page's DOM + browser globals: the renderer's render functions build innerHTML and call a few DOM APIs
// (classList / dataset / addEventListener / querySelector), but there is no layout. Every method is a no-op or returns another stub;
// getter / setter properties never throw. Shared by the renderer smoke (a `vm` context, test/contracts/renderer-smoke.test.js) and the
// renderer unit tests' module env (Node's own global scope, renderer-env.js).

function stubEl() {
    const el = {
        style: { setProperty() {}, removeProperty() {}, getPropertyValue() { return ''; } }, dataset: {}, attributes: {}, hidden: false,
        classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
        _html: '', _text: '',
        appendChild(c) { return c; }, append() {}, prepend() {}, insertBefore(c) { return c; },
        removeChild(c) { return c; }, remove() {}, replaceWith() {}, replaceChildren() {},
        addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
        setAttribute(k, v) { this.attributes[k] = String(v); },
        getAttribute(k) { return k in this.attributes ? this.attributes[k] : null; },
        removeAttribute(k) { delete this.attributes[k]; },
        hasAttribute(k) { return k in this.attributes; },
        querySelector() { return stubEl(); },
        querySelectorAll() { return []; },
        getElementsByClassName() { return []; },
        closest() { return null; }, matches() { return false; }, contains() { return false; },
        cloneNode() { return stubEl(); },
        focus() {}, blur() {}, click() {}, scrollIntoView() {},
        getBoundingClientRect() { return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }; },
        animate() { return { finished: Promise.resolve(), cancel() {}, onfinish: null }; },
        offsetWidth: 100, offsetHeight: 100, offsetTop: 0, offsetLeft: 0, clientWidth: 100, clientHeight: 100,
    };
    Object.defineProperty(el, 'innerHTML', { get() { return el._html; }, set(v) { el._html = String(v); } });
    Object.defineProperty(el, 'textContent', { get() { return el._text; }, set(v) { el._text = String(v); } });
    Object.defineProperty(el, 'firstChild', { get() { return null; } });
    Object.defineProperty(el, 'parentNode', { get() { return null; } });
    return el;
}

// `getElementById` gives the SAME stub for an id every time, so a test can read back what a render wrote.
function stubDocument() {
    const byId = {};
    return {
        readyState: 'complete', hidden: false, visibilityState: 'visible',
        documentElement: stubEl(), body: stubEl(), head: stubEl(),
        getElementById(id) { return (byId[id] || (byId[id] = stubEl())); },
        querySelector() { return stubEl(); },
        querySelectorAll() { return []; },
        createElement() { return stubEl(); },
        createElementNS() { return stubEl(); },
        createDocumentFragment() { return stubEl(); },
        createTextNode() { return stubEl(); },
        addEventListener() {}, removeEventListener() {},
        hasFocus() { return true; },
        fonts: { ready: Promise.resolve(), load: () => Promise.resolve(), add() {} },
    };
}

// `window.launcher`: an `on*(cb)` registration is a no-op, every other call a harmless resolved Promise — except the methods `overrides`
// gives (a test's spy).
function stubLauncher(overrides = {}) {
    return new Proxy({}, {
        get: (_, name) => (typeof name === 'string' && name in overrides ? overrides[name] : (...args) => {
            if (typeof args[args.length - 1] === 'function') return undefined;
            return Promise.resolve(undefined);
        }),
    });
}

// The rest of the browser surface a renderer module may touch (timers and the language built-ins come from the host scope).
// Deliberately no `AudioContext`: feedback.js then stays silent — with one, every button press in a test armed its 4 s idle-suspend
// timer, which kept the test process alive 4 s after its last test. A test that listens to the sound sets its own spy (and mocks the
// timers): test/controller/controller-edge.test.js.
function browserGlobals() {
    return {
        addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; },
        requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
        navigator: { getGamepads: () => [], language: 'hu', userAgent: 'node', vibrate() {} },
        location: { reload() {}, href: 'file:///index.html' },
        getComputedStyle: () => ({ width: '480px', getPropertyValue: () => '' }),
    };
}

module.exports = { stubEl, stubDocument, stubLauncher, browserGlobals };
