'use strict';

// lib/bluetooth/bt-agent-parse.js — the interactive bluetoothctl session's output → events, the answer → the stdin line.
// The framing samples are real captures (BlueZ 5.88, Fedora 45, 2026-12-05); the agent texts are BlueZ 5.88 `client/agent.c`.

const test = require('node:test');
const assert = require('node:assert/strict');
const { stripAnsi, splitAgentOutput, parseAgentSegment, agentAnswerLine } = require('../../lib/bluetooth/bt-agent-parse.js');

const E = '\u001b';
const PROMPT = `${E}[0;94m[Keychron K2]> ${E}[0m`;
const ERASE = `\r${' '.repeat(40)}\r`;

// The start of a real session: readline prompt redraws, erases, colours, then the agent's registration.
const REAL_START = `Waiting to connect to bluetoothd...\r${E}[0;94m[bluetoothctl]> ${E}[0m        \b\b\b\b\b\b\b\b\r${PROMPT}${ERASE}`
    + `[${E}[0;92mNEW${E}[0m] Media /org/bluez/hci0 \n${PROMPT}${ERASE}\tSupportedUUIDs: 0000110a-0000-1000-8000-00805f9b34fb\n`
    + `${PROMPT}${ERASE}Agent registered\n${PROMPT}pair 02:00:00:00:00:01\nDevice 02:00:00:00:00:01 not available\n${PROMPT}  \r`;

function events(raw) {
    const { segments, rest } = splitAgentOutput(raw);
    return { events: segments.map(parseAgentSegment).filter(Boolean), rest };
}

test('stripAnsi — colours, readline prompt markers and backspaces go', () => {
    assert.equal(stripAnsi(`\u0001${E}[1;39m\u0002[agent] Enter PIN code: \u0001${E}[0m\u0002`), '[agent] Enter PIN code: ');
    assert.equal(stripAnsi('ab\b\bc'), 'abc');
});

test('splitAgentOutput + parseAgentSegment — a real session start: agent registered, our echo ignored, the device unknown', () => {
    const { events: evs, rest } = events(REAL_START);
    assert.deepEqual(evs, [{ type: 'agent' }, { type: 'unavailable', mac: '02:00:00:00:00:01' }]);
    assert.equal(rest, '');
});

test('splitAgentOutput — an unfinished chunk stays in rest (a prompt waiting for an answer has no line end)', () => {
    const { segments, rest } = splitAgentOutput('Request confirmation\n\u0001[agent] Confirm passkey 123456 (yes/no): ');
    assert.deepEqual(segments, ['Request confirmation']);
    assert.deepEqual(parseAgentSegment(rest), { type: 'confirm-code', code: '123456' });
});

test('parseAgentSegment — the agent questions and notices of BlueZ 5.88', () => {
    const cases = [
        ['Request PIN code', { type: 'pin' }],
        ['Request passkey', { type: 'passkey' }],
        ['Request confirmation', { type: 'confirm-request' }],
        [`${E}[1;39m[agent] Confirm passkey 004213 (yes/no): ${E}[0m`, { type: 'confirm-code', code: '004213' }],
        ['Request authorization', { type: 'confirm', code: null }],
        [`${E}[0;91m[agent]${E}[0m PIN code: 1234`, { type: 'display', code: '1234' }],
        [`${E}[0;91m[agent]${E}[0m Passkey: ${E}[1;30m12${E}[1;37m3456`, { type: 'display', code: '123456' }],
        ['Request canceled', { type: 'cancel' }],
        ['Pairing successful', { type: 'paired' }],
        ['Device AA:BB:CC:DD:EE:FF is already paired, connecting instead, remove it first to pair it again', { type: 'paired' }],
        ['Failed to pair: org.bluez.Error.AuthenticationFailed', { type: 'failed', error: 'org.bluez.Error.AuthenticationFailed' }],
        ['Agent is already registered', { type: 'agent' }],
        ['Failed to register agent: org.bluez.Error.AlreadyExists', { type: 'agent' }],
        [`[${E}[0;92mNEW${E}[0m] Device aa:bb:cc:dd:ee:ff Wireless Controller`, { type: 'seen', mac: 'AA:BB:CC:DD:EE:FF' }],
        [`${PROMPT}Request PIN code`, { type: 'pin' }], // a prompt redraw in front
    ];
    for (const [line, want] of cases) assert.deepEqual(parseAgentSegment(line), want, line);
});

test('parseAgentSegment — the prompt texts themselves, echoes and a nearby device NAMED like a status are not events', () => {
    for (const line of [
        '[agent] Enter PIN code: ',
        '[agent] Enter passkey (number in 0-999999): ',
        'pair AA:BB:CC:DD:EE:FF',
        '0000',
        '\tSupportedUUIDs: 0000110a-0000-1000-8000-00805f9b34fb',
        '',
    ]) assert.equal(parseAgentSegment(line), null, line);
    // a device name is only ever the device being seen, never a status
    for (const line of ['[NEW] Device AA:BB:CC:DD:EE:FF Pairing successful', '[CHG] Device AA:BB:CC:DD:EE:FF Name: Request PIN code']) {
        assert.deepEqual(parseAgentSegment(line), { type: 'seen', mac: 'AA:BB:CC:DD:EE:FF' }, line);
    }
});

test('agentAnswerLine — PIN, passkey, yes/no; a declined or invalid PIN ends the session (null)', () => {
    assert.equal(agentAnswerLine({ type: 'pin' }, { accept: true, value: ' 0000 ' }), '0000');
    assert.equal(agentAnswerLine({ type: 'pin' }, { accept: true, value: 'AbC123' }), 'AbC123');
    assert.equal(agentAnswerLine({ type: 'pin' }, { accept: true, value: '#123' }), null); // readline drops `#` lines
    assert.equal(agentAnswerLine({ type: 'pin' }, { accept: true, value: '12 34' }), null);
    assert.equal(agentAnswerLine({ type: 'pin' }, { accept: true, value: '' }), null);
    assert.equal(agentAnswerLine({ type: 'pin' }, { accept: true, value: '12345678901234567' }), null);
    assert.equal(agentAnswerLine({ type: 'pin' }, { accept: false }), null);
    assert.equal(agentAnswerLine({ type: 'passkey' }, { accept: true, value: '004213' }), '4213');
    assert.equal(agentAnswerLine({ type: 'passkey' }, { accept: true, value: '1234567' }), null);
    assert.equal(agentAnswerLine({ type: 'passkey' }, { accept: false }), 'no');
    assert.equal(agentAnswerLine({ type: 'confirm' }, { accept: true }), 'yes');
    assert.equal(agentAnswerLine({ type: 'confirm' }, { accept: 'yes' }), 'no'); // only a real `true` accepts
    assert.equal(agentAnswerLine(null, { accept: true }), null);
});
