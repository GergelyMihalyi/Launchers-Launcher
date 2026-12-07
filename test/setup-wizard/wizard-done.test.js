'use strict';

// renderer/setup-wizard/wizard-done.js — the "Done" step's check (`wizCheckSummary`), the batch install's outcome (`wizInstallOutcome`) +
// the purpose of every required system command.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { wizCheckSummary, wizInstallOutcome, WIZ_CMD_PURPOSE } = requireRenderer('setup-wizard/wizard-done.js');
const { REQUIRED_COMMANDS } = require('../../lib/host-deps/selftest.js');

test('wizCheckSummary — the selected but not installed launchers + the missing commands (D5)', () => {
    const choices = {
        catalog: [
            { id: 'steam', name: 'Steam', installed: true },
            { id: 'retroarch', name: 'RetroArch', installed: false, flathubId: 'org.libretro.RetroArch' },
            { id: 'heroic', name: 'Heroic', installed: false, flathubId: 'com.heroicgameslauncher.hgl' },
            { id: 'appimage-only', name: 'AppImage', installed: false },
            { id: 'lutris', name: 'Lutris', installed: null },
        ],
        selftest: [{ cmd: 'pactl', ok: true }, { cmd: 'kscreen-doctor', ok: false }],
    };
    const res = wizCheckSummary(choices, { addLaunchers: ['steam', 'retroarch', 'lutris', 'appimage-only'] });
    assert.deepEqual(res.notInstalled, ['RetroArch', 'AppImage'], 'the unselected Heroic and the unknown Lutris do not signal');
    assert.deepEqual(res.installable, ['retroarch'], 'only a Flathub one can be installed with □');
    assert.deepEqual(res.missingCommands, ['kscreen-doctor']);
    assert.equal(res.checked, true);
    assert.deepEqual(wizCheckSummary(undefined, undefined), { notInstalled: [], installable: [], missingCommands: [], checked: false });
});

test('WIZ_CMD_PURPOSE — there is an explanation for every required system command (lib/host-deps/selftest.js)', () => {
    for (const cmd of REQUIRED_COMMANDS) assert.ok(WIZ_CMD_PURPOSE[cmd], `missing: ${cmd}`);
});

test('wizInstallOutcome — the installed names + the failed ones grouped by reason (some get installed even when others fail)', () => {
    const catalog = [{ id: 'dolphin', name: 'Dolphin' }, { id: 'pcsx2', name: 'PCSX2' }, { id: 'cemu', name: 'Cemu' }, { id: 'ryujinx', name: 'Ryujinx' }];
    const out = wizInstallOutcome({
        ok: false, ids: ['dolphin', 'pcsx2', 'cemu', 'ryujinx'], installed: ['dolphin'],
        failed: [
            { id: 'pcsx2', errorKey: 'err.installNotFound', error: 'Nothing matches' },
            { id: 'cemu', errorKey: 'err.installNetwork', error: 'Could not resolve host' },
            { id: 'ryujinx', errorKey: 'err.installNetwork', error: 'Could not resolve host' },
        ],
    }, catalog);
    assert.deepEqual(out.installed, ['Dolphin']);
    assert.deepEqual(out.failed, [
        { names: ['PCSX2'], errorKey: 'err.installNotFound', params: { error: 'Nothing matches' } },
        { names: ['Cemu', 'Ryujinx'], errorKey: 'err.installNetwork', params: { error: 'Could not resolve host' } },
    ]);
    // success: nothing failed
    assert.deepEqual(wizInstallOutcome({ ok: true, ids: ['dolphin'], installed: ['dolphin'], failed: [] }, catalog),
        { installed: ['Dolphin'], failed: [] });
});

test('wizInstallOutcome — a failure without a per-app list (another install running): every requested one, with the top-level reason', () => {
    const out = wizInstallOutcome({ ok: false, ids: ['dolphin', 'x'], errorKey: 'err.installBusy', error: 'busy' }, [{ id: 'dolphin', name: 'Dolphin' }]);
    assert.deepEqual(out, { installed: [], failed: [{ names: ['Dolphin', 'x'], errorKey: 'err.installBusy', params: { error: 'busy' } }] });
    // no key at all (an unknown catalog entry): the raw text as err.installFailed
    assert.deepEqual(wizInstallOutcome({ ok: false, ids: ['x'], error: 'unknown catalog entry' }, []).failed,
        [{ names: ['x'], errorKey: 'err.installFailed', params: { error: 'unknown catalog entry' } }]);
});
