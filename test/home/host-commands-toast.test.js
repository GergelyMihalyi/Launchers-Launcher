'use strict';

// renderer/home/host-commands-toast.js — the startup toast of the missing system commands: the pure part (which names); the toast after
// the startup splash runs in the e2e smoke (test/e2e/harness.js, the boot splash scenario).

const test = require('node:test');
const assert = require('node:assert/strict');

const { requireRenderer } = require('../helpers/renderer-env.js');
const { missingHostCommands } = requireRenderer('home/host-commands-toast.js');

test('missingHostCommands — the names of the not-ok rows of a get-selftest answer, junk dropped', () => {
    assert.deepEqual(missingHostCommands([
        { cmd: 'pactl', ok: true }, { cmd: 'kscreen-doctor', ok: false }, { cmd: 'git', ok: false }, null, { ok: false },
    ]), ['kscreen-doctor', 'git']);
    assert.deepEqual(missingHostCommands([{ cmd: 'pactl', ok: true }]), []);
    assert.deepEqual(missingHostCommands(undefined), []);
});
