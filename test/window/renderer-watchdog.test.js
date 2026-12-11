'use strict';

// lib/window/renderer-watchdog.js — the hang watchdog on the renderer's heartbeat: arming / disarming, the probe's verdicts, the crash,
// `onIdleChange`.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { fakeLog } = require('../helpers/ipc.js');
const { createRendererWatchdog, watchdogShouldArm, probeVerdict, probeScript } = require('../../lib/window/renderer-watchdog.js');
const {
    RENDERER_HEARTBEAT_TIMEOUT_MS: TIMEOUT, RENDERER_PROBE_TIMEOUT_MS: PROBE, RENDERER_PROBE_FRAME_WAIT_MS: FRAME_WAIT,
} = require('../../lib/timings.js');

const flush = () => new Promise((r) => setImmediate(r));

function fakeTimers() {
    let now = 0;
    let queue = [];
    return {
        set(fn, ms) { const t = { at: now + ms, fn }; queue.push(t); return t; },
        clear(t) { queue = queue.filter((x) => x !== t); },
        async advance(ms) {
            const end = now + ms;
            for (;;) {
                queue.sort((a, b) => a.at - b.at);
                const t = queue[0];
                if (!t || t.at > end) break;
                queue.shift();
                now = t.at;
                t.fn();
                await flush();
            }
            now = end;
            await flush();
        },
    };
}

function fakeWindow() {
    const contents = new EventEmitter();
    contents.crashes = 0;
    contents.scripts = [];
    contents.answer = () => Promise.resolve('frames');
    contents.executeJavaScript = (src) => { contents.scripts.push(src); return contents.answer(); };
    contents.forcefullyCrashRenderer = () => { contents.crashes++; };
    return Object.assign(new EventEmitter(), {
        webContents: contents, visible: true, minimized: false, destroyed: false,
        isVisible() { return this.visible; }, isMinimized() { return this.minimized; }, isDestroyed() { return this.destroyed; },
    });
}

function setup() {
    const timers = fakeTimers();
    const log = fakeLog();
    const win = fakeWindow();
    const idle = [];
    const state = { busy: false };
    const wd = createRendererWatchdog({
        log, getWindow: () => win, isBusy: () => state.busy, onIdleChange: (v) => idle.push(v), timers,
    });
    wd.watch(win);
    const beat = (o = {}) => wd.beat({ idle: false, hidden: false, ...o });
    return { wd, timers, log, win, contents: win.webContents, idle, state, beat };
}

test('watchdogShouldArm — only a visible page in a shown window, outside a launch session', () => {
    assert.equal(watchdogShouldArm({ hidden: false, windowShown: true, busy: false }), true);
    assert.equal(watchdogShouldArm({ hidden: true, windowShown: true, busy: false }), false);
    assert.equal(watchdogShouldArm({ hidden: false, windowShown: false, busy: false }), false);
    assert.equal(watchdogShouldArm({ hidden: false, windowShown: true, busy: true }), false);
});

test('probeVerdict — no answer / frames without a beat = crash; no frames = re-arm; hidden / page gone = disarm', () => {
    assert.equal(probeVerdict({ timedOut: true }).action, 'crash');
    assert.equal(probeVerdict({ answer: 'frames' }).action, 'crash');
    assert.equal(probeVerdict({ answer: 'no-frames' }).action, 'rearm');
    assert.equal(probeVerdict({ answer: 'hidden' }).action, 'disarm');
    assert.equal(probeVerdict({ error: 'Render frame was disposed' }).action, 'disarm');
});

test('probeScript — asks for document.hidden, then one frame within the wait', () => {
    const src = probeScript(1234);
    assert.match(src, /document\.hidden \? 'hidden'/);
    assert.match(src, /requestAnimationFrame\(\(\) => resolve\('frames'\)\)/);
    assert.match(src, /setTimeout\(\(\) => resolve\('no-frames'\), 1234\)/);
});

test('armed only after the first beat; every beat re-arms the ONE timeout', async () => {
    const s = setup();
    await s.timers.advance(TIMEOUT * 3);
    assert.equal(s.wd.isArmed(), false, 'a renderer that never beat is the start check\'s case');
    assert.equal(s.contents.scripts.length, 0);
    s.beat();
    assert.equal(s.wd.isArmed(), true);
    await s.timers.advance(TIMEOUT - 1000);
    s.beat();
    await s.timers.advance(TIMEOUT - 1);
    assert.equal(s.contents.scripts.length, 0, 'no probe while the beats come');
    await s.timers.advance(1);
    assert.equal(s.contents.scripts.length, 1);
});

test('a hung main thread (the probe never answers) → log.error + forcefullyCrashRenderer after the probe limit', async () => {
    const s = setup();
    s.contents.answer = () => new Promise(() => {});
    s.beat();
    await s.timers.advance(TIMEOUT + PROBE - 1);
    assert.equal(s.contents.crashes, 0);
    await s.timers.advance(1);
    assert.equal(s.contents.crashes, 1);
    assert.match(s.log.lines.at(-1), /^ERROR \[renderer\] no heartbeat for 30 s and its main thread does not answer — crashing/);
    assert.equal(s.wd.isArmed(), false);
});

test('frames but no beat (the input loop died) → crash; the page reset disarms until the new page beats', async () => {
    const s = setup();
    s.beat();
    await s.timers.advance(TIMEOUT);
    assert.equal(s.contents.crashes, 1);
    assert.match(s.log.lines.at(-1), /its input loop stopped/);
    s.contents.emit('render-process-gone', {}, { reason: 'crashed' });
    s.contents.emit('did-start-loading');
    await s.timers.advance(TIMEOUT * 2);
    assert.equal(s.contents.crashes, 1, 'no second crash before the reloaded page beats');
    s.beat();
    assert.equal(s.wd.isArmed(), true);
});

test('no frames (the compositor stopped drawing) → not hung: one warning, re-armed, checked again; a beat ends the streak', async () => {
    const s = setup();
    s.contents.answer = () => Promise.resolve('no-frames');
    s.beat();
    await s.timers.advance(TIMEOUT);
    assert.equal(s.contents.crashes, 0);
    assert.equal(s.wd.isArmed(), true);
    await s.timers.advance(TIMEOUT);
    assert.equal(s.contents.scripts.length, 2);
    assert.equal(s.log.lines.filter((l) => l.startsWith('WARN')).length, 1, 'warned once per streak');
    assert.match(s.log.lines[0], /draws no frames \(paused, not hung\)/);
    s.beat();
    s.contents.answer = () => Promise.resolve('frames');
    await s.timers.advance(TIMEOUT);
    assert.equal(s.contents.crashes, 1);
});

test('a hidden page answering the probe, or a page gone meanwhile → disarmed, no crash', async () => {
    for (const answer of [() => Promise.resolve('hidden'), () => Promise.reject(new Error('Render frame was disposed'))]) {
        const s = setup();
        s.contents.answer = answer;
        s.beat();
        await s.timers.advance(TIMEOUT * 3);
        assert.equal(s.contents.crashes, 0);
        assert.equal(s.contents.scripts.length, 1);
        assert.equal(s.wd.isArmed(), false);
    }
});

test('disarmed by a hidden beat, a hidden / minimized window and a launch session — never a probe then', async () => {
    const s = setup();
    s.beat({ hidden: true });
    assert.equal(s.wd.isArmed(), false);
    s.win.visible = false;
    s.beat();
    assert.equal(s.wd.isArmed(), false);
    s.win.visible = true;
    s.win.minimized = true;
    s.beat();
    assert.equal(s.wd.isArmed(), false);
    s.win.minimized = false;
    s.state.busy = true;
    s.beat();
    assert.equal(s.wd.isArmed(), false);
    await s.timers.advance(TIMEOUT * 3);
    assert.equal(s.contents.scripts.length, 0);
    s.state.busy = false;
    s.beat();
    assert.equal(s.wd.isArmed(), true);
});

test('the window coming back re-arms a page that beat before, without a fresh beat — a page hung while away is caught', async () => {
    const s = setup();
    s.win.emit('focus');
    assert.equal(s.wd.isArmed(), false, 'no beat from this page yet');
    s.beat({ hidden: true }); // e.g. the hidden startup window, or the loop parked behind a game
    s.state.busy = true;
    s.beat();
    assert.equal(s.wd.isArmed(), false);
    s.contents.answer = () => new Promise(() => {}); // it hangs meanwhile
    s.state.busy = false; // bringToFront: the sequence ends, then show + focus
    s.win.emit('show');
    assert.equal(s.wd.isArmed(), true);
    s.win.emit('focus'); // already armed: no restart
    await s.timers.advance(TIMEOUT + PROBE);
    assert.equal(s.contents.crashes, 1);
    s.contents.emit('did-start-loading');
    s.win.emit('focus');
    assert.equal(s.wd.isArmed(), false, 'the reloaded page has not beaten yet');
});

test('the window coming back while still busy / minimized arms nothing; a healthy hidden page answers the probe → disarmed', async () => {
    const s = setup();
    s.beat({ hidden: true });
    s.state.busy = true;
    s.win.emit('focus');
    assert.equal(s.wd.isArmed(), false);
    s.state.busy = false;
    s.win.minimized = true;
    s.win.emit('restore');
    assert.equal(s.wd.isArmed(), false);
    s.win.minimized = false;
    s.contents.answer = () => Promise.resolve('hidden');
    s.win.emit('restore');
    await s.timers.advance(TIMEOUT * 3);
    assert.equal(s.contents.crashes, 0);
    assert.equal(s.contents.scripts.length, 1);
});

test('a launch beginning after the last beat: the timeout finds it busy and stays quiet until the next beat', async () => {
    const s = setup();
    s.beat();
    s.state.busy = true; // spawnGame — the renderer parks its loop behind the game
    await s.timers.advance(TIMEOUT * 3);
    assert.equal(s.contents.scripts.length, 0);
    assert.equal(s.contents.crashes, 0);
});

test('a launch beginning during the probe: no crash', async () => {
    const s = setup();
    s.contents.answer = () => new Promise((resolve) => setTimeout(() => resolve('frames'), 5));
    s.beat();
    await s.timers.advance(TIMEOUT);
    s.state.busy = true;
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(s.contents.crashes, 0);
});

test('a beat arriving during the probe makes its result stale', async () => {
    const s = setup();
    let answer;
    s.contents.answer = () => new Promise((resolve) => { answer = resolve; });
    s.beat();
    await s.timers.advance(TIMEOUT);
    s.beat();
    answer('frames');
    await flush();
    assert.equal(s.contents.crashes, 0);
    assert.equal(s.wd.isArmed(), true);
});

test('onIdleChange — only when the idle flag changes; a page reset reports the screensaver gone', () => {
    const s = setup();
    s.beat();
    s.beat({ idle: true });
    s.beat({ idle: true });
    s.beat({ idle: false });
    s.beat({ idle: true });
    s.contents.emit('did-start-loading');
    s.contents.emit('render-process-gone', {}, { reason: 'crashed' });
    assert.deepEqual(s.idle, [true, false, true, false]);
});

test('the probe frame wait is shorter than the probe limit', () => {
    assert.ok(FRAME_WAIT < PROBE);
});

test('missing deps throw at construction', () => {
    assert.throws(() => createRendererWatchdog({ log: fakeLog() }), /createRendererWatchdog: missing deps: getWindow, isBusy/);
});
