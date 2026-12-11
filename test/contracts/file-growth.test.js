'use strict';

// Growth guard of the source files (user decision 2026-12-08): a file that is already over GROWTH_FLOOR lines may grow by at most
// MAX_GROWTH lines in one commit — new code past that belongs in a NEW file (a sub-domain / a table row / the pure logic pulled out), written
// that way from the start, not split off later when the file hits the ceiling (`file-size.test.js`). It checks what is STAGED: the pre-commit
// hook runs it, and with nothing staged (`npm test`, CI) it checks nothing. Same files as the ceiling (the i18n tables and the tests are
// exempt); a new or renamed file is not checked here, only its ceiling. Escape hatch for a real exception (a table that grows by rows):
// `FILE_GROWTH_OK=1 git commit …` — and say why in the commit.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..', '..');
const GROWTH_FLOOR = 200;
const MAX_GROWTH = 40;
const EXEMPT = new Set(['renderer/i18n/i18n-hu.js', 'renderer/i18n/i18n-en.js']);

const inScope = (rel) => !EXEMPT.has(rel) && (
    ['main.js', 'preload.js', 'bootstrap.js'].includes(rel)
    || (/^(lib|renderer|shared|bin|tools)\//.test(rel) && rel.endsWith('.js'))
    || (rel.startsWith('styles/') && rel.endsWith('.css')));

function git(args) {
    const res = spawnSync('git', args, { cwd: root, encoding: 'utf8', timeout: 10000, maxBuffer: 64 * 1024 * 1024 });
    return res.status === 0 ? res.stdout : null;
}

// = `wc -l` (the final newline does not start a line), as in file-size.test.js.
const lineCount = (text) => text.replace(/\n$/, '').split('\n').length;

test(`a staged file over ${GROWTH_FLOOR} lines grows by at most ${MAX_GROWTH} lines in one commit`, (t) => {
    if (process.env.FILE_GROWTH_OK === '1') { t.skip('FILE_GROWTH_OK=1'); return; }
    // Modified files only; --no-renames: a moved file shows as deleted + added, and an added file has no "before".
    const numstat = git(['diff', '--cached', '--numstat', '--no-renames', '--diff-filter=M']);
    if (numstat === null) { t.skip('not a git checkout'); return; }
    const over = [];
    for (const line of numstat.split('\n').filter(Boolean)) {
        const [added, deleted, rel] = line.split('\t');
        if (added === '-' || !inScope(rel)) continue; // binary / out of scope
        const growth = Number(added) - Number(deleted);
        if (growth <= MAX_GROWTH) continue;
        const staged = git(['show', `:${rel}`]);
        if (staged === null) continue;
        const n = lineCount(staged);
        if (n > GROWTH_FLOOR) over.push(`${rel}: +${growth} lines, now ${n}`);
    }
    assert.deepEqual(over, [], `grew too much in one commit — put the new code into a new file (a sub-domain / a table row / the pure `
        + `logic pulled out), see "File size and responsibility" in docs/dev/architecture.md; a real exception: FILE_GROWTH_OK=1 `
        + `git commit …\n  ${over.join('\n  ')}`);
});
