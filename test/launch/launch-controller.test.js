'use strict';

// lib/launch/launch-controller.js — the launch/window-hide state machine. The full flow is
// GUI-bound, but `spawn`, the window and the timers are injectable: here we walk the main
// branches with fake EventEmitters + short `timings` (spawn OK, close,
// error, watchdog, blur-hide, switchToRunning).

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createLaunchController, childEnv } = require('../../lib/launch/launch-controller.js');

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

// Short timers to keep the test fast (the real values are 1.5–8 s).
const TIMINGS = {
    hideFallbackMs: 60, hideMinMs: 10,
    bringToFrontMs: 10, bringToFrontAfterAppMs: 10, externalWatchMs: 10, externalWatchMaxMs: 10000, quickExitMs: 5000, forceCloseGraceMs: 20,
};

function fakeWindow() {
    const win = new EventEmitter();
    win.calls = [];
    win._focused = true;
    win._visible = true;
    win.show = () => { win._visible = true; win.calls.push('show'); };
    win.showInactive = () => { win._visible = true; win.calls.push('showInactive'); };
    win.hide = () => { win._visible = false; win.calls.push('hide'); };
    win.focus = () => win.calls.push('focus');
    win.setFullScreen = (v) => win.calls.push(`setFullScreen:${v}`);
    win.isDestroyed = () => false;
    win.isFocused = () => win._focused;
    win.isVisible = () => win._visible;
    return win;
}

function makeController(over = {}) {
    const events = []; // sendToRenderer calls
    const win = over.window || fakeWindow();
    let child = null;
    const deps = {
        getWindow: () => win,
        log: () => {},
        sendToRenderer: (ch, payload) => events.push({ ch, payload }),
        recordUsage: (id, name, romPath) => events.push({ ch: '__recordUsage', payload: id, name, romPath }),
        recordUsageDuration: (id, ms) => events.push({ ch: '__recordUsageDuration', payload: { id, ms } }),
        recordRecentGame: over.recordRecentGame || (() => false),
        invalidateRecent: (appId) => events.push({ ch: '__invalidateRecent', payload: appId }),
        launchersPayload: () => ['launchers'],
        onLauncherShown: () => events.push({ ch: '__shown' }),
        onLauncherHidden: () => events.push({ ch: '__hidden' }),
        onLaunchSequenceStart: () => events.push({ ch: '__seqStart' }),
        onLaunchSequenceEnd: () => events.push({ ch: '__seqEnd' }),
        ensureFront: () => events.push({ ch: '__ensureFront' }),
        takeFocus: (why) => events.push({ ch: '__takeFocus', payload: why }),
        activateWindow: over.activateWindow || (async () => true),
        raiseSteamBigPicture: over.raiseSteamBigPicture || (async () => {}),
        killFlatpakApp: over.killFlatpakApp || (async () => false),
        spawn: () => { child = new EventEmitter(); return child; },
        timings: TIMINGS,
        ...over.deps,
    };
    const ctl = createLaunchController(deps);
    return { ctl, win, events, getChild: () => child };
}

const chans = (events) => events.map((e) => e.ch);

test('childEnv — supplies the session variables (type, desktop, DISPLAY)', () => {
    const env = childEnv();
    assert.ok(['wayland', 'x11'].includes(env.XDG_SESSION_TYPE));
    assert.ok(env.XDG_CURRENT_DESKTOP);
    assert.ok(env.DISPLAY);
});

test('spawnGame — a blur listener, nothing pushed yet', () => {
    const { ctl, win, events } = makeController();
    ctl.spawnGame({ appId: 'steam', cmd: 'steam', args: ['-x'] });
    assert.deepEqual(chans(events).filter((c) => !c.startsWith('__')), []);
    assert.equal(win.listenerCount('blur'), 1);
});

test('spawnGame — child "spawn" → recordUsage, no app-error', async () => {
    const { ctl, events, getChild } = makeController();
    ctl.spawnGame({ appId: 'heroic', cmd: 'flatpak', args: ['run', 'x'] });
    getChild().emit('spawn');
    await delay(TIMINGS.hideFallbackMs + 15);
    assert.ok(chans(events).includes('__recordUsage'));
    assert.ok(!chans(events).includes('app-error'), 'no error after spawn');
});

test('spawnGame — the shown name + the ROM of a shared usage entry (RetroArch) reach recordUsage', () => {
    const { ctl, events, getChild } = makeController();
    ctl.spawnGame({ appId: 'retroarch-game', cmd: 'flatpak', args: ['run'], extra: { name: 'Home Alone', romPath: '/roms/Home Alone.nes' } });
    getChild().emit('spawn');
    const rec = events.find((e) => e.ch === '__recordUsage');
    assert.deepEqual([rec.payload, rec.name, rec.romPath], ['retroarch-game', 'Home Alone', '/roms/Home Alone.nes']);
});

test('spawnGame — meta + recordRecentGame:true → an extra running-changed at spawn time', () => {
    const { ctl, events, getChild } = makeController({ recordRecentGame: () => true });
    ctl.spawnGame({ appId: 'heroic-game-x', cmd: 'flatpak', args: ['run'], meta: { launcherId: 'heroic', key: 'k' } });
    getChild().emit('spawn');
    assert.ok(chans(events).includes('running-changed'));
});

test('spawnGame — onLaunchSequenceStart immediately, onLaunchSequenceEnd in bringToFront (foreground guard)', async () => {
    const { ctl, events, getChild } = makeController();
    ctl.spawnGame({ appId: 'x', cmd: 'x', args: [] });
    assert.deepEqual(chans(events).filter((c) => c.startsWith('__seq')), ['__seqStart']);
    getChild().emit('spawn');
    getChild().emit('close', 0, null);
    await delay(TIMINGS.bringToFrontMs + 15);
    assert.deepEqual(chans(events).filter((c) => c.startsWith('__seq')), ['__seqStart', '__seqEnd']);
});

test('playtime — spawn → close: recordUsageDuration in bringToFront, positive ms', async () => {
    const { ctl, events, getChild } = makeController();
    ctl.spawnGame({ appId: 'steam-game-620', cmd: 'steam', args: ['-x'] });
    getChild().emit('spawn');
    await delay(20);
    getChild().emit('close', 0, null);
    await delay(TIMINGS.bringToFrontMs + 15);
    const rec = events.find((e) => e.ch === '__recordUsageDuration');
    assert.ok(rec, 'bringToFront called recordUsageDuration');
    assert.equal(rec.payload.id, 'steam-game-620');
    assert.ok(rec.payload.ms >= 15, `the measured ms is plausible (${rec.payload.ms})`);
});

// The playtime comes from the injected MONOTONIC clock, not the wall clock (Date.now) — a
// wall-clock jump during sleep / a clock change does not end up in the playtime.
test('playtime — uses the monotonic clock (deps.now), a wall-clock jump does not count', async () => {
    let t = 1000;
    const { ctl, events, getChild } = makeController({ deps: { now: () => t } });
    const realNow = Date.now;
    ctl.spawnGame({ appId: 'steam-game-620', cmd: 'steam', args: ['-x'] });
    getChild().emit('spawn');
    t += 42000; // 42 s of play on the monotonic clock
    Date.now = () => realNow() + 3600e3; // meanwhile the wall clock jumps an hour
    try {
        getChild().emit('close', 0, null);
        await delay(TIMINGS.bringToFrontMs + 15);
    } finally {
        Date.now = realNow;
    }
    const rec = events.find((e) => e.ch === '__recordUsageDuration');
    assert.equal(rec.payload.ms, 42000);
});

test('playtime — a child that never started ("error", no "spawn"): does NOT call recordUsageDuration', async () => {
    const { ctl, events, getChild } = makeController();
    ctl.spawnGame({ appId: 'x', cmd: 'x', args: [] });
    getChild().emit('error', new Error('ENOENT'));
    await delay(TIMINGS.bringToFrontMs + 30);
    assert.ok(!chans(events).includes('__recordUsageDuration'), 'no measurement for a game that did not start');
});

test('spawnGame — child "close" → bringToFront (show + fullscreen + app-closed + shown)', async () => {
    const { ctl, win, events, getChild } = makeController();
    ctl.spawnGame({ appId: 'x', cmd: 'x', args: [] });
    getChild().emit('spawn');
    getChild().emit('close', 0, null);
    await delay(TIMINGS.bringToFrontMs + 15);
    assert.ok(win.calls.includes('show'));
    assert.ok(win.calls.includes('setFullScreen:true'));
    assert.ok(chans(events).includes('app-closed'));
    assert.ok(chans(events).includes('__shown'));
    assert.equal(win.listenerCount('blur'), 0, 'the blur listener is removed');
});

test('app-closed payload — the summary of the closed session { appId, sessionMs, totalMs } (ux-ideas A3)', async () => {
    const { ctl, events, getChild } = makeController({ deps: { recordUsageDuration: (id, ms) => 5000 + ms } });
    ctl.spawnGame({ appId: 'steam-game-1', cmd: 'x', args: [] });
    getChild().emit('spawn');
    await delay(20);
    getChild().emit('close', 0, null);
    await delay(TIMINGS.bringToFrontMs + 15);
    const closed = events.find((e) => e.ch === 'app-closed');
    assert.equal(closed.payload.appId, 'steam-game-1');
    assert.ok(closed.payload.sessionMs >= 15, String(closed.payload.sessionMs));
    assert.equal(closed.payload.totalMs, 5000 + closed.payload.sessionMs);
});

test('bringToFront — invalidateRecent is called with the appId of the session that actually closed (not without an argument)', async () => {
    const { ctl, events, getChild } = makeController();
    ctl.spawnGame({ appId: 'pcsx2-game-42', cmd: 'flatpak', args: ['run'] });
    getChild().emit('spawn');
    getChild().emit('close', 0, null);
    await delay(TIMINGS.bringToFrontMs + 15);
    const inv = events.find((e) => e.ch === '__invalidateRecent');
    assert.ok(inv, 'invalidateRecent was called');
    assert.equal(inv.payload, 'pcsx2-game-42', 'the appId of the closed session reaches the caller, so only the affected source is invalidated');
});

test('bringToFront — a child that never started ("error", no "spawn"): invalidateRecent gets null, not the appId of spawnGame', async () => {
    const { ctl, events, getChild } = makeController();
    ctl.spawnGame({ appId: 'pcsx2', cmd: 'flatpak', args: ['run'] });
    getChild().emit('error', new Error('ENOENT'));
    await delay(TIMINGS.bringToFrontMs + 30);
    const inv = events.find((e) => e.ch === '__invalidateRecent');
    assert.ok(inv, 'invalidateRecent was called');
    assert.equal(inv.payload, null, 'a session that did not start -> nothing to invalidate');
});

test('child "close" — the stepped-behind window is already there: no showInactive, the return is short', async () => {
    const { ctl, win, events, getChild } = makeController({ deps: { timings: { ...TIMINGS, bringToFrontMs: 400, bringToFrontAfterAppMs: 10 } } });
    ctl.spawnGame({ appId: 'x', cmd: 'x', args: [] });
    getChild().emit('spawn');
    await delay(TIMINGS.hideMinMs + 5);
    win.emit('blur'); // the app took the focus → the launcher steps behind it, still mapped
    assert.ok(!win.calls.includes('hide'), 'not unmapped: the desktop must not show when the app window goes');
    // The loading screen already turns "returning": that frame is what shows the moment the game's window goes.
    assert.ok(chans(events).includes('launcher-returning'));
    win._focused = false;
    win.calls.length = 0;
    events.length = 0;

    getChild().emit('close', 0, null);
    assert.ok(!win.calls.includes('showInactive'), 'a visible window is not re-shown');
    assert.deepEqual(chans(events), ['launcher-returning']);
    await delay(60); // bringToFrontAfterAppMs, far below bringToFrontMs
    assert.ok(win.calls.includes('focus'));
    assert.ok(chans(events).includes('app-closed'));
});

test('child "close" before the app took the screen (a wrapper exit) — the long return delay', async () => {
    const { ctl, win, events, getChild } = makeController({ deps: { timings: { ...TIMINGS, bringToFrontMs: 120, bringToFrontAfterAppMs: 10 } } });
    ctl.spawnGame({ appId: 'x', cmd: 'x', args: [] });
    getChild().emit('spawn');
    getChild().emit('close', 0, null); // no blur: e.g. the `steam` wrapper's early exit 0
    await delay(50);
    assert.ok(!chans(events).includes('app-closed'), 'not after the short delay');
    await delay(120);
    assert.ok(chans(events).includes('app-closed'));
    assert.ok(win.calls.includes('focus'));
});

test('child "close" — covers the hidden window IMMEDIATELY (showInactive), focus takeover delayed', async () => {
    const { ctl, win, events, getChild } = makeController();
    ctl.spawnGame({ appId: 'x', cmd: 'x', args: [] });
    getChild().emit('spawn');
    await delay(TIMINGS.hideFallbackMs + 15); // no blur at all → the fallback timer hides the window
    assert.ok(win.calls.includes('hide'));
    win.calls.length = 0;
    events.length = 0;

    getChild().emit('close', 0, null);
    // IMMEDIATELY, BEFORE the bringToFrontMs delay: the desktop is covered, but without focus/app-closed.
    assert.ok(win.calls.includes('showInactive'), 'the hidden window comes back immediately');
    assert.ok(win.calls.includes('setFullScreen:true'));
    assert.ok(!win.calls.includes('focus'), 'it does not take over the focus yet');
    assert.ok(!chans(events).includes('app-closed'), 'app-closed has not been sent yet');
    // …but the renderer already knows the launch is over: no "STARTING" text / cancel on the loading screen any more.
    assert.deepEqual(chans(events), ['launcher-returning']);

    await delay(TIMINGS.bringToFrontMs + 15);
    assert.ok(win.calls.includes('focus'));
    assert.ok(chans(events).includes('app-closed'));
});

test('the cover guard: for an already visible window (immediate spawn error) there is no showInactive', async () => {
    const { ctl, win, getChild } = makeController();
    ctl.spawnGame({ appId: 'x', cmd: 'x', args: [] });
    getChild().emit('error', new Error('ENOENT')); // no blur → the window was never hidden
    assert.ok(!win.calls.includes('showInactive'), 'we do not mess with the focus on a visible window');
    await delay(TIMINGS.bringToFrontMs + 15);
    assert.ok(win.calls.includes('show')); // the delayed bringToFront brings it fully back
});

test('spawnGame — child "error" → app-error + bringToFront', async () => {
    const { ctl, win, events, getChild } = makeController();
    ctl.spawnGame({ appId: 'x', cmd: 'x', args: [] });
    getChild().emit('error', new Error('ENOENT'));
    await delay(TIMINGS.bringToFrontMs + 15);
    const err = events.find((e) => e.ch === 'app-error');
    assert.equal(err.payload.error, 'ENOENT');
    assert.ok(win.calls.includes('show'));
});

test('spawnGame — a spawn that THROWS (a NUL byte in an argument, E2BIG) → app-error + bringToFront, no hide, no throw out', async () => {
    const targetFailed = [];
    const { ctl, win, events } = makeController({ deps: {
        spawn: () => { throw Object.assign(new TypeError('The argument \'args[0]\' must be a string without null bytes'), { code: 'ERR_INVALID_ARG_VALUE' }); },
        onTargetFailed: (cmd) => targetFailed.push(cmd),
    } });
    assert.equal(ctl.spawnGame({ appId: 'x', cmd: 'x', args: ['a\0b'] }), null);
    await delay(TIMINGS.hideFallbackMs + 20);
    const err = events.find((e) => e.ch === 'app-error');
    assert.equal(err.payload.appId, 'x');
    assert.equal(err.payload.errorKey, 'err.spawnFailed');
    assert.ok(win.calls.includes('show'));
    assert.ok(!win.calls.includes('hide'), 'the fallback hide is cancelled — nothing started');
    assert.deepEqual(targetFailed, [], 'not a removed program: no install recheck');
});

test('blur after hideMinMs → stepping behind the app (not hidden) + onLauncherHidden + launcher-returning', async () => {
    const { ctl, win, events, getChild } = makeController();
    ctl.spawnGame({ appId: 'x', cmd: 'x', args: [] });
    getChild().emit('spawn');
    await delay(TIMINGS.hideMinMs + 5);
    win.emit('blur');
    assert.ok(!win.calls.includes('hide'));
    assert.ok(chans(events).includes('__hidden'));
    assert.ok(chans(events).includes('launcher-returning'));
    assert.equal(win.listenerCount('blur'), 0, 'the blur listener is removed');
    await delay(TIMINGS.hideFallbackMs + 15);
    assert.ok(!win.calls.includes('hide'), 'the fallback timer is cancelled too');
});

test('early blur (before hideMinMs) — does not step back immediately, only if the focus was lost', async () => {
    const win = fakeWindow();
    // The fallback timer far away: it would race the early-blur timer (≈ hideMinMs + 50 ms) and HIDE the window instead.
    const { ctl, events, getChild } = makeController({ window: win, deps: { timings: { ...TIMINGS, hideFallbackMs: 1000 } } });
    ctl.spawnGame({ appId: 'x', cmd: 'x', args: [] });
    getChild().emit('spawn');
    win._focused = true;
    win.emit('blur'); // immediately, before hideMinMs
    assert.ok(!chans(events).includes('__hidden'), 'early blur does not step back immediately');
    win._focused = false; // meanwhile the app really took over
    await delay(TIMINGS.hideMinMs + 80); // the earlyBlurTimer runs about hideMinMs+50 ms later
    assert.ok(!win.calls.includes('hide'), 'stepped behind, not hidden');
    assert.ok(chans(events).includes('__hidden'));
    assert.ok(chans(events).includes('launcher-returning'));
});

test('re-entry: the "close" of a stale (overwritten) child does NOT close the OTHER, currently running session', async () => {
    // Two consecutive spawnGame() calls (`runningChild` overwritten) — the 'close' of a slowly
    // closing earlier wrapper process must not bring the launcher back / end the playtime
    // measurement under the SECOND game that is still actually running.
    const children = [];
    const { ctl, win, events } = makeController({ deps: { spawn: () => { const c = new EventEmitter(); children.push(c); return c; } } });

    ctl.spawnGame({ appId: 'game-a', cmd: 'a', args: [] });
    children[0].emit('spawn');
    await delay(20);

    ctl.spawnGame({ appId: 'game-b', cmd: 'b', args: [] }); // overwrites runningChild
    children[1].emit('spawn');

    win.calls.length = 0;
    events.length = 0;

    // The old (game-a) wrapper closes only NOW — this is already a stale session.
    children[0].emit('close', 0, null);
    await delay(TIMINGS.bringToFrontMs + 15);

    assert.ok(!win.calls.includes('show'), 'the stale close does not bring the window back');
    assert.ok(!chans(events).includes('app-closed'), 'no app-closed for the stale session');
    assert.ok(!chans(events).includes('__recordUsageDuration'), 'it does not close the playtime of the running game-b');

    // game-b's close still ends the session properly.
    children[1].emit('close', 0, null);
    await delay(TIMINGS.bringToFrontMs + 15);
    assert.ok(win.calls.includes('show'));
    assert.ok(chans(events).includes('app-closed'));
    const rec = events.find((e) => e.ch === '__recordUsageDuration');
    assert.equal(rec.payload.id, 'game-b');
});

test('a new launch over a running session closes it: its playtime booked, its PID watch stopped (no return over the new game)', async () => {
    const { ctl, win, events, getChild } = makeController();
    await ctl.switchToRunning({ id: 'steam', cmd: 'steam' }, 2 ** 30); // a PID that does not exist: its watch would fire at once
    ctl.spawnGame({ appId: 'game-b', cmd: 'b', args: [] }); // synchronously: before the watch's first tick
    getChild().emit('spawn');
    await delay(TIMINGS.externalWatchMs * 3 + TIMINGS.bringToFrontMs);
    const booked = events.filter((e) => e.ch === '__recordUsageDuration').map((e) => e.payload.id);
    assert.deepEqual(booked, ['steam'], 'the old session booked, at the new launch');
    assert.ok(chans(events).includes('__invalidateRecent'));
    assert.ok(!win.calls.includes('show'), 'the stopped watch did not bring the launcher back over the new game');
    assert.ok(!chans(events).includes('app-closed'));
});

test('switchToRunning — Steam: raiseSteamBigPicture + recordUsage, no spawn', async () => {
    let raised = 0;
    const spawnCalls = [];
    const { ctl, events } = makeController({
        raiseSteamBigPicture: async () => { raised++; },
        deps: { spawn: (...a) => { spawnCalls.push(a); return new EventEmitter(); } },
    });
    await ctl.switchToRunning({ id: 'steam', cmd: 'steam' }, 1234);
    assert.equal(raised, 1);
    assert.ok(chans(events).includes('__recordUsage'));
    assert.equal(spawnCalls.length, 0);
});

test('switchToRunning — non-Steam, no activatable window → falls back to spawnGame', async () => {
    const spawnCalls = [];
    const { ctl } = makeController({
        activateWindow: async () => false,
        deps: { spawn: (...a) => { spawnCalls.push(a); return new EventEmitter(); } },
    });
    await ctl.switchToRunning({ id: 'heroic', cmd: 'flatpak', args: ['run', 'x'] }, null);
    assert.equal(spawnCalls.length, 1, 'fell back to spawnGame');
    assert.equal(spawnCalls[0][0], 'flatpak');
});

// --- No per-emulator window exception (the melonDS kill-watch was removed 2026-12-04) ---

test('spawnGame — a melonDS game hides the launcher like any other launch (PS + Select is its controller exit)', () => {
    const { ctl, win, events } = makeController();
    ctl.spawnGame({
        appId: 'melonds-game-x', cmd: 'flatpak', args: ['run', 'net.kuribo64.melonDS', '--fullscreen', '/r.nds'],
        meta: { launcherId: 'melonds', key: 'melonds-game-x', kind: 'melonds', params: { path: '/r.nds' } },
    });
    assert.equal(win.listenerCount('blur'), 1, 'scheduleLauncherHide() runs');
    assert.ok(!events.some((e) => e.ch === '__hidden'), 'the "● RUNNING" poller stops only when the window actually hides');
});

// --- Force close with the controller (PS + Select held) ---

function fakeForceClose() {
    const calls = [];
    return {
        calls,
        terminate: async (t) => { calls.push(['terminate', t]); return { method: 'sigterm', targets: [{ pid: 42, comm: 'app' }] }; },
        forceKill: async (t) => { calls.push(['forceKill', t]); return 1; },
    };
}

test('forceCloseSession — flatpak app: terminate with the app id, then forceKill after the grace period while it still runs', async () => {
    const fc = fakeForceClose();
    const { ctl, getChild } = makeController({ deps: { forceClose: fc } });
    ctl.spawnGame({ appId: 'pcsx2-game-x', cmd: 'flatpak', args: ['run', 'net.pcsx2.PCSX2', '--x'] });
    const child = getChild();
    child.pid = 4242;
    child.emit('spawn');
    assert.deepEqual(await ctl.forceCloseSession(), { ok: true });
    assert.deepEqual(fc.calls, [['terminate', { pid: 4242, flatpakId: 'net.pcsx2.PCSX2' }]]);
    assert.deepEqual(await ctl.forceCloseSession(), { ok: false, reason: 'pending' }); // a second hold within the grace period
    await delay(TIMINGS.forceCloseGraceMs + 15);
    assert.deepEqual(fc.calls[1], ['forceKill', { pid: 4242, flatpakId: 'net.pcsx2.PCSX2', targets: [{ pid: 42, comm: 'app' }], childAlive: true }]);
});

test('forceCloseSession — native app exits on SIGTERM: forceKill is told the child is gone, the exit is not a launch error', async () => {
    const fc = fakeForceClose();
    const { ctl, events, getChild } = makeController({ deps: { forceClose: fc } });
    ctl.spawnGame({ appId: 'game-x', cmd: 'game-bin', args: ['--x'] });
    const child = getChild();
    child.pid = 77;
    child.emit('spawn');
    await ctl.forceCloseSession();
    assert.deepEqual(fc.calls[0], ['terminate', { pid: 77, flatpakId: null }]);
    child.signalCode = 'SIGTERM';
    child.emit('close', null, 'SIGTERM');
    await delay(TIMINGS.forceCloseGraceMs + 15);
    assert.equal(fc.calls[1][1].childAlive, false);
    assert.equal(chans(events).includes('app-closed'), true);
    assert.equal(chans(events).includes('app-error'), false);
});

test('forceCloseSession — melonDS (flatpak) hard-stopped with 137 right after the start: not a quick-exit launch error', async () => {
    const fc = fakeForceClose();
    const { ctl, events, getChild } = makeController({ deps: { forceClose: fc, timings: { ...TIMINGS, quickExitMs: 60000 } } });
    ctl.spawnGame({
        appId: 'melonds-game-x', cmd: 'flatpak', args: ['run', 'net.kuribo64.melonDS', '--fullscreen', '/r.nds'],
        meta: { launcherId: 'melonds', key: 'melonds-game-x', kind: 'melonds', params: { path: '/r.nds' } },
    });
    const child = getChild();
    child.pid = 99;
    child.emit('spawn');
    assert.deepEqual(await ctl.forceCloseSession(), { ok: true });
    assert.deepEqual(fc.calls[0], ['terminate', { pid: 99, flatpakId: 'net.kuribo64.melonDS' }]);
    child.exitCode = 137;
    child.emit('close', 137, null);
    await delay(5);
    assert.equal(chans(events).includes('app-error'), false, '137 from a forced close is not an error');
});

test('forceCloseSession — Steam (native or flatpak) is skipped', async () => {
    for (const [cmd, args] of [['steam', ['steam://rungameid/1']], ['flatpak', ['run', 'com.valvesoftware.Steam', '-gamepadui']]]) {
        const fc = fakeForceClose();
        const { ctl, getChild } = makeController({ deps: { forceClose: fc } });
        ctl.spawnGame({ appId: 'steam', cmd, args });
        getChild().emit('spawn');
        assert.deepEqual(await ctl.forceCloseSession(), { ok: false, reason: 'steam' });
        assert.equal(fc.calls.length, 0);
    }
});

test('forceCloseSession — nothing launched / the child already closed → no-op', async () => {
    const fc = fakeForceClose();
    const { ctl, getChild } = makeController({ deps: { forceClose: fc } });
    assert.deepEqual(await ctl.forceCloseSession(), { ok: false, reason: 'none' });
    ctl.spawnGame({ appId: 'game-x', cmd: 'game-bin', args: [] });
    getChild().emit('spawn');
    getChild().emit('close', 0, null);
    assert.deepEqual(await ctl.forceCloseSession(), { ok: false, reason: 'none' });
    assert.equal(fc.calls.length, 0);
});

// --- Cancelling a launch on the loader ---

test('cancelLaunch — live native child: SIGTERM, the launcher comes back immediately, the later close does not bring it back again', async () => {
    const signals = [];
    const { ctl, events, getChild } = makeController();
    ctl.spawnGame({ appId: 'game-x', cmd: 'game-bin', args: ['--x'] });
    const child = getChild();
    child.exitCode = null;
    child.signalCode = null;
    child.kill = (sig) => { signals.push(sig); return true; };
    child.emit('spawn');
    const res = await ctl.cancelLaunch();
    assert.deepEqual(res, { killed: true });
    assert.deepEqual(signals, ['SIGTERM']);
    assert.equal(chans(events).filter((c) => c === 'app-closed').length, 1);
    child.emit('close', null, 'SIGTERM'); // stale session: schedules no further bring-back, not an error
    await delay(TIMINGS.bringToFrontMs + 15);
    assert.equal(chans(events).filter((c) => c === 'app-closed').length, 1);
    assert.equal(chans(events).includes('app-error'), false);
});

test('cancelLaunch — on a flatpak launch `flatpak kill` with the app-id', async () => {
    const killCalls = [];
    const { ctl, getChild } = makeController({ killFlatpakApp: async (id) => { killCalls.push(id); return true; } });
    ctl.spawnGame({ appId: 'pcsx2-game-x', cmd: 'flatpak', args: ['run', 'net.pcsx2.PCSX2', '--x'] });
    const child = getChild();
    child.exitCode = null;
    child.signalCode = null;
    child.emit('spawn');
    assert.deepEqual(await ctl.cancelLaunch(), { killed: true });
    assert.deepEqual(killCalls, ['net.pcsx2.PCSX2']);
});

test('cancelLaunch — for an already detached process (no live child) only the launcher comes back, killed: false', async () => {
    const { ctl, events, getChild } = makeController();
    ctl.spawnGame({ appId: 'steam', cmd: 'steam', args: ['steam://x'] });
    const child = getChild();
    child.exitCode = 0; // the wrapper already exited
    child.signalCode = null;
    child.kill = () => { throw new Error('must not be called'); };
    const res = await ctl.cancelLaunch();
    assert.deepEqual(res, { killed: false });
    assert.equal(chans(events).filter((c) => c === 'app-closed').length, 1);
});

test('cancelLaunch({ beforeSpawn }) — the newest request never spawned: the previous game keeps running, its session stays', async () => {
    const killCalls = [];
    const { ctl, events, getChild } = makeController({ killFlatpakApp: async (id) => { killCalls.push(id); return true; } });
    ctl.spawnGame({ appId: 'pcsx2-game-a', cmd: 'flatpak', args: ['run', 'net.pcsx2.PCSX2', '--a'] });
    const child = getChild();
    child.exitCode = null;
    child.signalCode = null;
    child.emit('spawn');
    assert.deepEqual(await ctl.cancelLaunch({ beforeSpawn: true }), { killed: false, spawned: false });
    assert.deepEqual(killCalls, []);
    assert.equal(ctl.getActiveSession().appId, 'pcsx2-game-a');
    assert.deepEqual(events.filter((e) => e.ch === 'app-closed').map((e) => e.payload), [undefined], 'the loading screen released');
    assert.ok(!chans(events).includes('__recordUsageDuration'), 'game A\'s session not booked as ended');
});

test('switchToRunning over our running child: the old child is detached — its exit, PS + Select and a cancel leave the new app alone', async () => {
    const fc = fakeForceClose();
    const killCalls = [];
    const { ctl, win, events, getChild } = makeController({
        deps: { forceClose: fc }, killFlatpakApp: async (id) => { killCalls.push(id); return true; },
    });
    ctl.spawnGame({ appId: 'pcsx2-game-a', cmd: 'flatpak', args: ['run', 'net.pcsx2.PCSX2', '--a'] });
    const childA = getChild();
    childA.pid = 1000;
    childA.exitCode = null;
    childA.signalCode = null;
    childA.emit('spawn');
    await ctl.switchToRunning({ id: 'heroic', cmd: 'heroic', name: 'Heroic' }, null);
    assert.equal(ctl.getActiveSession().appId, 'heroic');
    assert.deepEqual(await ctl.forceCloseSession(), { ok: false, reason: 'none' });
    assert.deepEqual(fc.calls, []);
    win.calls.length = 0;
    childA.emit('close', 0, null);
    await delay(TIMINGS.bringToFrontMs + 15);
    assert.ok(!win.calls.includes('show'), 'A\'s exit does not bring the launcher back over Heroic');
    assert.equal(ctl.getActiveSession().appId, 'heroic');
    assert.deepEqual(await ctl.cancelLaunch(), { killed: false });
    assert.deepEqual(killCalls, []);
    assert.ok(chans(events).includes('app-closed'));
});

test('app-closed — today\'s playtime (todayMs) is in the payload too (the yardstick of the "Playtime reminder")', async () => {
    const { ctl, events, getChild } = makeController({ deps: { todayPlaytimeMs: () => 7200000 } });
    ctl.spawnGame({ appId: 'game-x', cmd: 'gamebin', args: [], meta: { name: 'X' } });
    getChild().emit('spawn');
    getChild().emit('close', 0, null);
    await delay(TIMINGS.bringToFrontMs + 15);
    const closed = events.find((e) => e.ch === 'app-closed');
    assert.equal(closed.payload.todayMs, 7200000);
});

// --- Running game: "BACK" on the home screen ---

test('activeSession — visible after spawn (name/cover), push goes out, bringToFront closes it', async () => {
    const { ctl, events, getChild } = makeController();
    assert.equal(ctl.getActiveSession(), null);
    ctl.spawnGame({ appId: 'steam-game-620', cmd: 'steam', args: ['steam://rungameid/620'], meta: { name: 'Portal 2', cover: '/c.jpg' } });
    assert.equal(ctl.getActiveSession(), null); // not there until the spawn event
    getChild().emit('spawn');
    assert.deepEqual(ctl.getActiveSession(), { appId: 'steam-game-620', name: 'Portal 2', cover: '/c.jpg' });
    assert.deepEqual(events.filter((e) => e.ch === 'active-session').at(-1).payload, { appId: 'steam-game-620', name: 'Portal 2', cover: '/c.jpg' });
    getChild().emit('close', 0, null);
    await delay(TIMINGS.bringToFrontMs + 15);
    assert.equal(ctl.getActiveSession(), null);
    assert.equal(events.filter((e) => e.ch === 'active-session').at(-1).payload, null);
});

test('resumeActiveSession — the game name, then tries the window of the flatpak app-id; the launcher steps behind it', async () => {
    const tried = [];
    const { ctl, win, getChild } = makeController({ activateWindow: async (q) => { tried.push(q); return q === 'net.pcsx2.PCSX2'; } });
    assert.deepEqual(await ctl.resumeActiveSession(), { ok: false, activated: false, hidden: false }); // no session
    ctl.spawnGame({ appId: 'pcsx2-game-x', cmd: 'flatpak', args: ['run', 'net.pcsx2.PCSX2'], meta: { name: 'Gran Turismo' } });
    getChild().emit('spawn');
    win.calls.length = 0;
    assert.deepEqual(await ctl.resumeActiveSession(), { ok: true, activated: true, hidden: false });
    assert.deepEqual(tried, ['Gran Turismo', 'net.pcsx2.PCSX2']);
    assert.ok(!win.calls.includes('hide'), 'the activated game is in front: the launcher stays mapped behind it');
});

test('resumeActiveSession — no window activation on this desktop (GNOME): the launcher hides anyway (activated: false, hidden)', async () => {
    const { ctl, win, events, getChild } = makeController({ activateWindow: async () => false, deps: { canActivateWindows: () => false } });
    ctl.spawnGame({ appId: 'game-x', cmd: '/usr/bin/gamebin', args: [], meta: { name: 'X' } });
    getChild().emit('spawn');
    win.calls.length = 0;
    assert.deepEqual(await ctl.resumeActiveSession(), { ok: true, activated: false, hidden: true });
    assert.ok(win.calls.includes('hide'));
    assert.ok(chans(events).includes('__hidden'));
});

test('resumeActiveSession — KDE, but the game has no window (closed to the tray / quitting): the launcher stays, no empty desktop', async () => {
    const { ctl, win, events, getChild } = makeController({ activateWindow: async () => false, deps: { canActivateWindows: () => true } });
    ctl.spawnGame({ appId: 'heroic', cmd: 'flatpak', args: ['run', 'com.heroicgameslauncher.hgl'], meta: { name: 'Heroic' } });
    getChild().emit('spawn');
    win.calls.length = 0;
    events.length = 0;
    assert.deepEqual(await ctl.resumeActiveSession(), { ok: true, activated: false, hidden: false });
    assert.ok(!win.calls.includes('hide'));
    assert.ok(!chans(events).includes('__hidden'), 'the "● RUNNING" poller keeps running: the launcher is in use');
    assert.deepEqual(ctl.getActiveSession(), { appId: 'heroic', name: 'Heroic', cover: null }, 'the session stays: the client still runs');
});

// --- Failed launch with a concrete reason ---

test('spawnGame — "error" ENOENT: app-error err.cmdNotFound with the command name', async () => {
    const { ctl, events, getChild } = makeController();
    ctl.spawnGame({ appId: 'x', cmd: '/usr/bin/missingilyen', args: [] });
    getChild().emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }));
    const err = events.find((e) => e.ch === 'app-error');
    assert.equal(err.payload.errorKey, 'err.cmdNotFound');
    assert.deepEqual(err.payload.params, { cmd: 'missingilyen' });
});

test('spawnGame — quick exit with an error code + the flatpak is not installed: err.flatpakNotInstalled', async () => {
    const asked = [];
    const { ctl, events, getChild } = makeController({
        deps: { isFlatpakInstalled: async (id) => { asked.push(id); return false; } },
    });
    ctl.spawnGame({ appId: 'pcsx2-game-x', cmd: 'flatpak', args: ['run', 'net.pcsx2.PCSX2', '/r.iso'] });
    getChild().emit('spawn');
    getChild().emit('close', 1, null);
    await delay(5);
    assert.deepEqual(asked, ['net.pcsx2.PCSX2']);
    const err = events.find((e) => e.ch === 'app-error');
    assert.equal(err.payload.errorKey, 'err.flatpakNotInstalled');
    assert.deepEqual(err.payload.params, { app: 'net.pcsx2.PCSX2' });
});

test('spawnGame — quick exit, installed flatpak: err.quickExit with the exit code', async () => {
    const { ctl, events, getChild } = makeController({ deps: { isFlatpakInstalled: async () => true } });
    ctl.spawnGame({ appId: 'dolphin-game-x', cmd: 'flatpak', args: ['run', 'org.DolphinEmu.dolphin-emu', '-e', '/r.iso'] });
    getChild().emit('spawn');
    getChild().emit('close', 2, null);
    await delay(5);
    const err = events.find((e) => e.ch === 'app-error');
    assert.equal(err.payload.errorKey, 'err.quickExit');
    assert.deepEqual(err.payload.params, { name: 'dolphin-emu', code: 2 });
});

test('spawnGame — a spawn error / quick failure hands its cmd + args to onTargetFailed (the launcher install recheck); a clean exit does not', async () => {
    const failed = [];
    const onTargetFailed = (cmd, args) => failed.push([cmd, args]);
    const a = makeController({ deps: { onTargetFailed } });
    a.ctl.spawnGame({ appId: 'x', cmd: 'pcsx2-qt', args: ['/r.iso'] });
    a.getChild().emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }));
    const b = makeController({ deps: { onTargetFailed, isFlatpakInstalled: async () => false } });
    b.ctl.spawnGame({ appId: 'y', cmd: 'flatpak', args: ['run', 'net.pcsx2.PCSX2', '/r.iso'] });
    b.getChild().emit('spawn');
    b.getChild().emit('close', 1, null);
    const c = makeController({ deps: { onTargetFailed } });
    c.ctl.spawnGame({ appId: 'steam', cmd: 'steam', args: ['-x'] });
    c.getChild().emit('spawn');
    c.getChild().emit('close', 0, null);
    await delay(5);
    assert.deepEqual(failed, [['pcsx2-qt', ['/r.iso']], ['flatpak', ['run', 'net.pcsx2.PCSX2', '/r.iso']]]);
});

test('spawnGame — exit 0 (e.g. steam wrapper) / signal: NOT an error', async () => {
    for (const [code, signal] of [[0, null], [null, 'SIGTERM']]) {
        const { ctl, events, getChild } = makeController();
        ctl.spawnGame({ appId: 'steam', cmd: 'steam', args: ['-x'] });
        getChild().emit('spawn');
        getChild().emit('close', code, signal);
        await delay(5);
        assert.equal(events.filter((e) => e.ch === 'app-error').length, 0, `code=${code} signal=${signal}`);
    }
});

test('spawnGame — slow (after quickExitMs) exit with an error code: NOT an error', async () => {
    const { ctl, events, getChild } = makeController({ deps: { timings: { ...TIMINGS, quickExitMs: 0 } } });
    ctl.spawnGame({ appId: 'x', cmd: 'flatpak', args: ['run', 'a.b.C'] });
    getChild().emit('spawn');
    getChild().emit('close', 1, null);
    await delay(5);
    assert.equal(events.filter((e) => e.ch === 'app-error').length, 0);
});

test('bringToFront — the window waited behind the app (mapped): the forced focus check is asked for after show + focus', async () => {
    const { ctl, win, events, getChild } = makeController();
    ctl.spawnGame({ appId: 'game-x', cmd: '/usr/bin/gamebin', args: [], meta: { name: 'X' } });
    getChild().emit('spawn');
    await delay(TIMINGS.hideMinMs + 5);
    win._focused = false;
    win.emit('blur'); // the game took the screen: stepped behind
    getChild().emit('close', 0, null);
    await delay(TIMINGS.bringToFrontAfterAppMs + 15);
    const order = chans(events).filter((c) => c === '__seqEnd' || c === '__ensureFront');
    assert.deepEqual(order, ['__seqEnd', '__ensureFront'], 'after the launch sequence ended — a new launch would cancel the check');
    assert.ok(win.calls.includes('focus'));
});

test('resumeActiveSession — a source without meta (RPCS3): the launch payload\'s name is tried before the app id', async () => {
    const tried = [];
    const { ctl, getChild } = makeController({ activateWindow: async (q) => { tried.push(q); return true; } });
    ctl.spawnGame({ appId: 'rpcs3-game-BLUS30443', cmd: 'flatpak', args: ['run', 'net.rpcs3.RPCS3', '/g/EBOOT.BIN'], extra: { name: "Demon's Souls" } });
    getChild().emit('spawn');
    assert.equal(ctl.getActiveSession().name, "Demon's Souls");
    await ctl.resumeActiveSession();
    assert.deepEqual(tried, ["Demon's Souls"], 'the game window, not the RPCS3 main window');
});

test('a hand-over launch (the steam wrapper + steam://) — the long return delay even after Big Picture took the screen', async () => {
    const { ctl, win, events, getChild } = makeController({ deps: { timings: { ...TIMINGS, bringToFrontMs: 120, bringToFrontAfterAppMs: 10 } } });
    ctl.spawnGame({ appId: 'steam-game-620', cmd: 'flatpak', args: ['run', 'com.valvesoftware.Steam', '-gamepadui', '-tenfoot', 'steam://rungameid/620'] });
    getChild().emit('spawn');
    await delay(TIMINGS.hideMinMs + 5);
    win._focused = false;
    win.emit('blur'); // Big Picture / Steam's "Launching…" dialog — not necessarily the game
    getChild().emit('close', 0, null); // the wrapper handed the game over to the running client
    await delay(50);
    assert.ok(!chans(events).includes('app-closed'), 'not after the short delay: the game may still be loading');
    await delay(120);
    assert.ok(chans(events).includes('app-closed'));
});

test('the fallback hide (no blur at all) does not count as the app taking the screen — a later exit gets the long delay', async () => {
    const { ctl, events, getChild } = makeController({ deps: { timings: { ...TIMINGS, hideFallbackMs: 15, bringToFrontMs: 120, bringToFrontAfterAppMs: 10 } } });
    ctl.spawnGame({ appId: 'x', cmd: 'x', args: [] });
    getChild().emit('spawn');
    await delay(40); // the fallback hid the window
    getChild().emit('close', 0, null);
    await delay(50);
    assert.ok(!chans(events).includes('app-closed'));
    await delay(120);
    assert.ok(chans(events).includes('app-closed'));
});

test('spawnGame — asks for the focus BEFORE the blur listener: an unfocused launcher would get no blur when the app arrives', () => {
    const { ctl, win, events } = makeController();
    const order = [];
    const realOn = win.on.bind(win);
    win.on = (ev, fn) => { order.push(`on:${ev}`); return realOn(ev, fn); };
    const realPush = events.push.bind(events);
    events.push = (e) => { if (e.ch === '__takeFocus') order.push('takeFocus'); return realPush(e); };
    ctl.spawnGame({ appId: 'x', cmd: 'x', args: [] });
    assert.deepEqual(order, ['takeFocus', 'on:blur']);
});

test('switchToRunning — no takeFocus: the running app\'s window is activated right away (a race with our own activation)', async () => {
    const { ctl, events } = makeController({ activateWindow: async () => true });
    await ctl.switchToRunning({ id: 'heroic', name: 'Heroic', cmd: 'heroic', args: [] }, 1234);
    assert.ok(!chans(events).includes('__takeFocus'));
});

test('resumeActiveSession({ strict }) — the renderer\'s own attempt never hides, even on GNOME', async () => {
    const { ctl, win, getChild } = makeController({ activateWindow: async () => false, deps: { canActivateWindows: () => false } });
    ctl.spawnGame({ appId: 'pcsx2-game-x', cmd: 'flatpak', args: ['run', 'net.pcsx2.PCSX2'], extra: { name: 'Gran Turismo 4' } });
    getChild().emit('spawn');
    win.calls.length = 0;
    assert.deepEqual(await ctl.resumeActiveSession({ strict: true }), { ok: true, activated: false, hidden: false });
    assert.ok(!win.calls.includes('hide'));
});

// The launch scope (lib/launch/launch-scope.js) only changes WHAT is spawned: the errors, the cancel and the force close keep the
// program's own cmd + args.
test('spawnGame — a scoped launch spawns the wrap, the error names the program itself', async () => {
    const spawned = [];
    const { ctl, events } = makeController({
        deps: {
            scopeLaunch: ({ cmd, args }) => ({ cmd: 'systemd-run', args: ['--scope', '--', `/usr/bin/${cmd}`, ...args], unit: 'u' }),
            spawn: (cmd, args) => { const child = new EventEmitter(); spawned.push({ cmd, args, child }); return child; },
        },
    });
    ctl.spawnGame({ appId: 'x', cmd: 'game', args: ['a$b'] });
    assert.deepEqual(spawned.map(({ cmd, args }) => [cmd, ...args]), [['systemd-run', '--scope', '--', '/usr/bin/game', 'a$b']]);
    spawned[0].child.emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }));
    await delay(TIMINGS.bringToFrontMs + 15);
    assert.deepEqual(events.find((e) => e.ch === 'app-error').payload.params, { cmd: 'game' });
});

// --- A session taken over from a crashed run (lib/launch/session-handoff.js) — a real process stands in for the game ---

const { spawn: realSpawn } = require('node:child_process');
const { procStartTime } = require('../../lib/proc/proc-stat.js');

function runningGame() {
    const proc = realSpawn('sleep', ['30'], { stdio: 'ignore' });
    const exited = new Promise((r) => proc.once('exit', r));
    const rec = {
        appId: 'pcsx2-game-x', pid: proc.pid, starttime: procStartTime(proc.pid), cmd: 'flatpak', args: ['run', 'net.pcsx2.PCSX2', '/g.iso'],
        meta: null, name: 'Gran Turismo 4', startedNs: '1', elapsedMs: 60_000,
    };
    return { rec, stop: async () => { proc.kill('SIGKILL'); await exited; } };
}

test('adoptRunning — the launch sequence on, the window hidden, no new launch booked; its end → app-closed with the whole playtime', async () => {
    const game = runningGame();
    const { ctl, win, events } = makeController();
    ctl.adoptRunning(game.rec);
    assert.deepEqual(chans(events), ['__seqStart', '__hidden', 'active-session']);
    assert.deepEqual(win.calls, ['hide']);
    assert.equal(events[2].payload.name, 'Gran Turismo 4');
    await game.stop();
    await delay(TIMINGS.externalWatchMs + TIMINGS.bringToFrontAfterAppMs + 30);
    const closed = events.find((e) => e.ch === 'app-closed');
    assert.ok(closed, chans(events).join(' '));
    assert.ok(closed.payload.sessionMs >= 60_000, String(closed.payload.sessionMs));
    assert.equal(closed.payload.name, 'Gran Turismo 4');
    assert.ok(chans(events).includes('__seqEnd'));
    assert.ok(!chans(events).includes('__recordUsage'), 'the launch was booked by the crashed run');
});

test('adoptRunning — PS + Select reaches the taken-over game by its PID; a new launch replaces it as the target', async () => {
    const game = runningGame();
    const fc = fakeForceClose();
    const { ctl, getChild } = makeController({ deps: { forceClose: fc } });
    ctl.adoptRunning(game.rec);
    assert.deepEqual(await ctl.forceCloseSession(), { ok: true });
    assert.deepEqual(fc.calls[0], ['terminate', { pid: game.rec.pid, flatpakId: 'net.pcsx2.PCSX2' }]);
    await game.stop();
    await delay(TIMINGS.forceCloseGraceMs + 15);
    assert.equal(fc.calls[1][1].childAlive, false, 'gone within the grace period — by its PID + start time');

    ctl.spawnGame({ appId: 'game-x', cmd: 'game-bin', args: [] });
    Object.assign(getChild(), { pid: 77 }).emit('spawn');
    await ctl.forceCloseSession();
    assert.deepEqual(fc.calls[2], ['terminate', { pid: 77, flatpakId: null }]);
});
