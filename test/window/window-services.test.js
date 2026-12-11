'use strict';

// lib/window/window-services.js — main.js section 4 in one call: the window + the services around it.
// The hardened window itself: main-window.test.js + test/contracts/window-hardening.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { fakeLog } = require('../helpers/ipc.js');
const { createWindowServices } = require('../../lib/window/window-services.js');

class FakeWindow extends EventEmitter {
    constructor(opts) {
        super();
        this.opts = opts;
        this.calls = [];
        const c = new EventEmitter();
        c.setWindowOpenHandler = () => {};
        c.session = { setPermissionRequestHandler: () => {}, setPermissionCheckHandler: () => {} };
        this.webContents = c;
    }
    loadFile(file) { this.calls.push(`loadFile:${file}`); }
    isDestroyed() { return false; }
    isVisible() { return true; }
    // Focused: the foreground guard's `raise()` stops here — it must never reach the real window activation (a KWin script).
    isFocused() { return true; }
    isMinimized() { return true; }
    restore() { this.calls.push('restore'); }
    show() { this.calls.push('show'); }
    setFullScreen() { this.calls.push('fullscreen'); }
}

function setup({ safe = false, gameRunning = false, relaunches = [] } = {}) {
    const app = new EventEmitter();
    app.exit = () => {};
    app.getGPUFeatureStatus = () => ({ gpu_compositing: 'enabled' });
    let win = null;
    const sent = [];
    const marks = [];
    const firstLoads = [];
    const services = createWindowServices({
        app, BrowserWindow: FakeWindow, screen: {}, repoRoot: '/repo', log: fakeLog(), config: { get: () => undefined, set: () => {} },
        prefs: { getAlwaysOnTop: () => false }, displays: {}, ozonePlatform: 'wayland', safeMode: { safe }, gpu: {},
        startupTimeline: { mark: (name) => { marks.push(name); return true; }, list: () => [], onMark: () => {} },
        getWindow: () => win, sendToRenderer: (ch) => sent.push(ch), isScreenBusy: () => false, isGameRunning: () => gameRunning,
        onIdleChange: () => {}, onFirstLoad: () => firstLoads.push(1), forceQuitCleanup: () => {}, relaunch: (r) => relaunches.push(r),
    });
    return { app, services, sent, marks, firstLoads, setWin: (w) => { win = w; } };
}

test('createWindow — the hardened window on the entry page; the FIRST load only runs the startup step (onFirstLoad)', () => {
    const { app, services, marks, firstLoads, setWin } = setup();
    const win = services.createWindow();
    setWin(win);
    assert.ok(win instanceof FakeWindow);
    assert.equal(win.opts.webPreferences.preload, '/repo/preload.js');
    assert.deepEqual(win.calls, ['loadFile:/repo/index.html']);
    win.webContents.emit('did-finish-load');
    win.webContents.emit('did-finish-load'); // a renderer reload (fatal overlay ✕) must not restart the warmup
    assert.deepEqual(firstLoads, [1]);
    assert.ok(marks.includes('rendererLoaded'));
    assert.equal(app.listenerCount('child-process-gone'), 1);
});

test('createWindow — safe mode: no startup step on the first load', () => {
    const { services, firstLoads, setWin } = setup({ safe: true });
    const win = services.createWindow();
    setWin(win);
    win.webContents.emit('did-finish-load');
    assert.deepEqual(firstLoads, []);
});

test('bringToFront — only once the window is revealed (not while it waits hidden for the startup outputs)', async () => {
    const { services, sent, setWin } = setup({ safe: true });
    const win = services.createWindow();
    setWin(win);
    win.calls.length = 0;
    services.bringToFront();
    assert.deepEqual(win.calls, []);
    await services.windowReveal.revealAfterOutputs(null);
    win.calls.length = 0;
    sent.length = 0;
    services.bringToFront();
    assert.deepEqual(win.calls.slice(0, 2), ['restore', 'show']);
    assert.deepEqual(sent, ['launcher-revealed']);
});

test('bringToFront — still hidden over a running game (a session taken over at startup): the second instance reveals it now', async () => {
    const { services, sent, marks, setWin } = setup({ safe: true, gameRunning: true });
    const win = services.createWindow();
    setWin(win);
    win.calls.length = 0;
    services.bringToFront();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(services.windowReveal.isRevealed(), true);
    assert.ok(marks.includes('windowShown'));
    assert.ok(win.calls.includes('show'));
    assert.deepEqual(sent, ['startup-window-shown', 'launcher-revealed']);
});

test('repeated renderer crashes with no self-update marker: the rollback check first, then the safe-mode relaunch', async () => {
    const relaunches = [];
    const { services, setWin } = setup({ relaunches });
    const win = services.createWindow();
    setWin(win);
    win.webContents.reload = () => {};
    win.webContents.isDestroyed = () => false;
    for (let i = 0; i < 3; i++) win.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 });
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(relaunches, ['renderer crash: repeating — restarting in safe mode (GPU OFF)']);
});

test('createWindowServices — a missing dep throws at construction', () => {
    assert.throws(() => createWindowServices({ app: new EventEmitter() }), /missing deps: BrowserWindow/);
});
