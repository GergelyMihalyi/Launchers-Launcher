'use strict';

// renderer/games-panel/games-panel-restart.js — a launch held because the launcher already runs: the same launch again (in time) confirms.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');

const { armLauncherRestart, takeLauncherRestart, LAUNCHER_RESTART_CONFIRM_MS } = requireRenderer('games-panel/games-panel-restart.js');

// The real toast (renderer/toast.js) on the stub DOM's #status, its timers on the mock clock.
test.mock.timers.enable({ apis: ['setTimeout'] });
const status = document.getElementById('status');

test('armed by the held launch: the toast asks (as long as the window), the SAME game confirms once', () => {
    armLauncherRestart({ launcherId: 'heroic', appName: 'X', name: 'Heroic' }, 1000);
    assert.match(status.textContent, /HEROIC/);
    test.mock.timers.tick(LAUNCHER_RESTART_CONFIRM_MS - 1);
    assert.match(status.className, /\bvisible\b/, 'the toast stays as long as the confirm window');
    test.mock.timers.tick(1);
    assert.doesNotMatch(status.className, /\bvisible\b/);
    assert.equal(takeLauncherRestart('heroic', 'Y', 2000), false, 'another game does not confirm');
    assert.equal(takeLauncherRestart('heroic', 'X', 2000), true);
    assert.equal(takeLauncherRestart('heroic', 'X', 2001), false, 'used up');
});

test('too late / nothing held → a normal launch', () => {
    assert.equal(takeLauncherRestart('heroic', 'X', 0), false);
    armLauncherRestart({ launcherId: 'heroic', appName: 'X' }, 1000);
    assert.equal(takeLauncherRestart('heroic', 'X', 1000 + LAUNCHER_RESTART_CONFIRM_MS), false);
    armLauncherRestart(null); // an empty push changes nothing
    assert.equal(takeLauncherRestart('lutris', 'X', 1000), false, 'another launcher does not confirm');
});
