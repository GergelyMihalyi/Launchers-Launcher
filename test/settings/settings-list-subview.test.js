'use strict';

// renderer/settings/settings-list-subview.js — the generic list subview of the Settings panel: the focus rule (pure) and the factory's
// lifecycle (load → stale guard → error / empty / rows, the focus kept on its row, the buttons) against stubbed panel globals.

const test = require('node:test');
const assert = require('node:assert/strict');

const { requireRenderer, stubLauncher } = require('../helpers/renderer-env.js');

// The real panel underneath (settings.js / settings-subview-kit.js / util.js) on the stub DOM: what a view draws is read back from it.
const { BTN } = requireRenderer('controller/controller-edge.js');
const { emptyState, loadingBlock } = requireRenderer('util.js');
const { tr } = requireRenderer('i18n/i18n.js');
const settings = requireRenderer('settings/settings.js');
const { listFocusAfter, createListSubview } = requireRenderer('settings/settings-list-subview.js');

const content = () => document.getElementById('settingsContent').innerHTML;
const setContent = (html) => { document.getElementById('settingsContent').innerHTML = html; };
const title = () => document.getElementById('settingsPanelTitle').textContent;
const forwarded = [];
globalThis.launcher = stubLauncher({ logClientError: (p) => forwarded.push(p.context) });

/** A gamepad frame with the given buttons held. */
const pad = (...held) => ({ buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: held.some((b) => BTN[b] === i) })) });
/** One press of `button` (released → pressed), as the poll loop would deliver it. */
function press(view, button) { view.handle(pad()); view.handle(pad(button)); view.handle(pad()); }
const flush = () => new Promise((r) => setImmediate(r));
const focusedText = () => (content().match(/class="settings-item focused">([^<]*)</) || [])[1];

test('listFocusAfter — the same key wins, else the old index clamped; an empty list → 0', () => {
    const rows = [{ k: 'a' }, { k: 'b' }, { k: 'c' }];
    const keyOf = (r) => r.k;
    assert.equal(listFocusAfter(rows, 0, 'c', keyOf), 2);
    assert.equal(listFocusAfter(rows, 1, 'gone', keyOf), 1, 'a vanished key keeps the index');
    assert.equal(listFocusAfter(rows, 9, null, undefined), 2, 'clamped to the end');
    assert.equal(listFocusAfter(rows, -1, null, undefined), 0);
    assert.equal(listFocusAfter([], 3, 'a', keyOf), 0);
});

test('open → the loader, then the rows with the initial focus; ✕ gets the focused row, ▼ moves, ○ goes back', async () => {
    const picked = [];
    const view = createListSubview({
        id: 'demo',
        load: async () => ({ ok: true, items: ['x', 'y', 'z'] }),
        initialFocus: (rows) => rows.indexOf('y'),
        rowHtml: (r) => r,
        onSelect: (row) => picked.push(row),
    });
    settings.setSettingsView('demo');
    const opened = view.open();
    assert.match(content(), /launcher-loader|skeleton/, 'the loader while the rows load');
    assert.equal(title(), 'menu.demo');
    await opened;
    assert.equal(focusedText(), 'y');
    view.handle(pad('cross')); // the ✕ that entered is still held: no select
    press(view, 'cross');
    assert.deepEqual(picked, ['y']);
    press(view, 'down');
    assert.equal(focusedText(), 'z');
    press(view, 'circle');
    assert.equal(settings.settingsView, null, '○ went back to the Settings menu');
    assert.equal(settings.settingsZone, 'items');
});

test('stale guard: an answer arriving after the view was left draws nothing', async () => {
    let resolve;
    const view = createListSubview({ id: 'slow', load: () => new Promise((r) => { resolve = r; }), rowHtml: (r) => r });
    settings.setSettingsView('slow');
    const opened = view.open();
    settings.setSettingsView('other');
    setContent('[other view]');
    resolve({ ok: true, items: ['late'] });
    await opened;
    assert.equal(content(), '[other view]');
});

test('{ ok: false } and a rejection → the error view (a rejection is also forwarded to the log); ✕ retries', async () => {
    let calls = 0;
    const view = createListSubview({
        id: 'err', errorKey: 'sv.someFailed',
        load: async () => { calls++; if (calls === 1) return { ok: false }; if (calls === 2) throw new Error('timeout'); return { ok: true, items: ['ok'] }; },
        rowHtml: (r) => r,
        onSelect: (_row, ctx) => { ctx.reload(); },
    });
    settings.setSettingsView('err');
    await view.open();
    assert.match(content(), /empty-state-title">sv\.someFailed</);
    press(view, 'cross'); // onSelect(null) → reload → rejects
    await flush();
    assert.match(content(), /empty-state-title">sv\.someFailed</);
    assert.ok(forwarded.includes('settings:err'));
    press(view, 'cross');
    await flush();
    assert.equal(focusedText(), 'ok');
});

test('empty rows → the empty state under the head; sections render through renderFlatSections', async () => {
    const empty = createListSubview({ id: 'e', load: async () => ({ ok: true, items: [] }), empty: 'sv.none', head: () => '[head]' });
    settings.setSettingsView('e');
    await empty.open();
    assert.equal(content(), `[head]${emptyState('sv.none')}`);
    const secs = createListSubview({ id: 's', hint: null, sections: () => [{ title: 'Sec A', items: ['1', '2'] }], rowHtml: (r) => `item${r}` });
    settings.setSettingsView('s');
    secs.open();
    assert.match(content(), /Sec A.*item1.*item2/s);
    const hint = document.getElementById('settingsPanelHint').innerHTML;
    assert.ok(hint.includes('▲▼') && !hint.includes(tr('hint.select')), 'hint: null → ▲▼ + back only');
});

test('setData keeps the focus on the same row (keyOf); a closed view is not drawn', async () => {
    const view = createListSubview({
        id: 'live', load: async () => ({ ok: true, items: [{ n: 'a' }, { n: 'b' }] }), keyOf: (r) => r.n, rowHtml: (r) => r.n,
    });
    settings.setSettingsView('live');
    await view.open();
    press(view, 'down');
    assert.equal(focusedText(), 'b');
    view.setData({ ok: true, items: [{ n: 'new' }, { n: 'a' }, { n: 'b' }] });
    assert.equal(focusedText(), 'b');
    settings.setSettingsView(null);
    setContent('[closed]');
    view.setData({ ok: true, items: [{ n: 'c' }] });
    assert.equal(content(), '[closed]');
});

test('busy: ✕ is ignored and the rows give way to the busy HTML', async () => {
    let busy = false;
    const picked = [];
    const view = createListSubview({ id: 'b', rows: () => ['r'], rowHtml: (r) => r, busy: () => busy, onSelect: (r) => picked.push(r) });
    settings.setSettingsView('b');
    view.open();
    busy = true;
    view.render();
    assert.equal(content(), loadingBlock('sm'));
    press(view, 'cross');
    assert.deepEqual(picked, []);
});

test('setFocus after the rows changed (a filter) — redrawn even when the focus and the row count stay the same', async () => {
    let filter = 'warn';
    const view = createListSubview({
        id: 'filtered', load: async () => ({ ok: true, items: [] }),
        rows: () => [], head: () => `<p>filter: ${filter}</p>`, rowHtml: (r) => r,
    });
    settings.setSettingsView('filtered');
    await view.open();
    assert.match(content(), /filter: warn/);
    filter = 'error';
    view.setFocus(Infinity);
    assert.match(content(), /filter: error/);
    settings.setSettingsView(null);
});
