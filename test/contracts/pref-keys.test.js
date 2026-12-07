'use strict';

// The generic preference channel (get-pref / set-pref / pref-changed): the preload's `PrefKey` union (the renderer typecheck's guard
// against a mistyped key) must list exactly the keys of `PREFS` in lib/prefs.js — the preload is sandboxed and cannot require it, so the two
// lists are kept in step here. Plus: every literal key of a renderer `getPref('…')` / `setPref('…'` / `pref: '…'` call is a real key.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { listJsFiles } = require('../helpers/fs.js');
const { PREFS } = require('../../lib/prefs.js');

const root = path.join(__dirname, '..', '..');
const preload = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');

test('the preload PrefKey union = the keys of prefs.PREFS', () => {
    const m = /@typedef \{([^}]+)\} PrefKey/.exec(preload);
    assert.ok(m, 'no PrefKey typedef in preload.js');
    const union = [...m[1].matchAll(/'([A-Za-z]+)'/g)].map((x) => x[1]).sort();
    assert.deepEqual(union, Object.keys(PREFS).sort());
});

test('every prefs.PREFS entry is a { get, set } pair', () => {
    for (const [key, pref] of Object.entries(PREFS)) {
        assert.equal(typeof pref.get, 'function', key);
        assert.equal(typeof pref.set, 'function', key);
    }
});

test('the literal pref keys used by the renderer exist', () => {
    const dir = path.join(root, 'renderer');
    const bad = [];
    for (const rel of listJsFiles(dir)) {
        const src = fs.readFileSync(path.join(dir, rel), 'utf8');
        for (const m of src.matchAll(/(?:getPref|setPref)\('([^']+)'|\bpref: '([^']+)'/g)) {
            const key = m[1] || m[2];
            if (!Object.hasOwn(PREFS, key)) bad.push(`${rel}: ${key}`);
        }
    }
    assert.deepEqual(bad, []);
});

test('every on/off pref view (createToggleSubview) has its three toasts in both languages: toast.<pref>On / Off / Failed', () => {
    const { I18N_HU } = require('../../renderer/i18n/i18n-hu.js');
    const { I18N_EN } = require('../../renderer/i18n/i18n-en.js');
    const dir = path.join(root, 'renderer');
    const prefs = [];
    for (const rel of listJsFiles(dir)) {
        const src = fs.readFileSync(path.join(dir, rel), 'utf8');
        for (const m of src.matchAll(/createToggleSubview\(\{[^}]*?\bpref: '([^']+)'/g)) prefs.push(m[1]);
    }
    assert.ok(prefs.length >= 6, `only ${prefs.length} toggle views found`);
    for (const p of prefs) {
        for (const suffix of ['On', 'Off', 'Failed']) {
            assert.ok(I18N_HU[`toast.${p}${suffix}`] && I18N_EN[`toast.${p}${suffix}`], `toast.${p}${suffix}`);
        }
    }
});
