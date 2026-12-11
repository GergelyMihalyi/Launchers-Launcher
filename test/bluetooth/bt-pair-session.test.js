'use strict';

// lib/bluetooth/bt-pair-session.js — one pairing as an interactive bluetoothctl session, driven through a fake child process.
// (The real interplay — agent registered, `pair`, "not available" → `scan on` — was checked on the machine: docs/dev/devices.md.)

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { startPairSession } = require('../../lib/bluetooth/bt-pair-session.js');

const MAC = 'AA:BB:CC:DD:EE:FF';

// A fake `bluetoothctl`: records the stdin lines; `say()` pushes output; stdin EOF makes it close like the real one.
function fakeBluetoothctl() {
    const child = new EventEmitter();
    const stream = () => Object.assign(new EventEmitter(), { setEncoding: () => {} });
    child.stdout = stream();
    child.stderr = stream();
    child.exitCode = null;
    child.signalCode = null;
    child.lines = [];
    child.spawned = null;
    child.stdin = Object.assign(new EventEmitter(), {
        write: (s) => { child.lines.push(...s.split('\n').filter(Boolean)); return true; },
        end: () => { setImmediate(() => { child.exitCode = 0; child.emit('exit', 0); child.emit('close', 0); }); },
    });
    child.kill = () => true;
    child.say = (text, to = child.stdout) => to.emit('data', text);
    const spawnFn = (cmd, args, opts) => { child.spawned = { cmd, args, env: opts.env }; return child; };
    return { child, spawnFn };
}

test('startPairSession — no arguments (interactive: own agent); pair after the agent; PIN question → answer line; success', async () => {
    const { child, spawnFn } = fakeBluetoothctl();
    const asked = [];
    const s = startPairSession(MAC.toLowerCase(), { spawnFn, onRequest: (r) => asked.push(r) });
    assert.deepEqual([child.spawned.cmd, child.spawned.args, child.spawned.env.LC_ALL], ['bluetoothctl', [], 'C']);
    assert.equal(s.mac, MAC);
    assert.deepEqual(child.lines, []); // nothing before the agent is registered

    child.say('Waiting to connect to bluetoothd...\r\u001b[0;94m[bluetoothctl]> \u001b[0m\rAgent registered\n');
    assert.deepEqual(child.lines, [`pair ${MAC}`]);
    child.say(`Attempting to pair with ${MAC}\nRequest PIN code\n\u0001\u001b[1;39m\u0002[agent] Enter PIN code: `);
    assert.deepEqual(asked, [{ type: 'pin', code: null }]);
    assert.equal(s.respond({ accept: true, value: '0000' }), true);
    assert.deepEqual(child.lines, [`pair ${MAC}`, '0000']);
    assert.equal(s.respond({ accept: true, value: '1111' }), false); // nothing pending any more
    child.say('\r[CHG] Device AA:BB:CC:DD:EE:FF Paired: yes\nPairing successful\n');
    assert.deepEqual(await s.done, { ok: true });
});

test('startPairSession — stdout and stderr keep their own half lines: a stderr chunk does not break a stdout line in two', async () => {
    const { child, spawnFn } = fakeBluetoothctl();
    const s = startPairSession(MAC, { spawnFn });
    child.say('Agent regis');
    child.say('hci0: some warning without a line end', child.stderr);
    child.say('tered\n');
    assert.deepEqual(child.lines, [`pair ${MAC}`], 'the stdout line came together across the stderr chunk');
    child.say('Pairing successful\n');
    assert.deepEqual(await s.done, { ok: true });
});

test('startPairSession — numeric comparison: the code from the unfinished prompt, asked once despite redraws; "no" rejects', async () => {
    const { child, spawnFn } = fakeBluetoothctl();
    const asked = [];
    const s = startPairSession(MAC, { spawnFn, onRequest: (r) => asked.push(r) });
    child.say('Agent registered\n');
    child.say('Request confirmation\n\u0001\u001b[1;39m\u0002[agent] Confirm passkey 004213 (yes/no): ');
    child.say('\r[CHG] Device AA:BB:CC:DD:EE:FF Connected: yes\n[agent] Confirm passkey 004213 (yes/no): ');
    assert.deepEqual(asked, [{ type: 'confirm', code: '004213' }]);
    s.respond({ accept: false });
    assert.equal(child.lines.at(-1), 'no');
    child.say('\rFailed to pair: org.bluez.Error.AuthenticationRejected\n');
    assert.deepEqual(await s.done, { ok: false, error: 'org.bluez.Error.AuthenticationRejected' });
});

test('startPairSession — a code to type on the device is shown once per code; BlueZ cancel is forwarded', async () => {
    const { child, spawnFn } = fakeBluetoothctl();
    const asked = [];
    const s = startPairSession(MAC, { spawnFn, onRequest: (r) => asked.push(r) });
    child.say('Agent registered\n');
    child.say('\u001b[0;91m[agent]\u001b[0m Passkey: 123456\n\u001b[0;91m[agent]\u001b[0m Passkey: \u001b[1;30m1\u001b[1;37m23456\n');
    child.say('Request canceled\n');
    assert.deepEqual(asked, [{ type: 'display', code: '123456' }, { type: 'cancel' }]);
    assert.equal(s.respond({ accept: true }), false); // a shown code is not a question
    child.emit('close', 0);
    assert.deepEqual(await s.done, { ok: false, error: 'bluetoothctl exited' });
});

test('startPairSession — a declined PIN ends the session (no "no" exists for a PIN): stdin closed, canceled', async () => {
    const { child, spawnFn } = fakeBluetoothctl();
    const s = startPairSession(MAC, { spawnFn });
    child.say('Agent registered\nRequest PIN code\n');
    s.respond({ accept: false });
    assert.deepEqual(await s.done, { ok: false, error: 'canceled' });
    assert.deepEqual(child.lines, [`pair ${MAC}`]);
});

test('startPairSession — the device forgotten since the scan: one `scan on`, pair again once it is seen', async () => {
    const { child, spawnFn } = fakeBluetoothctl();
    const s = startPairSession(MAC, { spawnFn });
    child.say(`Agent registered\nDevice ${MAC} not available\n`);
    assert.deepEqual(child.lines, [`pair ${MAC}`, 'scan on']);
    child.say('[NEW] Device 11:22:33:44:55:66 Other\n'); // another device: nothing
    assert.equal(child.lines.length, 2);
    child.say(`[NEW] Device ${MAC.toLowerCase()} Pad\n`);
    assert.deepEqual(child.lines, [`pair ${MAC}`, 'scan on', 'scan off', `pair ${MAC}`]);
    child.say(`Device ${MAC} not available\n`); // a second miss is final
    assert.deepEqual(await s.done, { ok: false, error: 'not-available' });
});

test('startPairSession — the rescan gives up after rescanMs, the whole session after timeoutMs', async () => {
    const a = fakeBluetoothctl();
    const s1 = startPairSession(MAC, { spawnFn: a.spawnFn, rescanMs: 20 });
    a.child.say(`Agent registered\nDevice ${MAC} not available\n`);
    assert.deepEqual(await s1.done, { ok: false, error: 'not-available' });

    const b = fakeBluetoothctl();
    const s2 = startPairSession(MAC, { spawnFn: b.spawnFn, timeoutMs: 20 });
    assert.deepEqual(await s2.done, { ok: false, error: 'timeout' });
});

test('startPairSession — bluetoothctl missing (spawn error) or exiting early settles as a failure', async () => {
    const a = fakeBluetoothctl();
    const s1 = startPairSession(MAC, { spawnFn: a.spawnFn });
    a.child.emit('error', new Error('spawn bluetoothctl ENOENT'));
    assert.deepEqual(await s1.done, { ok: false, error: 'spawn bluetoothctl ENOENT' });

    const b = fakeBluetoothctl();
    const s2 = startPairSession(MAC, { spawnFn: b.spawnFn });
    b.child.emit('close', 1);
    assert.deepEqual(await s2.done, { ok: false, error: 'bluetoothctl exited' });

    const s3 = startPairSession(MAC, { spawnFn: () => { throw new Error('EAGAIN'); } });
    assert.deepEqual(await s3.done, { ok: false, error: 'EAGAIN' });
});
