'use strict';

// lib/launcher-list/launcher-trash.js — a launcher removal with its undo window: the entry, its order slot and its custom ROM sources
// come back together; the imported icon is deleted only when the trash empties.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLauncherTrash } = require('../../lib/launcher-list/launcher-trash.js');

function make({ undoMs = 5000 } = {}) {
    const disk = {
        launchers: [{ id: 'a', icon: 'file:///icons/a.png' }, { id: 'b', icon: 'b.svg' }, { id: 'c', icon: 'c.svg' }],
        order: ['c', 'a', 'b'],
        config: { customGameSources: [{ launcherId: 'a', dir: '/roms/a' }, { launcherId: 'b', dir: '/roms/b' }] },
    };
    const removedIcons = [];
    const lines = [];
    const trash = createLauncherTrash({
        launchersLib: {
            readCustomLaunchers: () => disk.launchers,
            writeCustomLaunchers: (list) => { disk.launchers = list; },
            readLauncherOrder: () => disk.order,
            writeLauncherOrder: (order) => { disk.order = order; },
        },
        config: { get: (k, d) => (k in disk.config ? disk.config[k] : d), set: (k, v) => { disk.config[k] = v; } },
        appIcons: { removeUserIcon: (icon) => removedIcons.push(icon) },
        log: (m) => lines.push(m),
        undoMs,
    });
    return { trash, disk, removedIcons, lines };
}

test('remove + restore — the entry, its place in the order and its custom ROM source come back; the icon is kept', () => {
    const { trash, disk, removedIcons, lines } = make();
    trash.remove('a');
    assert.deepEqual(disk.launchers.map((l) => l.id), ['b', 'c']);
    assert.deepEqual(disk.order, ['c', 'b']);
    assert.deepEqual(disk.config.customGameSources, [{ launcherId: 'b', dir: '/roms/b' }]);
    assert.equal(trash.restore('a'), true);
    assert.deepEqual(disk.order, ['c', 'a', 'b']);
    assert.ok(disk.launchers.some((l) => l.id === 'a'));
    assert.deepEqual(disk.config.customGameSources.map((s) => s.launcherId).sort(), ['a', 'b']);
    assert.deepEqual(removedIcons, []);
    assert.deepEqual(lines, ['launcher removed: a', 'launcher restored: a']);
});

test('restore — only the last removal: a newer one finalizes the earlier (its icon deleted); an unknown id → false', () => {
    const { trash, removedIcons } = make();
    trash.remove('a');
    trash.remove('b');
    assert.deepEqual(removedIcons, ['file:///icons/a.png'], 'the earlier removal is final');
    assert.equal(trash.restore('a'), false);
    assert.equal(trash.restore('nope'), false);
    assert.equal(trash.restore('b'), true);
    assert.equal(trash.restore('b'), false, 'the trash is empty again');
    trash.purge();
});

test('the window expires → the icon is deleted, unless a re-added launcher uses it; a missing id is no removal', async () => {
    const { trash, disk, removedIcons, lines } = make({ undoMs: 5 });
    trash.remove('missing');
    assert.deepEqual(lines, [], 'nothing went to the trash');
    trash.remove('b');
    disk.launchers.push({ id: 'b2', icon: 'b.svg' }); // re-added with the same icon meanwhile
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(removedIcons, []);
    assert.equal(trash.restore('b'), false);
    trash.remove('c');
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(removedIcons, ['c.svg']);
});
