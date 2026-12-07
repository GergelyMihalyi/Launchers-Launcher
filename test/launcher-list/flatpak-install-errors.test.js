'use strict';

// lib/launcher-list/flatpak-install-errors.js — the reason of a failed `flatpak install`, from flatpak's own error line (LC_ALL=C).

const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyInstallError } = require('../../lib/launcher-list/flatpak-install-errors.js');

const fail = (out) => classifyInstallError({ code: 1, out });

test('classifyInstallError — no network: retried once, stops the batch', () => {
    for (const line of [
        'error: Unable to load summary from remote flathub: Could not resolve host: dl.flathub.org',
        'error: Failed to install runtime/org.kde.Platform/x86_64/6.8: While pulling runtime/org.kde.Platform/x86_64/6.8 from remote flathub: [7] Couldn\'t connect to server',
        'error: While fetching https://dl.flathub.org/repo/deltas/x: Timeout was reached',
        'error: Error resolving “dl.flathub.org”: Name or service not known',
        'error: Server returned status 503: Service Unavailable',
    ]) {
        const r = fail(line);
        assert.equal(r.errorKey, 'err.installNetwork', line);
        assert.equal(r.retry, true);
        assert.equal(r.stopBatch, true);
    }
});

test('classifyInstallError — no disk space (flatpak\'s own text and ENOSPC): no retry, stops the batch', () => {
    for (const line of ['error: Not enough disk space to complete this operation', 'error: Failed to install x: No space left on device']) {
        assert.deepEqual(fail(line), { errorKey: 'err.installNoSpace', error: line.replace(/^error: /, ''), retry: false, stopBatch: true });
    }
});

test('classifyInstallError — not on Flathub: the batch goes on with the others', () => {
    const r = fail('Looking for matches…\nerror: Nothing matches io.example.Gone in remote flathub');
    assert.equal(r.errorKey, 'err.installNotFound');
    assert.equal(r.stopBatch, false);
    assert.equal(r.error, 'Nothing matches io.example.Gone in remote flathub');
});

test('classifyInstallError — our own limits (stalled / timed out) before the text; anything else as flatpak wrote it', () => {
    assert.equal(classifyInstallError({ code: -1, out: 'Installing… 40%\n[stalled] x', stalled: true }).errorKey, 'err.installStalled');
    assert.equal(classifyInstallError({ code: -1, out: '[timeout] x', timedOut: true }).errorKey, 'err.installTimeout');
    assert.deepEqual(fail('error: The operation was refused'),
        { errorKey: 'err.installFailed', params: { error: 'The operation was refused' }, error: 'The operation was refused', retry: false, stopBatch: false });
    assert.equal(classifyInstallError({ code: 3, out: '' }).params.error, 'exit code 3');
});
