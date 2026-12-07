'use strict';

// renderer/games-panel/games-panel-variants.js — the pure helpers of the details view's "Versions" row.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { entryVariants, variantsDetailsActions, variantEntry } = requireRenderer('games-panel/games-panel-variants.js');

const SNES = 'Nintendo - Super Nintendo Entertainment System';
const entry = {
    key: `retroarch:${SNES}:Aladdin (USA)`, name: 'Aladdin (USA)', cover: '/c/us.png', kind: 'retroarch',
    params: { system: SNES, path: '/us.sfc' },
    variants: [
        { label: 'Aladdin (USA)', path: '/us.sfc', cover: '/c/us.png' },
        { label: 'Aladdin (Europe)', path: '/eu.sfc', cover: null },
    ],
};

test('entryVariants / variantsDetailsActions — a row only for a collapsed RetroArch title', () => {
    assert.equal(entryVariants(entry).length, 2);
    assert.deepEqual(variantsDetailsActions(entry, (k, p) => `${k}:${p.n}`), [{ id: 'variants', label: 'games.detailsVariants:2' }]);
    assert.deepEqual(variantsDetailsActions({ ...entry, variants: [entry.variants[0]] }), []);
    assert.deepEqual(variantsDetailsActions({ ...entry, kind: 'pcsx2' }), []);
    assert.deepEqual(variantsDetailsActions(null), []);
});

test('variantEntry — the version gets its own key / name / ROM path / cover, keeps the system and the version list', () => {
    const v = variantEntry(entry, entry.variants[1]);
    assert.equal(v.key, `retroarch:${SNES}:Aladdin (Europe)`);
    assert.equal(v.name, 'Aladdin (Europe)');
    assert.equal(v.cover, null);
    assert.deepEqual(v.params, { system: SNES, path: '/eu.sfc' });
    assert.equal(v.variants, entry.variants);
    assert.equal(entry.params.path, '/us.sfc', 'the original entry is untouched');
});
