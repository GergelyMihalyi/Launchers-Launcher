'use strict';

// renderer/home/card-menu-stay-open.js — the launcher menu's "Keep open after the game closes" row: only for a launcher games are
// played through that may outlive its game (RecompLauncher), its state from the `launcherStayOpen` pref, ✕ toggles it.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer, stubLauncher } = require('../helpers/renderer-env.js');

const stayOpen = requireRenderer('home/card-menu-stay-open.js');
const rows = requireRenderer('home/card-menu-rows.js');
const cardMenu = requireRenderer('home/card-menu.js');
const state = requireRenderer('state.js');

const RECOMP = { id: 'recomplauncher', name: 'RecompLauncher', custom: true };
const RYUJINX = { id: 'ryujinx', name: 'Ryujinx', custom: true };
const flush = () => new Promise((r) => setImmediate(r));

test('a launcher that does not outlive its game has no row', () => {
    assert.equal(stayOpen.cardMenuStayOpenRow('ryujinx'), null);
    assert.equal(stayOpen.cardMenuStayOpenRow('heroic'), null);
});

test('RecompLauncher: the row says "no" by default, the settings page lists it; the pref push turns it to "yes"', () => {
    stayOpen.onLauncherStayOpenPref({ recomplauncher: false }, true);
    assert.equal(stayOpen.cardMenuStayOpenRow('recomplauncher').id, 'stayOpen');
    assert.match(stayOpen.cardMenuStayOpenRow('recomplauncher').label, /: no$|: nem$/);
    state.setLaunchers([RECOMP, RYUJINX]);
    cardMenu.setCardMenuLauncherId('recomplauncher');
    assert.ok(rows.cardMenuRootRows().some((r) => r.id === 'stayOpen'));
    cardMenu.setCardMenuLauncherId('ryujinx');
    assert.ok(!rows.cardMenuRootRows().some((r) => r.id === 'stayOpen'));
    stayOpen.onLauncherStayOpenPref({ recomplauncher: true }, true);
    assert.match(stayOpen.cardMenuStayOpenRow('recomplauncher').label, /: yes$|: igen$/);
});

test('✕ on the row writes the flipped value of that launcher only; the menu opening reads the pref', async () => {
    const sets = [];
    const gets = [];
    globalThis.launcher = stubLauncher({
        setPref: (key, value) => { sets.push([key, value]); },
        getPref: async (key) => { gets.push(key); return { recomplauncher: true }; },
    });
    stayOpen.onLauncherStayOpenPref({ recomplauncher: false }, true);
    state.setLaunchers([RECOMP]);
    cardMenu.setCardMenuLauncherId('recomplauncher');
    rows.selectCardMenuRow(null, { id: 'stayOpen' });
    assert.deepEqual(sets, [['launcherStayOpen', { recomplauncher: true }]]);
    stayOpen.loadCardMenuStayOpen('ryujinx');
    assert.deepEqual(gets, [], 'not asked for a launcher without the row');
    stayOpen.loadCardMenuStayOpen('recomplauncher');
    await flush();
    assert.deepEqual(gets, ['launcherStayOpen']);
    assert.match(stayOpen.cardMenuStayOpenRow('recomplauncher').label, /: yes$|: igen$/);
});
