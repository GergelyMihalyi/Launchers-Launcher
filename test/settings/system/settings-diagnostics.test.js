'use strict';

// renderer/settings/system/settings-diagnostics.js — mapping the result of installing missing system
// packages (`hostInstallToast`) and of the bug-report package (`bugReportToast`) to a toast.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../../helpers/renderer-env.js');

const { hostInstallToast, bugReportToast } = requireRenderer('settings/system/settings-diagnostics.js');

test('hostInstallToast — success / nothing was missing', () => {
    assert.deepEqual(hostInstallToast({ ok: true, packages: ['a', 'b'] }),
        { key: 'toast.hostInstallOk', params: { list: 'a, b' }, isError: false });
    assert.deepEqual(hostInstallToast({ ok: true, error: 'nothing-missing' }),
        { key: 'toast.hostInstallNothing', params: {}, isError: false });
});

test('hostInstallToast — errors: with the commands still missing', () => {
    assert.deepEqual(hostInstallToast({ ok: false, error: 'install-failed', missingAfter: ['pactl', 'git'] }),
        { key: 'toast.hostInstallFailed', params: { list: 'pactl, git' }, isError: true });
    assert.equal(hostInstallToast({ ok: false, error: 'unknown-distro', missingAfter: ['x'] }).key, 'toast.hostInstallUnknownDistro');
    assert.equal(hostInstallToast({ ok: false, error: 'no-installer' }).key, 'toast.hostInstallNoInstaller');
    assert.equal(hostInstallToast(null).isError, true, 'IPC error (null) is an error toast too');
});

test('bugReportToast — saved: the file in the toast; failed / IPC error: an error toast', () => {
    assert.deepEqual(bugReportToast({ ok: true, file: '/home/u/x.zip', bytes: 1 }),
        { key: 'toast.bugReportSaved', params: { file: '/home/u/x.zip' }, isError: false });
    assert.equal(bugReportToast({ ok: false, error: 'EACCES' }).key, 'toast.bugReportFailed');
    assert.equal(bugReportToast(null).isError, true);
});
