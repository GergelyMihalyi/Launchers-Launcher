'use strict';

// .githooks/ — the hooks print the failing tests' names (`run_tests` output grepped for TAP `not ok` lines). Node >= 24 prints the
// spec report even into a pipe, so without `--test-reporter=tap` a refused commit showed an empty "details:" block.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { tmpDir } = require('../helpers/fs.js');

const root = path.join(__dirname, '..', '..');

test('run_tests output carries the TAP line of a failing test (what the hooks grep)', () => {
    const dir = tmpDir('gl-hooks-');
    const file = path.join(dir, 'fails.test.js');
    fs.writeFileSync(file, "require('node:test')('the failing one', () => { throw new Error('nope'); });\n");
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT; // a nested runner must report like the hook's own, not to this one
    let out = '';
    try {
        execFileSync('bash', ['-c', '. .githooks/lib.sh && run_tests "$1"', 'hook', file], { cwd: root, env, encoding: 'utf8', stdio: 'pipe' });
    } catch (err) {
        out = String(err.stdout || '');
    }
    assert.match(out, /^not ok \d+ - the failing one$/m);
});
