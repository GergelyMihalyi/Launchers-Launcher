'use strict';

// lib/bug-report/bug-report-config.js — the config whitelist of the bug-report package.

const test = require('node:test');
const assert = require('node:assert/strict');
const { REPORT_KEYS, reportConfig } = require('../../lib/bug-report/bug-report-config.js');
const { KEY_TYPES } = require('../../lib/config/config-key-types.js');

test('every key of the table is a real config key (a rename would silently drop it from the report)', () => {
    const unknown = Object.keys(REPORT_KEYS).filter((k) => !Object.prototype.hasOwnProperty.call(KEY_TYPES, k));
    assert.deepEqual(unknown, []);
});

test('values in full, the personal lists only as counts, the rest only by name', () => {
    const out = reportConfig({
        language: 'hu',
        display: { startupMonitor: 'HDMI-A-1' },
        usage: { a: {}, b: {} },
        favoriteGames: [{ key: 'x' }],
        btDeviceNames: { 'AA:BB:CC:DD:EE:FF': 'Bob' },
        pendingChangelog: '## 1.2',
        _migratedFrom: { files: [] },
        somethingNew: 1,
    });
    assert.deepEqual(out.values, { language: 'hu', display: { startupMonitor: 'HDMI-A-1' } });
    assert.deepEqual(out.counts, { usage: 2, favoriteGames: 1, btDeviceNames: 1 });
    assert.deepEqual(out.omitted, ['pendingChangelog', '_migratedFrom', 'somethingNew']);
});

test('tvMode — the apps to close go in, the shell commands only as a count', () => {
    const out = reportConfig({ tvMode: { closeFlatpak: ['com.foo.Bar'], closeNative: ['firefox'], preCommands: ['ssh x secret', 'y'] } });
    assert.deepEqual(out.values.tvMode, { closeFlatpak: ['com.foo.Bar'], closeNative: ['firefox'], preCommands: 2 });
});

test('a broken value of a reduced key is left out, a missing config is empty', () => {
    assert.deepEqual(reportConfig({ tvMode: 'x' }).omitted, ['tvMode']);
    assert.deepEqual(reportConfig(null), { values: {}, counts: {}, omitted: [] });
});
