'use strict';

// renderer/settings/launchers/settings-launchers.js — the catalog order shared by Settings → Launchers and the setup wizard.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../../helpers/renderer-env.js');
const { sortLauncherCatalog } = requireRenderer('settings/launchers/settings-launchers.js');

test('sortLauncherCatalog — common first, then the installed ones (whichever variant), then by name; a new array', () => {
    const catalog = [
        { id: 'zz', name: 'Zeta', installed: false },
        { id: 'ln', name: 'Lutris', installed: 'native' },
        { id: 'st', name: 'Steam', common: true, installed: false },
        { id: 'ab', name: 'Alpha', installed: false },
        { id: 'bo', name: 'Bottles', installed: 'both' },
        { id: 'he', name: 'Heroic', common: true, installed: 'flatpak' },
    ];
    const sorted = sortLauncherCatalog(catalog);
    assert.deepEqual(sorted.map((c) => c.id), ['he', 'st', 'bo', 'ln', 'ab', 'zz']);
    assert.notEqual(sorted, catalog);
    assert.equal(catalog[0].id, 'zz', 'the input is not reordered');
});

test('sortLauncherCatalog — a missing / broken answer is an empty list', () => {
    assert.deepEqual(sortLauncherCatalog(null), []);
    assert.deepEqual(sortLauncherCatalog(undefined), []);
});
