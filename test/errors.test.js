'use strict';

// The pure helpers of renderer/errors.js (the global error overlay + error log).
// The DOM/IPC part (overlay, button listener) is behind a `typeof window` guard and does not
// run under node — only the helpers are exported.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('./helpers/renderer-env.js');
const { summarizeError, firstStackLines } = requireRenderer('errors.js');

test('summarizeError — Error instance: message + stack', () => {
    const err = new Error('boom');
    const s = summarizeError(err);
    assert.equal(s.message, 'boom');
    assert.ok(s.stack.includes('boom'));
});

test('summarizeError — string', () => {
    assert.deepEqual(summarizeError('something broke'), { message: 'something broke', stack: '' });
});

test('summarizeError — null/undefined does not throw, has a message', () => {
    assert.equal(summarizeError(null).message, '(unknown error)');
    assert.equal(summarizeError(undefined).message, '(unknown error)');
});

test('summarizeError — unpacking a PromiseRejectionEvent-like {reason}', () => {
    assert.equal(summarizeError({ reason: new Error('rejected') }).message, 'rejected');
    assert.equal(summarizeError({ reason: 'string ok' }).message, 'string ok');
});

test('summarizeError — ErrorEvent-like {message, filename, lineno, colno} without error', () => {
    const s = summarizeError({ message: 'ReferenceError: x is not defined', filename: 'renderer/foo.js', lineno: 12, colno: 3 });
    assert.ok(s.message.startsWith('ReferenceError: x is not defined'));
    assert.ok(s.message.includes('renderer/foo.js:12:3'));
});

test('summarizeError — an ErrorEvent .error Error is unpacked to the real error', () => {
    const real = new Error('the real one');
    const s = summarizeError({ message: 'Uncaught Error', filename: 'x.js', lineno: 1, colno: 1, error: real });
    assert.equal(s.message, 'the real one');
    assert.ok(s.stack.includes('the real one'));
});

test('summarizeError — plain object as JSON', () => {
    assert.equal(summarizeError({ a: 1 }).message, '{"a":1}');
});

test('firstStackLines — empty/null -> []', () => {
    assert.deepEqual(firstStackLines(''), []);
    assert.deepEqual(firstStackLines(null), []);
    assert.deepEqual(firstStackLines(undefined), []);
});

test('firstStackLines — trims, skips an empty line, cuts to n', () => {
    const stack = 'Error: boom\n    at a (foo.js:1:1)\n\n    at b (bar.js:2:2)\n    at c (baz.js:3:3)';
    assert.deepEqual(firstStackLines(stack, 3), ['Error: boom', 'at a (foo.js:1:1)', 'at b (bar.js:2:2)']);
});

test('firstStackLines — filters out the node:internal frame noise', () => {
    const stack = 'Error: x\n    at real (app.js:1:1)\n    at process (node:internal/process/task_queues:95:5)';
    assert.deepEqual(firstStackLines(stack, 5), ['Error: x', 'at real (app.js:1:1)']);
});

// The fatal overlay's own pad loop — behind a running game (a session, the window unfocused) it reads no press: an in-game ○ quit the
// launcher. Focus alone does not park it: an unfocused kiosk with no game (KWin kept the focus elsewhere) still answers the pad.
test('fatal overlay — no press is read while a game holds the screen; after it a held ○ must be released first, unfocused or not', () => {
    const { stubLauncher } = require('./helpers/renderer-env.js');
    const { reportClientError } = requireRenderer('errors.js');
    const state = requireRenderer('state.js');
    const frames = [];
    const saved = { raf: globalThis.requestAnimationFrame, pads: navigator.getGamepads, focus: document.hasFocus, launcher: globalThis.launcher };
    let quits = 0;
    let circle = true;
    globalThis.requestAnimationFrame = (cb) => { frames.push(cb); return frames.length; };
    navigator.getGamepads = () => [{ connected: true, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 1 && circle })) }];
    document.hasFocus = () => false;
    globalThis.launcher = stubLauncher({ quit() { quits++; }, logClientError() {} });
    const frame = () => { const cb = frames.shift(); if (cb) cb(); };
    state.setActiveSessionInfo({ appId: 'steam-game-1', name: 'Game' });
    try {
        circle = false;
        reportClientError('test', new Error('boom')); // the overlay comes up behind the game
        circle = true; // the player presses ○ in the game
        frame(); frame(); frame();
        assert.equal(quits, 0);
        state.setActiveSessionInfo(null); // the game ended (the window may stay unfocused), ○ still held
        frame(); frame();
        assert.equal(quits, 0);
        circle = false; frame();
        circle = true; frame();
        assert.equal(quits, 1);
    } finally {
        state.setActiveSessionInfo(null);
        globalThis.requestAnimationFrame = saved.raf;
        navigator.getGamepads = saved.pads;
        document.hasFocus = saved.focus;
        globalThis.launcher = saved.launcher;
    }
});
