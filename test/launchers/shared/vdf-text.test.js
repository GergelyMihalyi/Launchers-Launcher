'use strict';

// lib/launchers/shared/vdf-text.js — Valve's text KeyValues.

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseVdf, vdfGet } = require('../../../lib/launchers/shared/vdf-text.js');

test('parseVdf — nested blocks, escapes, comments, bare words, conditions', () => {
    const text = `
"Root" // a comment
{
    "apps"
    {
        "620"
        {
            "LaunchOptions"  "PROTON_LOG=1 \\"q\\" %command%"
            "Path" "C:\\\\x"
        }
    }
    bare  value [$WIN32]
    "brace" "{"
}`;
    const v = parseVdf(text);
    assert.equal(v.Root.apps['620'].LaunchOptions, 'PROTON_LOG=1 "q" %command%');
    assert.equal(v.Root.apps['620'].Path, 'C:\\x');
    assert.equal(v.Root.bare, 'value');
    assert.equal(v.Root.brace, '{');
});

test('parseVdf — a truncated file gives what was read; junk never throws', () => {
    assert.deepEqual(parseVdf('"a" { "b" "1" "c" {'), { a: { b: '1', c: {} } });
    assert.deepEqual(parseVdf(''), {});
    assert.deepEqual(parseVdf(null), {});
});

test('vdfGet — case-insensitive path; missing → undefined', () => {
    const v = parseVdf('"UserLocalConfigStore" { "Software" { "valve" { "Steam" { "Apps" { "1" { "x" "y" } } } } } }');
    assert.equal(vdfGet(v, 'userlocalconfigstore', 'Software', 'Valve', 'steam', 'apps', '1', 'X'), 'y');
    assert.equal(vdfGet(v, 'nope', 'x'), undefined);
    assert.equal(vdfGet('str', 'x'), undefined);
});
