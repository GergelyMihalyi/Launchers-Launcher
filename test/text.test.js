'use strict';

// lib/text.js — the shared string helpers.

const test = require('node:test');
const assert = require('node:assert/strict');
const { escapeRegExp } = require('../lib/text.js');

test('escapeRegExp — regex metacharacters escaped, a dynamic pattern can be matched safely', () => {
    assert.equal(escapeRegExp('a.b-c'), 'a\\.b-c');
    assert.equal(new RegExp(escapeRegExp('x.y')).test('x.y'), true);
    assert.equal(new RegExp(escapeRegExp('x.y')).test('xzy'), false);
    assert.equal(escapeRegExp('SCUS-97472'), 'SCUS-97472'); // "-" is not a regex metacharacter, no escape needed
});
