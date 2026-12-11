'use strict';

// Tests of the pure (DOM-free) helpers of renderer/util.js — `node --test`. The button primitives are tested in
// test/controller/controller-edge.test.js, the formatting in test/format.test.js, `createOverlay` in
// test/controller/overlay-lifecycle.test.js, the toast queue in test/toast.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('./helpers/renderer-env.js');
const { launcherLoaderHtml, LOADER_MAX_ICONS, esc, emptyState, fileUrl, bumpFileUrl } = requireRenderer('util.js');

test('esc — escaping HTML metacharacters', () => {
    assert.equal(esc('<b>&"\'</b>'), '&lt;b&gt;&amp;&quot;&#39;&lt;/b&gt;');
    assert.equal(esc(null), '');
    assert.equal(esc(undefined), '');
    assert.equal(esc(42), '42');
});

test('emptyState — title + optional hint, HTML-escape, .empty-state class', () => {
    const only = emptyState('NO DATA');
    assert.match(only, /class="settings-empty empty-state"/);
    assert.match(only, /empty-state-title">NO DATA</);
    assert.ok(!only.includes('empty-state-hint'));

    const both = emptyState('TITLE', '○ back');
    assert.match(both, /empty-state-hint">○ back</);

    assert.match(emptyState('<b>x</b>'), /&lt;b&gt;x&lt;\/b&gt;/); // escape
    assert.match(emptyState(null), /empty-state-title"><\/span>/); // null -> empty
});

test('fileUrl — file:// + per-segment encoding, empty -> ""', () => {
    assert.equal(fileUrl('/home/user/Steam Games/cover art.jpg'),
        'file:///home/user/Steam%20Games/cover%20art.jpg');
    assert.equal(fileUrl(''), '');
    assert.equal(fileUrl(null), '');
});

test('bumpFileUrl — a file rewritten in place gets a fresh ?v=N (the page would show the decoded old image), others unchanged', () => {
    const p = '/home/user/Pictures/launchers-launcher/heroes/steam/42.png';
    assert.equal(fileUrl(p), 'file:///home/user/Pictures/launchers-launcher/heroes/steam/42.png');
    bumpFileUrl(p);
    assert.equal(fileUrl(p), 'file:///home/user/Pictures/launchers-launcher/heroes/steam/42.png?v=1');
    bumpFileUrl(p);
    assert.equal(fileUrl(p), 'file:///home/user/Pictures/launchers-launcher/heroes/steam/42.png?v=2');
    assert.equal(fileUrl('/home/user/other.png'), 'file:///home/user/other.png');
    bumpFileUrl('');
    assert.equal(fileUrl(''), '');
});

// --- Launcher-icon loader ---

test('launcherLoaderHtml — icons in order, --i index, size class, aria-hidden', () => {
    const html = launcherLoaderHtml([{ id: 'a', icon: 'assets/icons/a.svg' }, { id: 'b', icon: 'assets/icons/b.png' }], { size: 'lg' });
    assert.match(html, /^<div class="launcher-loader launcher-loader-lg" aria-hidden="true">/);
    assert.match(html, /src="assets\/icons\/a\.svg" alt="" style="--i:0"/);
    assert.match(html, /src="assets\/icons\/b\.png" alt="" style="--i:1"/);
    assert.equal((html.match(/<img /g) || []).length, 2);
    assert.ok(!html.includes('launcher-loader-now'));
});

test('launcherLoaderHtml — unknown size → md, immediate → launcher-loader-now', () => {
    const html = launcherLoaderHtml([{ icon: 'x.svg' }], { size: 'xxl', immediate: true });
    assert.match(html, /class="launcher-loader launcher-loader-md launcher-loader-now"/);
});

test('launcherLoaderHtml — empty/bad list → 3 fallback icons; missing icon → fallback', () => {
    for (const bad of [[], null, undefined, 'not an array']) {
        assert.equal((launcherLoaderHtml(bad).match(/<img /g) || []).length, 3);
        assert.ok(launcherLoaderHtml(bad).includes('data:image/svg+xml'));
    }
    const html = launcherLoaderHtml([{ id: 'x' }, { id: 'y', icon: '' }, { id: 'z', icon: 'z.svg' }]);
    assert.equal((html.match(/data:image\/svg\+xml/g) || []).length, 2);
    assert.match(html, /src="z\.svg"/);
});

test('launcherLoaderHtml — LOADER_MAX_ICONS ceiling, the highlighted (activeId) icon always stays in', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `l${i}`, icon: `i${i}.svg` }));
    const capped = launcherLoaderHtml(many);
    assert.equal((capped.match(/<img /g) || []).length, LOADER_MAX_ICONS);
    assert.ok(capped.includes('i0.svg') && !capped.includes('i9.svg'));
    assert.ok(!capped.includes('loader-icon-active'));

    const withActive = launcherLoaderHtml(many, { activeId: 'l10' });
    assert.equal((withActive.match(/<img /g) || []).length, LOADER_MAX_ICONS);
    assert.match(withActive, /class="loader-icon loader-icon-active" src="i10\.svg"/);
    assert.equal((withActive.match(/loader-icon-active/g) || []).length, 1);
});

test('launcherLoaderHtml — the highlighted icon is only the one with a matching id, unknown activeId → no highlight', () => {
    const list = [{ id: 'steam', icon: 's.svg' }, { id: 'heroic', icon: 'h.png' }];
    const html = launcherLoaderHtml(list, { activeId: 'heroic' });
    assert.match(html, /class="loader-icon" src="s\.svg"/);
    assert.match(html, /class="loader-icon loader-icon-active" src="h\.png"/);
    assert.ok(!launcherLoaderHtml(list, { activeId: 'missing' }).includes('loader-icon-active'));
});

test('launcherLoaderHtml — the icon path is HTML-escaped (customLaunchers is hand-editable)', () => {
    const html = launcherLoaderHtml([{ icon: 'a"><script>x</script>.svg' }]);
    assert.ok(!html.includes('<script>'));
    assert.match(html, /&quot;&gt;&lt;script&gt;/);
});

// --- safeHtml / rawHtml ---
test('safeHtml — escapes every inserted value', () => {
    const { safeHtml } = requireRenderer('util.js');
    const name = '<img src=x onerror="alert(1)"> & \'Mario\'';
    assert.equal(safeHtml`<div title="${name}">${name}</div>`,
        '<div title="&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;Mario&#39;">&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;Mario&#39;</div>');
});

test('safeHtml — rawHtml raw, array element by element, null/undefined/false empty, 0 stays', () => {
    const { safeHtml, rawHtml } = requireRenderer('util.js');
    const rows = ['<a>', 'b'].map((x) => rawHtml(safeHtml`<li>${x}</li>`));
    assert.equal(safeHtml`<ul>${rows}</ul>`, '<ul><li>&lt;a&gt;</li><li>b</li></ul>');
    assert.equal(safeHtml`${null}|${undefined}|${false}|${0}|${['<', rawHtml('<br>')]}`, '|||0|&lt;<br>');
});
