'use strict';

// Every `$('id')` / `document.getElementById('id')` literal in a renderer file must point to an existing element of the entry page that
// loads the file (index.html — test/helpers/entry-pages.js). A typo'd id -> silent `null` -> a runtime "Cannot read properties of null" on the
// kiosk; this test catches it at source level (like ipc-channels.test.js does for IPC channels). The `$` definition in `renderer/util.js`
// itself (`return document.getElementById(id)`) takes a dynamic parameter — it is skipped.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { root, ENTRY_PAGES } = require('../helpers/entry-pages.js');

function idRefs(rel) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''); // exclude quotes in comments
    return [
        ...src.matchAll(/\bgetElementById\(\s*'([^']+)'\s*\)/g),
        ...src.matchAll(/\$\(\s*'([^']+)'\s*\)/g),
    ].map((m) => m[1]);
}

for (const page of ENTRY_PAGES) {
    test(`${page.file} has at least a few ids`, () => {
        assert.ok(page.ids.size >= 10, `only ${page.ids.size} ids in ${page.file}`);
    });

    test(`${page.file}: every $('id') / getElementById('id') literal of the files it loads points to an existing element`, () => {
        const missing = [];
        for (const rel of [...page.scripts, ...page.boots]) {
            for (const id of idRefs(rel)) {
                if (!page.ids.has(id)) missing.push(`${rel}: $('${id}')`);
            }
        }
        assert.deepEqual(missing, [], `unknown DOM id reference(s): ${missing.join(', ')}`);
    });
}
