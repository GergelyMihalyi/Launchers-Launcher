'use strict';

// lib/startup/renderer-start-check.js — did the renderer come up: the healthy point, the rollback marker, the self-update rollback / one
// page reload / the quiet give-up when `launchersRendered` does not come.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { fakeLog } = require('../helpers/ipc.js');
const { createStartupTimeline } = require('../../lib/startup/startup-timeline.js');
const { createRendererStartCheck, startTimeoutAction, MAX_START_RELOADS } = require('../../lib/startup/renderer-start-check.js');
const { RENDERER_START_TIMEOUT_MS: TIMEOUT } = require('../../lib/timings.js');
const { HEALTHY_AFTER_MS: HEALTHY } = require('../../lib/startup/safe-mode.js');

const flush = () => new Promise((r) => setImmediate(r));

// A manual clock: `advance(ms)` runs the due timers in order (and lets their promises settle).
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

const MARKER = { fromSha: 'abc1234', appliedAt: 1 };

function setup({ marker = null, rollback = async () => true } = {}) {
    const timers = fakeTimers();
    const log = fakeLog();
    const store = { pendingUpdateRollback: marker };
    const config = { get: (k, d) => (store[k] === undefined ? d : store[k]), set: (k, v) => { store[k] = v; } };
    const timeline = createStartupTimeline({ now: () => 0 });
    const events = [];
    let revealFn = null;
    const check = createRendererStartCheck({
        log, config, repoRoot: '/repo', startupTimeline: timeline,
        afterReveal: (fn) => { revealFn = fn; },
        relaunch: (reason) => events.push(`relaunch: ${reason}`),
        markHealthy: () => events.push('healthy'),
        performRollback: () => { events.push('rollback'); return rollback(); },
        timers,
    });
    const contents = new EventEmitter();
    contents.reload = () => events.push('reload');
    contents.isDestroyed = () => false;
    check.watch({ webContents: contents });
    return {
        check, timers, log, store, events, contents,
        reveal: () => revealFn(),
        load: () => contents.emit('did-finish-load'),
        render: () => timeline.mark('launchersRendered'),
        gone: (reason = 'crashed') => contents.emit('render-process-gone', {}, { reason, exitCode: 1 }),
    };
}

test('startTimeoutAction — a rollback marker first, then the reloads, then the give-up', () => {
    assert.equal(startTimeoutAction({ rollbackAvailable: true, reloadsDone: 0 }), 'rollback');
    assert.equal(startTimeoutAction({ rollbackAvailable: true, reloadsDone: 5 }), 'rollback');
    assert.equal(startTimeoutAction({ rollbackAvailable: false, reloadsDone: 0 }), 'reload');
    assert.equal(startTimeoutAction({ rollbackAvailable: false, reloadsDone: MAX_START_RELOADS }), 'give-up');
});

test('healthy start: the rollback marker is cleared at the healthy point (launchersRendered + HEALTHY_AFTER_MS), not at the render', async () => {
    const s = setup({ marker: MARKER });
    s.load();
    s.reveal();
    await s.timers.advance(500);
    assert.deepEqual(s.store.pendingUpdateRollback, MARKER, 'not cleared at the reveal');
    s.render();
    assert.deepEqual(s.store.pendingUpdateRollback, MARKER, 'a fatal startup error right after the render still rolls back (bootstrap.js)');
    await s.timers.advance(HEALTHY - 1);
    assert.deepEqual(s.events, []);
    assert.deepEqual(s.store.pendingUpdateRollback, MARKER);
    await s.timers.advance(1);
    assert.deepEqual(s.events, ['healthy']);
    assert.equal(s.store.pendingUpdateRollback, null);
    assert.equal(s.check.phase(), 'healthy');
    await s.timers.advance(TIMEOUT * 3);
    assert.deepEqual(s.events, ['healthy'], 'no start-check action after the UI came up');
});

test('the count starts at the reveal: a page loaded while the window waits hidden for a slow output switch is not late', async () => {
    const s = setup();
    s.load();
    await s.timers.advance(TIMEOUT * 2); // the outputs take long — hidden window
    assert.deepEqual(s.events, []);
    s.reveal();
    await s.timers.advance(TIMEOUT - 1);
    assert.deepEqual(s.events, []);
    await s.timers.advance(1);
    assert.deepEqual(s.events, ['reload']);
});

test('the count starts at the reveal even when the page never finishes loading (a module hanging at load)', async () => {
    const s = setup();
    s.reveal();
    await s.timers.advance(TIMEOUT);
    assert.deepEqual(s.events, ['reload']);
});

test('a page load after the reveal restarts the count (counted from the later of the two)', async () => {
    const s = setup();
    s.reveal();
    await s.timers.advance(TIMEOUT - 1000);
    s.load();
    await s.timers.advance(TIMEOUT - 1);
    assert.deepEqual(s.events, []);
    await s.timers.advance(1);
    assert.deepEqual(s.events, ['reload']);
});

test('no marker: ONE reload, then a quiet give-up — no loop; a late render still reaches the healthy point', async () => {
    const s = setup();
    s.reveal();
    s.load();
    await s.timers.advance(TIMEOUT);
    assert.deepEqual(s.events, ['reload']);
    assert.match(s.log.lines.at(-1), /^ERROR .*did not come up within 30 s .*reloading the page once/);
    s.load(); // the reload finished — still no UI
    await s.timers.advance(TIMEOUT);
    assert.equal(s.check.phase(), 'gave-up');
    assert.match(s.log.lines.at(-1), /^ERROR .*after a reload either — giving up/);
    s.load(); // e.g. the fatal overlay's ✕ reload
    await s.timers.advance(TIMEOUT * 5);
    assert.deepEqual(s.events, ['reload'], 'no second reload, no rollback');
    s.render();
    await s.timers.advance(HEALTHY);
    assert.deepEqual(s.events, ['reload', 'healthy']);
});

test('a reload that never finishes loading still times out (the count restarts at the reload itself)', async () => {
    const s = setup();
    s.reveal();
    await s.timers.advance(TIMEOUT);
    await s.timers.advance(TIMEOUT);
    assert.equal(s.check.phase(), 'gave-up');
});

test('valid rollback marker: the timeout rolls the self-update back and relaunches — no reload', async () => {
    const s = setup({ marker: MARKER });
    s.reveal();
    s.load();
    await s.timers.advance(TIMEOUT);
    assert.deepEqual(s.events, ['rollback', 'relaunch: renderer start check: self-update rolled back — relaunching']);
    assert.match(s.log.lines.join('\n'), /after a self-update .* rolling the update back/);
    s.render(); // too late: the rollback is under way
    await s.timers.advance(HEALTHY + TIMEOUT);
    assert.equal(s.events.length, 2);
});

test('a failed rollback (git reset error) falls back to the one reload, and is not tried again', async () => {
    const s = setup({ marker: MARKER, rollback: async () => { throw new Error('git reset --hard: boom'); } });
    s.reveal();
    await s.timers.advance(TIMEOUT);
    assert.deepEqual(s.events, ['rollback', 'reload']);
    assert.match(s.log.lines.join('\n'), /rollback failed: git reset --hard: boom/);
    await s.timers.advance(TIMEOUT);
    assert.deepEqual(s.events, ['rollback', 'reload'], 'given up — the marker stays for bootstrap.js, no second rollback');
    assert.equal(s.check.phase(), 'gave-up');
});

test('a renderer that drew once, then died and did not come back within the timeout: the update is rolled back', async () => {
    const s = setup({ marker: MARKER });
    s.reveal();
    s.render();
    await s.timers.advance(5000);
    s.gone();
    await s.timers.advance(TIMEOUT);
    assert.deepEqual(s.events, ['rollback', 'relaunch: renderer start check: self-update rolled back — relaunching']);
});

test('rollbackNow (the crash guard gave up): a valid marker rolls back once; none / after the healthy point → false', async () => {
    const s = setup({ marker: MARKER });
    s.reveal();
    assert.equal(await s.check.rollbackNow(), true);
    assert.deepEqual(s.events, ['rollback', 'relaunch: renderer start check: self-update rolled back — relaunching']);
    assert.match(s.log.lines.join('\n'), /the renderer keeps crashing after a self-update/);
    assert.equal(await s.check.rollbackNow(), false, 'once per run');

    const none = setup();
    assert.equal(await none.check.rollbackNow(), false);
    assert.deepEqual(none.events, []);

    const failing = setup({ marker: MARKER, rollback: async () => false });
    failing.reveal();
    assert.equal(await failing.check.rollbackNow(), false);
    assert.equal(failing.check.phase(), 'waiting', 'the phase it found');
    await failing.timers.advance(TIMEOUT);
    assert.deepEqual(failing.events, ['rollback', 'reload'], 'not tried again by the timeout');

    const healthy = setup({ marker: MARKER });
    healthy.reveal();
    healthy.render();
    await healthy.timers.advance(HEALTHY);
    assert.equal(await healthy.check.rollbackNow(), false);
});

test('an invalid (hand-broken) marker is no rollback target — the reload path', async () => {
    const s = setup({ marker: { fromSha: 'not-a-sha; rm -rf' } });
    s.reveal();
    await s.timers.advance(TIMEOUT);
    assert.deepEqual(s.events, ['reload']);
});

test('the renderer dying before the healthy point: no healthy mark until the reloaded page renders again', async () => {
    const s = setup();
    s.reveal();
    s.render();
    await s.timers.advance(HEALTHY - 1000);
    s.gone();
    await s.timers.advance(5000);
    assert.deepEqual(s.events, []);
    assert.equal(s.check.phase(), 'waiting');
    s.load();
    s.render();
    await s.timers.advance(HEALTHY);
    assert.deepEqual(s.events, ['healthy']);
});

test('a clean renderer exit and a renderer loss after the healthy point change nothing', async () => {
    const s = setup();
    s.reveal();
    s.render();
    s.gone('clean-exit');
    await s.timers.advance(HEALTHY);
    assert.deepEqual(s.events, ['healthy']);
    s.gone();
    await s.timers.advance(TIMEOUT * 2);
    assert.deepEqual(s.events, ['healthy']);
});

test('missing deps throw at construction (where the rollback still protects)', () => {
    assert.throws(() => createRendererStartCheck({ log: fakeLog() }), /createRendererStartCheck: missing deps: config/);
});
