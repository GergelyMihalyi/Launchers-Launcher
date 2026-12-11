'use strict';

// renderer/home/launcher-remove-undo.js — a launcher removal with undo (the card menu and Settings → Launchers share it).

const test = require('node:test');
const assert = require('node:assert/strict');
// FIRST import of the file on purpose: entering the import cycle here once threw a TDZ ReferenceError (`CARD_REMOVE_ARM_MS` read at the
// top level of settings-launchers.js).
const { requireRenderer, stubLauncher } = require('../helpers/renderer-env.js');
const undo = requireRenderer('home/launcher-remove-undo.js');
const toast = requireRenderer('toast.js');

test('two removals within the undo window — the shown toast is the second one\'s, △ restores it, no stale toast is left', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const calls = [];
    globalThis.launcher = stubLauncher({
        removeLauncher: (id) => { calls.push(['remove', id]); },
        undoRemoveLauncher: (id) => { calls.push(['undo', id]); },
    });
    const status = document.getElementById('status');
    undo.removeLauncherWithUndo('custom-a', 'Alpha');
    assert.match(status.textContent, /ALPHA/);
    t.mock.timers.tick(2000);
    undo.removeLauncherWithUndo('custom-b', 'Beta');
    t.mock.timers.tick(500); // the withdrawn toast's gap
    assert.match(status.textContent, /BETA/);
    const betaUndo = status.textContent;
    assert.ok(!toast._toastQueue.some((q) => /ALPHA/.test(q.msg)));
    undo.undoLauncherRemoval();
    assert.deepEqual(calls, [['remove', 'custom-a'], ['remove', 'custom-b'], ['undo', 'custom-b']]);
    t.mock.timers.tick(500);
    assert.notEqual(status.textContent, betaUndo);
    assert.ok(!toast._toastQueue.some((q) => q.msg === betaUndo), JSON.stringify(toast._toastQueue));
    for (let i = 0; i < 6; i++) t.mock.timers.tick(5000); // drain
});
