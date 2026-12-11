'use strict';

// renderer/keyboard/keyboard.js — the paste cleanup of the on-screen keyboard (`sanitizePaste`). The grid: keyboard-grid.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');

const { sanitizePaste } = requireRenderer('keyboard/keyboard.js');

test('sanitizePaste — line break/control character cleaning, maxLength truncation', () => {
    assert.deepEqual(sanitizePaste('a\r\nb\tc\u0007', 50), { text: 'a b c', truncated: false });
    assert.deepEqual(sanitizePaste('abcdef', 3), { text: 'abc', truncated: true });
    assert.deepEqual(sanitizePaste('abc', 0), { text: '', truncated: true });
    assert.deepEqual(sanitizePaste('', 5), { text: '', truncated: false });
});
