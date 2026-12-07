'use strict';

// Size ceiling of the source files — so a file is built in the right structure from the start, instead of being split up later
// (user decision 2026-12-02). A JS file may have at most JS_MAX_LINES lines, a stylesheet CSS_MAX_LINES. When a change would push a file
// over it, the new code belongs in a new file (a new sub-domain / a table row / the pure logic pulled out — the "File size and
// responsibility" rules in docs/dev/architecture.md), not in a raised number.
//
// EXCEPTIONS are the files that were already over the ceiling when the rule came in: each has its OWN ceiling = its size then, and that
// ceiling may ONLY BE LOWERED (a ratchet — it fails when the file shrank well below it, so the number follows it down). They are split when
// the file is touched anyway; once under the general ceiling the entry must go. Exempt: the i18n tables (data only), the tests.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { listJsFiles } = require('../helpers/fs.js');

const root = path.join(__dirname, '..', '..');
const JS_MAX_LINES = 450;
const CSS_MAX_LINES = 600;
// How far below its own ceiling an exception may sit before the test asks to lower the number.
const RATCHET_SLACK = 10;

/** @type {Record<string, { max: number, why: string }>} */
const EXCEPTIONS = {
    'main.js': {
        max: 513,
        why: 'the composition root; it grew back from 1056 to 1511 lines in two days once, its ceiling was the first ratchet (now 513)',
    },
};

const EXEMPT = new Set(['renderer/i18n/i18n-hu.js', 'renderer/i18n/i18n-en.js']);

function listCssFiles(dir, base = '') {
    const out = [];
    for (const name of fs.readdirSync(dir).sort()) {
        const abs = path.join(dir, name);
        const rel = base ? `${base}/${name}` : name;
        if (fs.statSync(abs).isDirectory()) out.push(...listCssFiles(abs, rel));
        else if (name.endsWith('.css')) out.push(rel);
    }
    return out;
}

const files = [
    ...['main.js', 'preload.js', 'bootstrap.js'],
    ...['lib', 'renderer', 'shared', 'bin', 'tools'].flatMap((d) => listJsFiles(path.join(root, d)).map((f) => `${d}/${f}`)),
    ...listCssFiles(path.join(root, 'styles')).map((f) => `styles/${f}`),
].filter((f) => !EXEMPT.has(f));

// = `wc -l` (the final newline does not start a line).
const lineCount = (rel) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\n$/, '').split('\n').length;
const capOf = (rel) => (rel.endsWith('.css') ? CSS_MAX_LINES : JS_MAX_LINES);

test(`every source file stays under its ceiling (JS ${JS_MAX_LINES}, CSS ${CSS_MAX_LINES} lines; exceptions: their own)`, () => {
    const over = [];
    for (const rel of files) {
        const n = lineCount(rel);
        const max = EXCEPTIONS[rel] ? EXCEPTIONS[rel].max : capOf(rel);
        if (n > max) over.push(`${rel}: ${n} lines (ceiling ${max})`);
    }
    assert.deepEqual(over, [], 'too big — put the new code into a new file (a sub-domain / a table row / the pure logic pulled out), '
        + 'see "File size and responsibility" in docs/dev/architecture.md:\n  ' + over.join('\n  '));
});

test('the exceptions are a ratchet: they exist, are still over the general ceiling, and their ceiling follows the file down', () => {
    const bad = [];
    for (const [rel, { max, why }] of Object.entries(EXCEPTIONS)) {
        if (!files.includes(rel)) { bad.push(`${rel}: no such file — remove the entry`); continue; }
        if (!why) bad.push(`${rel}: no reason given`);
        const n = lineCount(rel);
        if (n <= capOf(rel)) bad.push(`${rel}: ${n} lines, under the general ceiling — remove the entry`);
        else if (n < max - RATCHET_SLACK) bad.push(`${rel}: ${n} lines — lower its ceiling from ${max} to ${n}`);
    }
    assert.deepEqual(bad, []);
});
