'use strict';

// The renderer entry page (index.html; lib/window/main-window.js ENTRY_PAGE): every renderer file is loaded, exactly one home-screen file
// registers `homeView` (renderer/state.js) after state.js and before ipc.js / main.js run, and the sidebar's own stylesheets come last, in numeric order
// (the numbered-file rule of styles/, css-links.test.js). The earlier classic carousel page lives on the `classic-ui` git branch.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { root, ENTRY_PAGES } = require('../helpers/entry-pages.js');
const { listFiles } = require('../helpers/source-tree.js');

const page = ENTRY_PAGES[0];

test('there is one entry page: index.html', () => {
    assert.equal(ENTRY_PAGES.length, 1);
    assert.equal(page.file, 'index.html');
});

test('exactly one home-screen file registers `homeView`, after state.js and before ipc.js / main.js (in execution order)', () => {
    const registrars = page.scripts.filter((f) => /^setHomeView\(\{/m.test(fs.readFileSync(path.join(root, f), 'utf8')));
    assert.deepEqual(registrars, ['renderer/sidebar/sidebar-home.js']);
    const idx = (f) => page.scripts.indexOf(f);
    assert.ok(idx('renderer/state.js') < idx(registrars[0]) && idx(registrars[0]) < idx('renderer/ipc.js') && idx(registrars[0]) < idx('renderer/main.js'));
});

test('every renderer/*.js (outside renderer/boot/) is loaded by the entry page', () => {
    const loaded = new Set(page.scripts);
    const orphans = listFiles('renderer', '.js')
        .filter((rel) => !rel.startsWith('renderer/boot/') && !loaded.has(rel));
    assert.deepEqual(orphans, []);
});

test('the shared styles/ files first (numeric order), then styles/sidebar/NN-*.css, all of them, in numeric order', () => {
    const sidebarDir = path.join(root, 'styles', 'sidebar');
    const files = fs.readdirSync(sidebarDir).filter((f) => f.endsWith('.css')).sort();
    for (const f of files) assert.match(f, /^\d{2}-[a-z0-9-]+\.css$/, f);
    assert.equal(new Set(files.map((f) => f.slice(0, 2))).size, files.length, 'two sidebar files share a cascade number');
    const own = page.styles.filter((s) => s.startsWith('styles/sidebar/'));
    assert.deepEqual(own, files.map((f) => `styles/sidebar/${f}`));
    const base = page.styles.filter((s) => !s.startsWith('styles/sidebar/'));
    assert.deepEqual(base, [...base].sort(), 'the shared styles/ files are not in numeric order');
    assert.ok(page.styles.indexOf(own[0]) > page.styles.indexOf(base[base.length - 1]), 'the sidebar files must come last');
    for (const f of files) {
        const css = fs.readFileSync(path.join(sidebarDir, f), 'utf8');
        const idx = css.indexOf('@import');
        if (idx !== -1) assert.equal(idx, 0, `${f}: the @import must be at the very start of the file`);
        for (const m of css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)) {
            if (/^(https?:|data:|#)/.test(m[1])) continue;
            assert.ok(fs.existsSync(path.join(sidebarDir, m[1])), `${f}: broken url(${m[1]})`);
        }
    }
});
