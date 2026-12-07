'use strict';

// lib/ipc/safe-list.js — the `{ ok, items }` answer of the query handlers.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSafeList } = require('../../lib/ipc/safe-list.js');

test('the items on success (sync or async), `ok: false` + a log line on a throw or a rejection', async () => {
    const lines = [];
    const safeList = createSafeList((m) => lines.push(m));
    assert.deepEqual(await safeList('x', () => [1, 2]), { ok: true, items: [1, 2] });
    assert.deepEqual(await safeList('x', async () => []), { ok: true, items: [] });
    assert.deepEqual(await safeList('Monitor list error', async () => { throw new Error('timeout'); }), { ok: false, items: [] });
    assert.deepEqual(await safeList('Sink list error', () => { throw new Error('pactl'); }), { ok: false, items: [] });
    assert.deepEqual(lines, ['Monitor list error: timeout', 'Sink list error: pactl']);
});
