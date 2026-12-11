'use strict';

// Guards the public documentation, docs/dev/. The per-module details live in `docs/dev/**.md`. This test fails if:
//   - an internal docs/dev link (file or #anchor) points nowhere,
//   - a `lib/**/*.js` module is documented nowhere in docs/dev,
//   - the name of the retired planning-log folder shows up anywhere in the repo,
//   - a docs/dev page or #anchor referenced from the code does not exist.
// (The checks of the repo-root CLAUDE.md are in test/contracts/claude-md.test.js — private, CLAUDE.md is not public.)

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT: root, listFiles, readRepoFile } = require('../helpers/source-tree.js');

const docsDir = path.join(root, 'docs', 'dev');

/** Every .md file of docs/dev (absolute paths: the link targets resolve against them). */
const docFiles = listFiles('docs/dev', '.md').map((rel) => path.join(root, rel));
const docText = docFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');

/** GitHub-style anchor slug from a heading. @param {string} h */
function slug(h) {
    return h.trim().toLowerCase().replace(/[`*]/g, '').replace(/[^\w\s-]/gu, '').replace(/ /g, '-');
}

test('the internal links of docs/dev/ (file + #anchor) are valid', () => {
    const anchors = new Map(docFiles.map((f) => [f, new Set(
        fs.readFileSync(f, 'utf8').split('\n').map((l) => l.match(/^#{1,6}\s+(.*)/)).filter(Boolean).map((m) => slug(m[1])),
    )]));
    const bad = [];
    for (const f of docFiles) {
        const text = fs.readFileSync(f, 'utf8').replace(/```[\s\S]*?```/g, '');
        for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
            const url = m[1];
            if (/^[a-z]+:/i.test(url)) continue;
            const [rel, frag] = url.split('#');
            const target = rel ? path.normalize(path.join(path.dirname(f), rel)) : f;
            if (!fs.existsSync(target)) { bad.push(`${path.relative(root, f)} → ${url}`); continue; }
            if (frag && target.endsWith('.md') && !(anchors.get(target) || new Set()).has(frag)) {
                bad.push(`${path.relative(root, f)} → ${url} (no such heading)`);
            }
        }
    }
    assert.deepEqual(bad, [], `broken docs/dev link: ${bad.join(' | ')}`);
});

test('every lib/**/*.js module is documented in docs/dev', () => {
    const undocumented = listFiles('lib', '.js')
        .filter((rel) => {
            const base = path.basename(rel);
            return !docText.includes(base);
        });
    assert.deepEqual(undocumented, [], `undocumented module(s): ${undocumented.join(', ')}`);
});

// The private-only notes folder must not be named anywhere in the published source / docs.
test('no reference to the private notes folder outside the private-only files', () => {
    const gone = 'dev' + 'docs';
    // Files that exist only in the private repository (see .public-exclude) and name the folder on purpose.
    const privateOnly = new Set(['.public-exclude', 'tools/publish-public.sh', 'CLAUDE.md', 'test/contracts/review-log.test.js']);
    const hits = listFiles('', /\.(js|json|md|html|css|sh|service|desktop|d\.ts)$|^\./, { skip: [gone], skipBlobs: true })
        .filter((rel) => !privateOnly.has(rel) && readRepoFile(rel).includes(gone));
    assert.deepEqual(hits, [], `file(s) referencing the discontinued folder: ${hits.join(', ')}`);
});

// The `docs/dev/<page>.md[#anchor]` paths referenced in source code (comments/strings) exist, and so does the anchor.
test('the docs/dev pages and #anchors referenced from code comments exist', () => {
    const anchorsOf = (file) => new Set(fs.readFileSync(file, 'utf8').split('\n')
        .map((l) => l.match(/^#{1,6}\s+(.*)/)).filter(Boolean).map((m) => slug(m[1])));
    // docs/ and the images are not code; these two tests name a missing page on purpose
    const skip = ['docs', 'img', 'docs-links.test.js', 'new-emulator.test.js'];
    const bad = [];
    for (const rel of listFiles('', /\.(js|json|html|css|sh|service|desktop|ts)$/, { skip })) {
        for (const m of readRepoFile(rel).matchAll(/docs\/dev\/([\w./-]+?\.md)(?:#([\w-]+))?/g)) {
            const target = path.join(docsDir, m[1]);
            if (!fs.existsSync(target)) { bad.push(`${rel} → ${m[0]}`); continue; }
            if (m[2] && !anchorsOf(target).has(m[2])) bad.push(`${rel} → ${m[0]} (no such heading)`);
        }
    }
    assert.deepEqual(bad, [], `broken docs/dev reference in the code: ${bad.join(' | ')}`);
});
