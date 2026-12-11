'use strict';

// renderer/settings/system/settings-diagnostics-sections.js — the spawn-count row (`execStatsSummary`); the installed-copies rows
// (`installedCopiesRows`).

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../../helpers/renderer-env.js');

const { execStatsSummary, installedCopiesRows } = requireRenderer('settings/system/settings-diagnostics-sections.js');
const { setActiveLanguage } = requireRenderer('i18n/i18n.js');

test('execStatsSummary — the rate per minute since start and the three most spawned commands', () => {
    const commands = [{ cmd: 'ps', count: 450 }, { cmd: 'flatpak ps', count: 450 }, { cmd: 'bluetoothctl info', count: 60 }, { cmd: 'pactl list', count: 5 }];
    assert.deepEqual(execStatsSummary({ total: 965, elapsedMs: 30 * 60000, commands }), { rate: '32', top: 'ps, flatpak ps, bluetoothctl info' });
    assert.deepEqual(execStatsSummary({ total: 25, elapsedMs: 10 * 60000, commands: [{ cmd: 'ps', count: 25 }] }), { rate: '2.5', top: 'ps' });
    // the first minute is not extrapolated; nothing spawned yet
    assert.deepEqual(execStatsSummary({ total: 30, elapsedMs: 5000, commands: [] }), { rate: '30', top: '–' });
    assert.equal(execStatsSummary(undefined), null, 'an older main without the field: no row');
    assert.equal(execStatsSummary({}), null);
});

test('installedCopiesRows — up to date / not installed (neutral) / unknown: one plain row; an older main: none', () => {
    setActiveLanguage('en');
    assert.deepEqual(installedCopiesRows({ state: 'up-to-date', copies: [], fixes: [] }), [{ text: 'Installed copies', tag: 'UP TO DATE' }]);
    assert.deepEqual(installedCopiesRows({ state: 'not-installed', copies: [], fixes: [] }), [{ text: 'Installed copies', tag: 'NOT INSTALLED' }]);
    assert.deepEqual(installedCopiesRows({ state: 'unknown', copies: [], fixes: [] }), [{ text: 'Installed copies', tag: 'UNKNOWN' }]);
    assert.deepEqual(installedCopiesRows(undefined), []);
    setActiveLanguage('hu');
});

test('installedCopiesRows — differs: a warning naming them, then one row per fix command', () => {
    setActiveLanguage('en');
    const rows = installedCopiesRows({
        state: 'differs',
        copies: [
            { id: 'watcher-script', status: 'differs' }, { id: 'watcher-unit', status: 'differs' },
            { id: 'bt-trigger-unit', status: 'same' }, { id: 'desktop-entry', status: 'missing' },
        ],
        fixes: [
            { ids: ['watcher-script'], cmd: 'sudo cp ~/ll/bin/launchers-launcher-watcher.sh /usr/local/bin/' },
            { ids: ['watcher-unit'], cmd: '~/ll/install.sh' },
        ],
    });
    assert.deepEqual(rows, [
        { text: 'Installed copies', tag: 'DIFFERS: watcher script, watcher unit', warn: true },
        { text: 'watcher script — to update: sudo cp ~/ll/bin/launchers-launcher-watcher.sh /usr/local/bin/' },
        { text: 'watcher unit — to update: ~/ll/install.sh' },
    ]);
    setActiveLanguage('hu');
    assert.equal(installedCopiesRows({ state: 'differs', copies: [{ id: 'desktop-entry', status: 'differs' }], fixes: [] })[0].tag,
        'ELTÉR: menüikon (.desktop)');
});
