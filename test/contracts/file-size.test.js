'use strict';

// Size ceiling of the source files — so a file is built in the right structure from the start, instead of being split up later
// (user decisions 2026-12-02 and 2026-12-08). A JS file may have at most JS_MAX_LINES lines, a stylesheet CSS_MAX_LINES — with NO
// exceptions: every file was split under them on 2026-12-08, and an entry for a file that "cannot" be split is never added. When a change
// would push a file over it, the new code belongs in a new file (a new sub-domain / a table row / the pure logic pulled out — the "File size
// and responsibility" rules in docs/dev/architecture.md), not in a raised number. Its pair, `file-growth.test.js`, stops a big file from
// growing a lot in one commit, so the new file is written as one from the start. Exempt: the i18n tables (data only), the tests.

const test = require('node:test');
const assert = require('node:assert/strict');
const { sourceFiles, readRepoFile } = require('../helpers/source-tree.js');
const JS_MAX_LINES = 300;
const CSS_MAX_LINES = 400;

const EXEMPT = new Set(['renderer/i18n/i18n-hu.js', 'renderer/i18n/i18n-en.js']);

const files = sourceFiles('js', 'css').filter((f) => !EXEMPT.has(f));

// = `wc -l` (the final newline does not start a line).
const lineCount = (rel) => readRepoFile(rel).replace(/\n$/, '').split('\n').length;
const capOf = (rel) => (rel.endsWith('.css') ? CSS_MAX_LINES : JS_MAX_LINES);

test(`every source file stays under its ceiling (JS ${JS_MAX_LINES}, CSS ${CSS_MAX_LINES} lines; no exceptions)`, () => {
    const over = [];
    for (const rel of files) {
        const n = lineCount(rel);
        if (n > capOf(rel)) over.push(`${rel}: ${n} lines (ceiling ${capOf(rel)})`);
    }
    assert.deepEqual(over, [], 'too big — put the new code into a new file (a sub-domain / a table row / the pure logic pulled out), '
        + 'see "File size and responsibility" in docs/dev/architecture.md:\n  ' + over.join('\n  '));
});
