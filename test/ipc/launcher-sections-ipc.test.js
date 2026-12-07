'use strict';

// lib/ipc/launcher-sections-ipc.js — a launcher's category + the user-made menu sections (`customSections`).

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLauncherSectionsHandlers, registerLauncherSectionsIpc } = require('../../lib/ipc/launcher-sections-ipc.js');
const { fakeDeps } = require('../helpers/launcher-list-deps.js');
const { fakeIpcMain } = require('../helpers/ipc.js');

test('setLauncherCategory — a different choice is stored, the catalog default is not; an unknown category / id is rejected', () => {
    const dolphin = { id: 'dolphin', name: 'Dolphin', cmd: 'flatpak', args: ['run', 'org.DolphinEmu.dolphin-emu'] };
    const deps = fakeDeps();
    deps.launcherCatalog = [...deps.launcherCatalog, { ...dolphin, category: 'emulator' }];
    deps.launchersLib.writeCustomLaunchers([dolphin]);
    deps.reloadLaunchers();
    const h = createLauncherSectionsHandlers(deps);
    h.setLauncherCategory({ id: 'dolphin', category: 'media' });
    assert.deepEqual(deps.config.get('launcherCategories', {}), { dolphin: 'media' });
    assert.equal(deps.sent.pop().channel, 'launchers-changed');
    h.setLauncherCategory({ id: 'dolphin', category: 'emulator' }); // = the catalog default → dropped from the map
    assert.deepEqual(deps.config.get('launcherCategories', {}), {});
    const before = deps.sent.length;
    h.setLauncherCategory({ id: 'dolphin', category: 'section-nope' });
    h.setLauncherCategory({ id: 'nope', category: 'media' });
    assert.equal(deps.sent.length, before);
});

test('custom sections — create / rename / validate / delete (its launchers go back to the default)', () => {
    const deps = fakeDeps();
    deps.launchersLib.writeCustomLaunchers([{ id: 'steam', name: 'Steam', cmd: 'steam', args: [] }]);
    deps.reloadLaunchers();
    const h = createLauncherSectionsHandlers(deps);
    assert.equal(h.saveCustomSection({ name: '   ' }).ok, false);
    const made = h.saveCustomSection({ name: ' Retró ', icon: 'nope' });
    assert.ok(made.ok && /^section-/.test(made.id));
    assert.deepEqual(made.sections, [{ id: made.id, name: 'Retró', icon: 'star' }]);
    assert.equal(deps.sent.pop().channel, 'custom-sections-changed');
    const renamed = h.saveCustomSection({ id: made.id, name: 'Klasszikusok', icon: 'heart' });
    assert.deepEqual(renamed.sections, [{ id: made.id, name: 'Klasszikusok', icon: 'heart' }]);
    assert.equal(h.saveCustomSection({ id: 'section-ghost', name: 'x' }).ok, false);
    h.setLauncherCategory({ id: 'steam', category: made.id });
    assert.equal(deps.config.get('launcherCategories', {}).steam, made.id);
    const removed = h.removeCustomSection(made.id);
    assert.ok(removed.ok);
    assert.deepEqual(removed.sections, []);
    assert.deepEqual(deps.config.get('launcherCategories', {}), {});
    assert.equal(h.removeCustomSection(made.id).ok, false);
});

test('registerLauncherSectionsIpc — the four channels; a missing dep throws at startup', () => {
    const ipcMain = fakeIpcMain();
    const deps = fakeDeps();
    registerLauncherSectionsIpc({ ...deps, ipcMain });
    for (const ch of ['set-launcher-category', 'get-custom-sections', 'save-custom-section', 'remove-custom-section']) {
        assert.ok(ipcMain.channels().includes(ch), ch);
    }
    assert.throws(() => createLauncherSectionsHandlers({ ...deps, config: undefined }), /missing deps: config/);
});
