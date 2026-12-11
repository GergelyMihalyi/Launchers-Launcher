'use strict';

// lib/launch/launch-gates.js — the pre-spawn gates on their own (the flows through the handlers: test/ipc/launch-ipc.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { createLaunchGates } = require('../../lib/launch/launch-gates.js');

function makeGates(over = {}) {
    const sent = [];
    const lines = [];
    const gates = createLaunchGates({
        isLauncherRunning: over.isLauncherRunning || (async () => ({ running: false, pid: null })),
        log: (m) => lines.push(m),
        sendToRenderer: (ch, payload) => sent.push({ ch, payload }),
        fileStatus: over.fileStatus || (async () => 'ok'),
        processEnvOf: over.processEnvOf || (() => null),
        ...(over.prepareEmulator ? { prepareEmulator: over.prepareEmulator } : {}),
        ...(over.processEnvHas ? { processEnvHas: over.processEnvHas } : {}),
        ...(over.closeLauncher ? { closeLauncher: over.closeLauncher } : {}),
    });
    return { gates, sent, lines };
}

test('rejectLaunch — a log line + app-error with the i18n key (params only when given)', () => {
    const { gates, sent, lines } = makeGates();
    gates.rejectLaunch('x-game', 'Missing path', 'err.xMissingPath');
    gates.rejectLaunch('y-game', 'No', 'err.y', { name: 'Y' });
    assert.deepEqual(sent, [
        { ch: 'app-error', payload: { appId: 'x-game', error: 'Missing path', errorKey: 'err.xMissingPath' } },
        { ch: 'app-error', payload: { appId: 'y-game', error: 'No', errorKey: 'err.y', params: { name: 'Y' } } },
    ]);
    assert.match(lines[0], /Launch rejected \(x-game\): Missing path/);
});

test('rejectIfMissing — ok / unknown let the launch go; missing / unreachable reject with their key; regularFile passes through', async () => {
    const asked = [];
    for (const [status, rejected, key] of [
        ['ok', false], ['unknown', false], ['missing', true, 'err.fileMissing'], ['unreachable', true, 'err.fileUnreachable'],
    ]) {
        const { gates, sent } = makeGates({ fileStatus: async (p, o) => { asked.push(o); return status; } });
        assert.equal(await gates.rejectIfMissing('a-game', '/roms/a.iso', { regularFile: true }), rejected, status);
        assert.equal(sent.length, rejected ? 1 : 0);
        if (rejected) assert.equal(sent[0].payload.errorKey, key);
    }
    assert.ok(asked.every((o) => o.regularFile === true));
});

test('whenEmulatorReady — nothing to prepare: synchronous; a config being written: after it, even if it rejects', async () => {
    const { gates } = makeGates();
    assert.equal(gates.whenEmulatorReady('pcsx2', () => 'spawned'), 'spawned');
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    const order = [];
    const waiting = makeGates({ prepareEmulator: () => pending }).gates.whenEmulatorReady('pcsx2', () => order.push('spawn'));
    order.push('before');
    release();
    await waiting;
    assert.deepEqual(order, ['before', 'spawn']);
    const failing = makeGates({ prepareEmulator: () => Promise.reject(new Error('x')) }).gates;
    assert.equal(await failing.whenEmulatorReady('pcsx2', () => 'spawned'), 'spawned');
});

test('freshLauncherReady — not running / no env: go; running + env: asks, already carrying it: go; confirmed: closes', async () => {
    const L = { id: 'heroic', name: 'Heroic' };
    const run = { extra: { env: { MANGOHUD: '1' } }, generated: true };
    assert.equal(await makeGates().gates.freshLauncherReady(L, 'k', 'X', {}, run), true);
    const running = { isLauncherRunning: async () => ({ running: true, pid: 7 }) };
    assert.equal(await makeGates(running).gates.freshLauncherReady(L, 'k', 'X', {}, { generated: false }), true);
    const asking = makeGates(running);
    assert.equal(await asking.gates.freshLauncherReady(L, 'k', 'X', {}, run), false);
    assert.deepEqual(asking.sent, [{ ch: 'launcher-restart-needed', payload: { appId: 'k', launcherId: 'heroic', name: 'Heroic', appName: 'X' } }]);
    const carrying = makeGates({ ...running, processEnvHas: (pid, env) => pid === 7 && env.MANGOHUD === '1' });
    assert.equal(await carrying.gates.freshLauncherReady(L, 'k', 'X', {}, run), true);
    const closing = makeGates({ ...running, closeLauncher: async () => true });
    assert.equal(await closing.gates.freshLauncherReady(L, 'k', 'X', { closeRunning: true }, run), true);
    const stuck = makeGates({ ...running, closeLauncher: async () => false });
    assert.equal(await stuck.gates.freshLauncherReady(L, 'k', 'X', { closeRunning: true }, run), false);
    assert.equal(stuck.sent[0].payload.errorKey, 'err.launcherCloseFailed');
});

test('freshLauncherReady — exactFrameGen: a running instance with another frame-generation env asks even when nothing is generated', async () => {
    const L = { id: 'recomplauncher', name: 'RecompLauncher' };
    const other = makeGates({
        isLauncherRunning: async () => ({ running: true, pid: 9 }),
        processEnvOf: () => ({ LSFGVK_MULTIPLIER: '2' }),
    });
    assert.equal(await other.gates.freshLauncherReady(L, 'k', 'id', {}, { generated: false }, { exactFrameGen: true }), false);
    assert.match(other.lines.at(-1), /another frame generation setting/);
    const unreadable = makeGates({ isLauncherRunning: async () => ({ running: true, pid: 9 }) });
    assert.equal(await unreadable.gates.freshLauncherReady(L, 'k', 'id', {}, { generated: false }, { exactFrameGen: true }), true);
});
