'use strict';

// lib/startup/window-reveal.js — the startup order: the hidden window is shown (straight into fullscreen) only once the startup
// outputs settled or timed out; what needs a shown window waits for it. The Electron side (a `show: false` window stays unmapped until
// `setFullScreen(true)`, which maps it in fullscreen) was checked on a nested KWin, Wayland + X11: docs/dev/output-tv.md.

const test = require('node:test');
const assert = require('node:assert/strict');
const { revealWindow, createWindowReveal } = require('../../lib/startup/window-reveal.js');

function fakeWindow({ showsOnFullscreen = true } = {}) {
    const w = { calls: [], visible: false, destroyed: false };
    w.isDestroyed = () => w.destroyed;
    w.isVisible = () => w.visible;
    w.setFullScreen = (on) => { w.calls.push(`fullscreen:${on}`); if (showsOnFullscreen) w.visible = true; };
    w.show = () => { w.calls.push('show'); w.visible = true; };
    return w;
}

function setup(win) {
    const events = [];
    const reveal = createWindowReveal({
        getWindow: () => win,
        sendToRenderer: (ch) => events.push(`send:${ch}`),
        mark: (stage) => events.push(`mark:${stage}`),
        log: (msg) => events.push(`log:${msg}`),
    });
    return { reveal, events };
}

test('revealWindow — fullscreen first (it maps the hidden window); show() only if that did not; no / a destroyed window → false', () => {
    const linux = fakeWindow();
    assert.equal(revealWindow(linux), true);
    assert.deepEqual(linux.calls, ['fullscreen:true']);
    const other = fakeWindow({ showsOnFullscreen: false });
    revealWindow(other);
    assert.deepEqual(other.calls, ['fullscreen:true', 'show']);
    assert.equal(revealWindow(null), false);
    assert.equal(revealWindow(Object.assign(fakeWindow(), { destroyed: true })), false);
});

test('revealAfterOutputs — hidden while the outputs switch, shown after; the waiting steps run after the reveal, later ones at once', async () => {
    const win = fakeWindow();
    const { reveal, events } = setup(win);
    let finishOutputs;
    const done = reveal.revealAfterOutputs(() => new Promise((resolve) => { finishOutputs = resolve; }));
    reveal.afterReveal(() => events.push('move'));
    await new Promise((r) => setImmediate(r));
    assert.equal(win.visible, false);
    assert.equal(reveal.isRevealed(), false);
    assert.deepEqual(events, []);
    finishOutputs();
    await done;
    assert.equal(win.visible, true);
    assert.deepEqual(events, ['mark:outputsApplied', 'mark:windowShown', 'send:startup-window-shown', 'move']);
    reveal.afterReveal(() => events.push('late'));
    assert.equal(events.at(-1), 'late');
    await reveal.revealAfterOutputs(null); // a second call does not reveal / announce again
    assert.equal(events.filter((e) => e === 'send:startup-window-shown').length, 1);
});

test('revealAfterOutputs — a failing output step is logged and the window is shown anyway; safe mode (null) shows it at once', async () => {
    const a = setup(fakeWindow());
    await a.reveal.revealAfterOutputs(() => Promise.reject(new Error('kscreen-doctor failed')));
    assert.ok(a.events.includes('log:Startup outputs error: kscreen-doctor failed'));
    assert.equal(a.reveal.isRevealed(), true);

    const b = setup(fakeWindow());
    await b.reveal.revealAfterOutputs(null);
    assert.deepEqual(b.events, ['mark:windowShown', 'send:startup-window-shown']);
});

test('afterReveal — a throwing step is logged, the next one still runs', async () => {
    const { reveal, events } = setup(fakeWindow());
    reveal.afterReveal(() => { throw new Error('boom'); });
    reveal.afterReveal(() => events.push('second'));
    await reveal.revealAfterOutputs(null);
    assert.ok(events.includes('log:after-reveal step error: boom'));
    assert.equal(events.at(-1), 'second');
});
