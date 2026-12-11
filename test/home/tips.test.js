'use strict';

// renderer/home/tips.js — the table of the first-use tips.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { TIPS } = requireRenderer('home/tips.js');

test('TIPS — unique identifiers, each has an i18n key and a params function', () => {
    const ids = TIPS.map((t) => t.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const t of TIPS) {
        assert.match(t.textKey, /^tip\./);
        assert.equal(typeof t.params, 'function');
    }
});
