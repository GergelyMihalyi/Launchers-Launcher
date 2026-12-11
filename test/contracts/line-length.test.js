'use strict';

// Line-length ceiling of the source files — the pair of `file-size.test.js`: a line-count cap alone would push code sideways into ever
// longer lines (a 300-character import, a whole HTML row in one template, a comment paragraph on one line). A line may have at most
// MAX_LINE characters; past that, wrap it (a multi-line import, a part of a template pulled into a const, a regex built from `.source`
// pieces, a comment reflowed). Exempt: a line carrying a DATA blob that has no natural break (inline SVG markup, a data: URI, a
// `unicode-range` list), the i18n tables (data only), the tests.

const test = require('node:test');
const assert = require('node:assert/strict');
const { sourceFiles, readRepoFile } = require('../helpers/source-tree.js');
const MAX_LINE = 200;

const EXEMPT_FILES = new Set(['renderer/i18n/i18n-hu.js', 'renderer/i18n/i18n-en.js']);
const DATA_LINE = /<svg|data:image\/|unicode-range:/;

const files = sourceFiles('js', 'css', 'sh').filter((f) => !EXEMPT_FILES.has(f));

/** The over-long lines of a source text, as `<line no>: <length>` (data-blob lines skipped). Pure. @param {string} text */
function longLines(text) {
    return text.split('\n').flatMap((line, i) => (line.length > MAX_LINE && !DATA_LINE.test(line) ? [`${i + 1}: ${line.length}`] : []));
}

test(`no source line is longer than ${MAX_LINE} characters (data blobs aside)`, () => {
    const over = files.flatMap((rel) => longLines(readRepoFile(rel)).map((l) => `${rel}:${l}`));
    assert.deepEqual(over, [], 'too long — wrap it (multi-line import, a template part in a const, a reflowed comment):\n  '
        + over.join('\n  '));
});

test('the check sees a long line and lets a data blob through', () => {
    assert.deepEqual(longLines(`ok\n${'x'.repeat(MAX_LINE + 1)}`), [`2: ${MAX_LINE + 1}`]);
    assert.deepEqual(longLines(`const ICON = '<svg viewBox="0 0 24 24">${'p'.repeat(MAX_LINE)}</svg>';`), []);
    assert.ok(files.includes('renderer/main.js') && files.includes('styles/01-base.css') && files.includes('install.sh')
        && files.includes('.githooks/pre-commit'));
});
