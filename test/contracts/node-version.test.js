'use strict';

// The supported Node major is ONE number: package.json `engines.node`. The places that name it must follow it — the CI's
// setup-node, the `@types/node` major (a newer one would admit APIs the floor lacks, an older one hides real ones); install.sh and the
// git hooks read engines themselves (install.sh: test/contracts/install-sh.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const major = (/^>=\s*(\d+)(?:\.\d+)*$/.exec(pkg.engines.node) || [])[1];

test('engines.node is a plain ">=N[.x.y]" floor (install.sh and .githooks/lib.sh parse it with sed)', () => {
    assert.ok(major, `engines.node: ${pkg.engines.node}`);
});

test('the CI runs every job on the engines major', () => {
    const ci = fs.readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
    const versions = [...ci.matchAll(/node-version:\s*['"]?([\d.x]+)/g)].map((m) => m[1]);
    assert.ok(versions.length > 0, 'no setup-node in ci.yml');
    for (const v of versions) assert.equal(v.split('.')[0], major, `ci.yml node-version ${v}`);
});

test('@types/node follows the engines major', () => {
    assert.match(pkg.devDependencies['@types/node'], new RegExp(`^\\^${major}(\\.|$)`));
});

test('the git hooks take the floor from package.json, not a number of their own', () => {
    const lib = fs.readFileSync(path.join(root, '.githooks', 'lib.sh'), 'utf8');
    assert.match(lib, /node_major_required\(\)/);
    assert.doesNotMatch(lib, /-ge\s+2\d\b/, 'a hard-coded major in pick_node');
});
