'use strict';

// lib/output/audio-parse.js — the `pactl` parsers and the volume step, on recorded sample outputs.

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSinks, parseVolumePercent, clampVolume, stepVolume } = require('../../lib/output/audio-parse.js');

// --- pactl list sinks (LC_ALL=C) ---
const SINKS = `Sink #42
	State: RUNNING
	Name: alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra2
	Description: LG ULTRAWIDE
	Driver: PipeWire

Sink #55
	State: SUSPENDED
	Name: bluez_output.AC_80_0A.1
	Description: WH-1000XM4
	Driver: PipeWire
`;

test('parseSinks — name/description/isDefault', () => {
    const sinks = parseSinks(SINKS, 'bluez_output.AC_80_0A.1');
    assert.equal(sinks.length, 2);
    assert.deepEqual(sinks[0], {
        name: 'alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra2',
        description: 'LG ULTRAWIDE',
        isDefault: false,
    });
    assert.equal(sinks[1].isDefault, true);
});

test('parseSinks — monitorName: the `alsa.name` of an HDMI/DP sink (the ELD monitor name), never of an analog one', () => {
    const out = [
        'Sink #113', '\tName: alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra3',
        '\tDescription: Navi 48 HDMI/DP Audio Controller Digital Stereo (HDMI 4) [SAMSUNG]', '\tProperties:',
        '\t\talsa.name = "SAMSUNG"', '\t\tdevice.profile.name = "hdmi-stereo-extra3"', '',
        'Sink #54', '\tName: alsa_output.pci-0000_0c_00.4.analog-stereo', '\tDescription: Speakers', '\tProperties:',
        '\t\talsa.name = "ALC1220 Analog"', '\t\tdevice.profile.name = "analog-stereo"', '',
    ].join('\n');
    const sinks = parseSinks(out, '');
    assert.equal(sinks[0].monitorName, 'SAMSUNG');
    assert.equal('monitorName' in sinks[1], false);
});

test('parseSinks — the name in the absence of a description', () => {
    const sinks = parseSinks('Sink #1\n\tName: foo\n', '');
    assert.equal(sinks[0].description, 'foo');
});

test('parseSinks — empty / garbage input', () => {
    assert.deepEqual(parseSinks('', 'x'), []);
    assert.deepEqual(parseSinks('nothing meaningful', 'x'), []);
});

// --- volume ---
test('parseVolumePercent', () => {
    assert.equal(parseVolumePercent('Volume: front-left: 45000 /  69% / -9.30 dB'), 69);
    assert.equal(parseVolumePercent('no percent'), 100);
});

test('clampVolume', () => {
    assert.equal(clampVolume(50), 50);
    assert.equal(clampVolume(-10), 0);
    assert.equal(clampVolume(150), 100);
});

test('stepVolume — ceiling upward, always steps downward; a value above the ceiling does not jump down', () => {
    assert.equal(stepVolume(40, 5), 45);
    assert.equal(stepVolume(98, 5), 100);
    assert.equal(stepVolume(3, -5), 0);
    assert.equal(stepVolume(68, 5, 70), 70);
    assert.equal(stepVolume(70, 5, 70), 70);
    assert.equal(stepVolume(90, 5, 70), 90); // turned up with the TV remote: does not pull it down
    assert.equal(stepVolume(90, -5, 70), 85);
});
