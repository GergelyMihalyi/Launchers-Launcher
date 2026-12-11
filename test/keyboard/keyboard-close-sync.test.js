'use strict';

// renderer/keyboard/keyboard.js — closing the keyboard syncs EVERY closing button on the owner's edge states: the Games panel search's
// owner reads Start as "refresh the library", and Start = DONE closed the keyboard with the same press (a full rescan of every source).

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer, stubLauncher } = require('../helpers/renderer-env.js');

requireRenderer('util.js');
const overlayStyle = document.getElementById('gamesOverlay').style;
overlayStyle.removeProperty = () => {};
overlayStyle.setProperty = () => {};
const panel = requireRenderer('games-panel/games-panel.js');
const input = requireRenderer('games-panel/games-panel-input.js');
const search = requireRenderer('games-panel/games-panel-search.js');
const kb = requireRenderer('keyboard/keyboard.js');
const { BTN } = requireRenderer('controller/controller-edge.js');

const pad = (pressed) => ({ buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), value: 0 })), axes: [0, 0, 0, 0] });

test('Start = DONE on the Games panel search keyboard does not reach the panel as Refresh', async () => {
    const calls = [];
    window.launcher = stubLauncher({ refreshGames() { calls.push('refreshGames'); return Promise.resolve({ ok: true }); } });
    panel.gamesPanel.open();
    panel.setGamesPanelLoadOk(true);
    panel.setGamesPanelRows([{ type: 'game', source: 'steam', appid: '1', name: 'Portal' }]);
    input.handleGamesPanelInput(pad([]));
    search.openGamesSearch();
    assert.ok(kb.keyboardPanel.isOpen());
    kb.handleKeyboardInput(pad([])); // the opening ✕ released
    kb.handleKeyboardInput(pad([BTN.start])); // Start = DONE
    assert.ok(!kb.keyboardPanel.isOpen());
    input.handleGamesPanelInput(pad([BTN.start])); // Start still held on the next frame
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(calls, []);
});
