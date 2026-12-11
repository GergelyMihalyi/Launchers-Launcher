'use strict';

// lib/startup/startup-timeline.js — startup timeline.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createStartupTimeline, formatTimeline, MARKS } = require('../../lib/startup/startup-timeline.js');

test('mark — only a known milestone, once; list in chronological order', () => {
    let t = 100.4;
    const tl = createStartupTimeline({ now: () => t });
    assert.equal(tl.mark('windowCreated'), true);
    t = 50;
    assert.equal(tl.mark('appReady'), true);
    t = 999;
    assert.equal(tl.mark('appReady'), false, 'a renderer reload must not overwrite it');
    assert.equal(tl.mark('unknown'), false);
    assert.deepEqual(tl.list(), [{ name: 'appReady', ms: 50 }, { name: 'windowCreated', ms: 100 }]);
    assert.equal(tl.has('warmupDone'), false);
});

test('formatTimeline — one log line', () => {
    assert.equal(formatTimeline([{ name: 'appReady', ms: 180 }, { name: 'windowCreated', ms: 640 }]),
        '[startup] appReady 180ms · windowCreated 640ms');
    assert.ok(MARKS.includes('launchersRendered'));
    assert.ok(MARKS.includes('windowShown'), 'the reveal (lib/startup/window-reveal.js) is recorded too');
});

test('onMark — the listeners hear every report of a known milestone, a repeated one too; an unknown one never', () => {
    const tl = createStartupTimeline({ now: () => 1 });
    const heard = [];
    tl.onMark((name) => heard.push([name, tl.has(name)]));
    assert.equal(tl.mark('launchersRendered'), true);
    assert.equal(tl.mark('launchersRendered'), false, 'recorded once');
    tl.mark('nope');
    assert.deepEqual(heard, [['launchersRendered', true], ['launchersRendered', true]], 'already recorded when the listener runs');
});

test('default clock: the positive ms elapsed since the process start', () => {
    const tl = createStartupTimeline();
    tl.mark('appReady');
    assert.ok(tl.list()[0].ms > 0);
});
