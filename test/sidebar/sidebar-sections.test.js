'use strict';

// renderer/sidebar/sidebar-sections.js — the user-made section popup against the real modules: the keyboard that drops a nameless new
// section hands the still held pad over to home, Delete is armed (the first ✕ arms, the second deletes), and deleting a Programs section
// keeps main's `launchers-changed` "ORDER SAVED" toast away.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer, stubLauncher } = require('../helpers/renderer-env.js');

const sections = requireRenderer('sidebar/sidebar-sections.js');
const keyboard = requireRenderer('keyboard/keyboard.js');
const cardMenu = requireRenderer('home/card-menu.js');
const state = requireRenderer('state.js');
const { BTN } = requireRenderer('controller/controller-edge.js');

const pad = (...keys) => ({
    connected: true, mapping: 'standard', id: 'pad',
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: keys.includes(i), value: 0 })), axes: [0, 0, 0, 0],
});

function withPad(t, gp) {
    const saved = globalThis.navigator.getGamepads;
    globalThis.navigator.getGamepads = () => [gp];
    t.after(() => { globalThis.navigator.getGamepads = saved; });
}

for (const [name, btn] of [['○', 'circle'], ['Start', 'start']]) {
    test(`a nameless new section's keyboard closed with ${name} — home's edge state sees the held button (no fresh press next frame)`, (t) => {
        sections.sectionPopup.reset();
        keyboard.keyboardPanel.reset();
        const held = pad(BTN[btn]);
        withPad(t, held);
        for (const k of state.HOME_EDGE_KEYS) state.buttonStates[k] = false;
        sections.startSectionCreate();
        assert.equal(keyboard.keyboardPanel.isOpen(), true);
        keyboard.handleKeyboardInput(pad()); // the opening ✕ released
        keyboard.handleKeyboardInput(held);
        assert.equal(keyboard.keyboardPanel.isOpen(), false);
        assert.equal(sections.sectionPopup.isOpen(), false);
        assert.equal(state.buttonStates[btn], true);
    });
}

function openExisting(t, id, launcher) {
    sections.sectionPopup.reset();
    keyboard.keyboardPanel.reset();
    withPad(t, pad());
    state.setCustomSections([{ id, name: 'Mine', icon: 'star' }]);
    globalThis.launcher = stubLauncher(launcher);
    sections.openSectionManage(id);
    sections.secPopup.focus = sections.sectionFormRows().indexOf('delete');
    sections.handleSectionPopupInput(pad()); // the opening □ released
}

test('Delete — the first ✕ only arms, the second deletes the section; it disarms on its own after the arm time', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const removed = [];
    openExisting(t, 'section-a', { removeCustomSection: (id) => { removed.push(id); return new Promise(() => {}); } });
    sections.handleSectionPopupInput(pad(BTN.cross));
    sections.handleSectionPopupInput(pad());
    assert.deepEqual(removed, []);
    assert.match(String(globalThis.document.getElementById('sbSectionContent').innerHTML), /armed/);
    t.mock.timers.tick(3000);
    assert.doesNotMatch(String(globalThis.document.getElementById('sbSectionContent').innerHTML), /armed/);
    sections.handleSectionPopupInput(pad(BTN.cross)); // armed again
    sections.handleSectionPopupInput(pad());
    sections.handleSectionPopupInput(pad(BTN.cross));
    assert.deepEqual(removed, ['section-a']);
    assert.equal(sections.sectionPopup.isOpen(), false);
    cardMenu.setSuppressLaunchersToast(false);
});

test('deleting a Programs section mutes the generic launchers-changed toast; a failed delete lifts the mute', async (t) => {
    let answer;
    openExisting(t, 'section-b', { removeCustomSection: () => new Promise((res) => { answer = res; }) });
    for (const p of [pad(BTN.cross), pad(), pad(BTN.cross)]) sections.handleSectionPopupInput(p);
    assert.equal(cardMenu.suppressLaunchersToast, true);
    answer({ ok: false });
    await new Promise((r) => setImmediate(r));
    assert.equal(cardMenu.suppressLaunchersToast, false);
});
