'use strict';

// The pure parts of lib/output/cec.js — `parseCecAdapter()` / `parsePowerStatus()` on recorded `cec-ctl` output.

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCecAdapter, hasCecDevice, cecTarget, parsePowerStatus } = require('../../lib/output/cec.js');

// Real `cec-ctl` output (on the author's machine, shortened).
const CEC_CTL = `Driver Info:
	Driver Name                : amdgpu
	Adapter Name               : DP-2
	Capabilities               : 0x0000037e
		Logical Addresses
		Transmit
	Physical Address           : 1.0.0.0
	CEC Version                : 2.0
	OSD Name                   : 'PC'
`;

test('parseCecAdapter — gives the connector of the Adapter Name', () => {
    assert.equal(parseCecAdapter(CEC_CTL), 'DP-2');
});

test('parseCecAdapter — another connector name works too', () => {
    assert.equal(parseCecAdapter('\tAdapter Name : HDMI-A-1\n'), 'HDMI-A-1');
});

test('parseCecAdapter — missing line / bad input -> null', () => {
    assert.equal(parseCecAdapter('Driver Name : amdgpu\n'), null);
    assert.equal(parseCecAdapter(''), null);
    assert.equal(parseCecAdapter(null), null);
    assert.equal(parseCecAdapter(undefined), null);
});

test('hasCecDevice — recognizes the cec0/cec1 node from a /dev entry list', () => {
    assert.equal(hasCecDevice(['null', 'zero', 'cec0', 'dri']), true);
    assert.equal(hasCecDevice(['cec12']), true);
    assert.equal(hasCecDevice(['null', 'ceca', 'ceclog', 'seccomp']), false);
    assert.equal(hasCecDevice([]), false);
    assert.equal(hasCecDevice(null), false);
    assert.equal(hasCecDevice(undefined), false);
});

test('cecTarget — clamps to 0..15, bad value -> 0', () => {
    assert.equal(cecTarget(0), 0);
    assert.equal(cecTarget(5), 5);
    assert.equal(cecTarget(15), 15);
    assert.equal(cecTarget(-1), 0);
    assert.equal(cecTarget(16), 0);
    assert.equal(cecTarget(3.5), 0);
    assert.equal(cecTarget('5'), 0);
    assert.equal(cecTarget(undefined), 0);
});

// Real `cec-ctl -s --playback -o PC -t<n> --give-device-power-status` outputs (the author's machine, 2026-12-05).
const POWER_ON = `Transmit from Playback Device 1 to TV (4 to 0):
GIVE_DEVICE_POWER_STATUS (0x8f)
    Received from TV (0):
    REPORT_POWER_STATUS (0x90):
	pwr-state: on (0x00)
	Sequence: 5 Tx Timestamp: 27232.334924s Rx Timestamp: 27233.169676s
	Approximate response time: 762 ms
`;
const POWER_NACK = `Transmit from Playback Device 1 to Recording Device 1 (4 to 1):
GIVE_DEVICE_POWER_STATUS (0x8f)
	Sequence: 12 Tx Timestamp: 27236.589073s
	Tx, Not Acknowledged (1), Max Retries
`;
const UNCONFIGURED = 'Adapter is unconfigured, please configure it first.\n';

test('parsePowerStatus — the reported state of a real answer', () => {
    assert.equal(parsePowerStatus(POWER_ON), 'on');
    for (const st of ['standby', 'to-on', 'to-standby']) {
        assert.equal(parsePowerStatus(POWER_ON.replace('pwr-state: on (0x00)', `pwr-state: ${st} (0x01)`)), st);
    }
});

test('parsePowerStatus — no answer (not acknowledged, unconfigured adapter), unknown state, bad input -> null', () => {
    assert.equal(parsePowerStatus(POWER_NACK), null);
    assert.equal(parsePowerStatus(UNCONFIGURED), null);
    assert.equal(parsePowerStatus('\tpwr-state: sleepy (0x09)\n'), null);
    assert.equal(parsePowerStatus(''), null);
    assert.equal(parsePowerStatus(null), null);
});
