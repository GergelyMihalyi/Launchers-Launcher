'use strict';

// CSP strictness of the entry page (test/helpers/entry-pages.js): no inline <script>, and `script-src` does not ask for
// `'unsafe-inline'` — so injected HTML cannot run a script.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { root, ENTRY_PAGES } = require('../helpers/entry-pages.js');

for (const page of ENTRY_PAGES) {
    // HTML comments removed (the word "<script>" may appear in comments).
    const { markup } = page;

    test(`there is no inline <script> in ${page.file} (only <script src>)`, () => {
        const inline = [...markup.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/g)]
            .filter((m) => !/\ssrc\s*=/.test(m[1] || '') || m[2].trim());
        assert.deepStrictEqual(inline.map((m) => m[0].slice(0, 60)), []);
    });

    test(`${page.file}: the CSP script-src contains neither unsafe-inline nor unsafe-eval`, () => {
        const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(markup);
        assert.ok(csp, 'no CSP <meta>');
        const scriptSrc = csp[1].split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src'));
        assert.ok(scriptSrc, 'no script-src directive');
        assert.ok(!/unsafe-(inline|eval)/.test(scriptSrc), `script-src: ${scriptSrc}`);
    });

    // Offline kiosk: nothing is loaded from the network (a web font once made the button glyphs differ with / without a network).
    test(`${page.file}: the CSP admits no external origin, no stylesheet loads anything over the network`, () => {
        const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(markup);
        assert.ok(csp, 'no CSP <meta>');
        assert.deepStrictEqual(csp[1].match(/\b(https?|wss?):\/\/\S+/g) || [], []);
        const remote = [];
        for (const rel of page.styles) {
            const css = fs.readFileSync(path.join(root, rel), 'utf8');
            for (const m of css.matchAll(/(?:@import\s+(?:url\()?|url\()\s*['"]?((?:https?:)?\/\/[^'")\s]+)/g)) remote.push(`${rel}: ${m[1]}`);
        }
        assert.deepStrictEqual(remote, []);
    });

    test(`${page.file}: the boot scripts are under renderer/boot/ and exist`, () => {
        for (const rel of page.boots) assert.ok(fs.existsSync(path.join(root, rel)), `missing: ${rel}`);
    });
}

test('index.html has its boot script (the startup splash)', () => {
    assert.deepEqual(ENTRY_PAGES[0].boots, ['renderer/boot/boot-splash.js']);
});
