'use strict';

// The left stick works in EVERY view, the future ones included: it is folded into the D-pad buttons in ONE place
// (renderer/controller/controller-read.js `foldLeftStick`), so a handler reads a direction only from BTN.up/down/left/right.
// This guards the two ways a new view could lose the stick: reading `gp.axes` itself (its own threshold, no dominant axis, no
// hysteresis), or building a pad with `aggregatePad()` that skips the fold. Background: docs/dev/renderer/input.md#left-stick

const { test } = require('node:test');
const assert = require('node:assert');
const { listFiles, readRepoFile } = require('../helpers/source-tree.js');
const READER = 'renderer/controller/controller-read.js';
// The reading layer: the stick fold (READER) and the raw → standard remap of a pad Chromium left unmapped (its hat is the D-pad, its
// triggers are axes — read once, there, into standard buttons).
const READERS = new Set([READER, 'renderer/controller/pad-mapping.js']);
const files = listFiles('renderer', '.js');
const source = readRepoFile;
// Comment lines do not count (the docs in the headers name these helpers).
const codeLines = (rel) => source(rel).split('\n')
    .map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => !/^\s*(\/\/|\*|\/\*)/.test(line));

test('no renderer file reads a stick axis or its threshold — directions come from the D-pad buttons', () => {
    const bad = [];
    for (const rel of files) {
        if (READERS.has(rel)) continue;
        for (const { line, n } of codeLines(rel)) {
            if (/\.axes\s*\[|\.axes\.at\(|\bAXIS_THRESHOLD\b|\bSTICK_RELEASE\b|\bstickDirection\(/.test(line)) bad.push(`${rel}:${n}: ${line.trim()}`);
        }
    }
    assert.deepEqual(bad, [], 'read gp.buttons[BTN.up/down/left/right] instead — controller-read.js folds the left stick into them');
});

// Deliberately unfolded pads, with the reason. Key: `<file>|<trimmed line>`.
const RAW_PAD_ALLOWLIST = new Set([
    // idle activity (sees the axes itself), the splash gate (a drifting stick must not keep it shut), the launch-cancel input (○ only)
    // — no direction is read from it
    'renderer/gamepad.js|const gpForIdle = aggregatePad(padsNow);',
    // folded — it reuses the idle aggregate when nothing is masked (the same pads), so a frame aggregates once
    'renderer/gamepad.js|const gp = foldLeftStick(masked === padsNow ? gpForIdle : aggregatePad(masked));',
]);

test('a pad is built only through the stick fold (pollGamepad + currentPad)', () => {
    const bad = [];
    for (const rel of files) {
        if (rel === READER) continue;
        for (const { line, n } of codeLines(rel)) {
            if (!/\baggregatePad\(/.test(line) || /\bfoldLeftStick\(aggregatePad\(/.test(line)) continue;
            if (!RAW_PAD_ALLOWLIST.has(`${rel}|${line.trim()}`)) bad.push(`${rel}:${n}: ${line.trim()}`);
        }
    }
    assert.deepEqual(bad, [], 'use currentPad() (or foldLeftStick(aggregatePad(…))) — a bare aggregatePad() has no stick');
});

test('pollGamepad hands every handler the folded pad', () => {
    assert.match(source('renderer/gamepad.js'),
        /const masked = maskChordButtons\(padsNow, psHeldIndices\);\s+const gp = foldLeftStick\(masked === padsNow \? gpForIdle : aggregatePad\(masked\)\);/);
});
