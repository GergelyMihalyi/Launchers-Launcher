'use strict';

// lib/output/tv-mode.js — restoring the desktop audio on TV-mode EXIT. `resolveDesktopSink`
// is a pure decision helper; `restoreDesktopAudio` runs against a fake `pactl` on PATH (like audio.test.js).
// XDG_CONFIG_HOME to a temp directory and PATH BEFORE the `require` (PACTL_OPTS copies `process.env` at require time).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('node:path');
const { useTempConfigHome, tmpDir } = require('../helpers/fs.js');

const { reset } = useTempConfigHome('gl-tvmode-exit-');
const pactlDir = tmpDir('fake-pactl-tv-');
const stateDir = path.join(pactlDir, 'state');
fs.mkdirSync(stateDir);
fs.writeFileSync(path.join(pactlDir, 'pactl'), `#!/bin/bash
S="${stateDir}"
case "$1 $2" in
    "list sinks") for n in $(cat "$S/sinks"); do printf 'Sink #1\\n\\tName: %s\\n' "$n"; done ;;
    "get-default-sink ") cat "$S/default" ;;
    "set-default-sink "*) printf '%s' "$2" > "$S/default" ;;
    "list short") ;;
esac
`, { mode: 0o755 });
process.env.PATH = `${pactlDir}:${process.env.PATH}`;
const config = require('../../lib/config/config.js');
const { resolveDesktopSink, restoreDesktopAudio } = require('../../lib/output/tv-mode.js');

const SINKS = `Sink #40
	State: SUSPENDED
	Name: alsa_output.usb-Generic_USB_Audio-00.analog-stereo
	Description: USB Headset
Sink #42
	State: RUNNING
	Name: alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra3
	Description: LG ULTRAWIDE Digital Stereo (HDMI 3)`;

test('resolveDesktopSink — gives the exact match if there is one', () => {
    assert.equal(
        resolveDesktopSink('alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra3', SINKS),
        'alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra3',
    );
});

test('resolveDesktopSink — shifted numbering: the prefix fits another sink', () => {
    // saved: ...extra2 (not in the list), present: ...extra3
    assert.equal(
        resolveDesktopSink('alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra2', SINKS),
        'alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra3',
    );
});

test('resolveDesktopSink — the exact match is NAME-level, not a substring (extra2 ≠ extra20)', () => {
    const sinks = `Sink #1
	Name: alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra20
	Description: HDMI 20`;
    // The saved ...extra2 is not there exactly — the prefix match gives ...extra20, NOT the
    // saved name (the old `includes` would have returned the nonexistent ...extra2).
    assert.equal(
        resolveDesktopSink('alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra2', sinks),
        'alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra20',
    );
});

test('resolveDesktopSink — no match and no prefix hit -> null', () => {
    assert.equal(resolveDesktopSink('alsa_output.pci-0000_ff_00.9.hdmi-stereo-extra7', SINKS), null);
});

test('resolveDesktopSink — a name without a trailing number that is missing -> null (no blind prefix)', () => {
    assert.equal(resolveDesktopSink('alsa_output.some.removed-device', SINKS), null);
});

test('resolveDesktopSink — a too short prefix does not match (>=12 guard)', () => {
    assert.equal(resolveDesktopSink('sink9', 'Sink #1\n\tName: sink-other\n'), null);
});

test('resolveDesktopSink — empty/null input -> null', () => {
    assert.equal(resolveDesktopSink('', SINKS), null);
    assert.equal(resolveDesktopSink(null, SINKS), null);
    assert.equal(resolveDesktopSink(undefined, SINKS), null);
});

test('resolveDesktopSink — the prefix fallback never gives the sink being left (the TV on the same GPU)', () => {
    const tv = 'alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra2';
    const sinks = `Sink #42\n\tName: ${tv}\n`;
    assert.equal(resolveDesktopSink('alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra3', sinks, tv), null);
    assert.equal(resolveDesktopSink('alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra3', sinks), tv);
});

const TV = 'alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra2';
const DESKTOP = 'alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra3';
const setSinks = (names) => fs.writeFileSync(path.join(stateDir, 'sinks'), names.join('\n'));
const setDefault = (name) => fs.writeFileSync(path.join(stateDir, 'default'), name);
const getDefault = () => fs.readFileSync(path.join(stateDir, 'default'), 'utf8');

test('restoreDesktopAudio — waits for the desktop monitor\'s own sink to come back, then switches to it', async () => {
    reset();
    config.set('display', { monitor: 'DP-3', desktop: { monitors: ['HDMI-A-1'], sink: DESKTOP } });
    setSinks([TV]); setDefault(TV);
    let sleeps = 0;
    const sleep = async () => { sleeps += 1; if (sleeps === 2) setSinks([TV, DESKTOP]); };
    const result = await restoreDesktopAudio(() => {}, { tries: 5, sleep });
    assert.equal(result, DESKTOP);
    assert.equal(getDefault(), DESKTOP);
    assert.equal(sleeps, 2, 'stops polling once the sink is there');
});

test('restoreDesktopAudio — the desktop sink never comes back -> skipped, the TV sink is not "restored"', async () => {
    reset();
    config.set('display', { monitor: 'DP-3', desktop: { monitors: ['HDMI-A-1'], sink: DESKTOP } });
    setSinks([TV]); setDefault(TV);
    const logs = [];
    const result = await restoreDesktopAudio((m) => logs.push(m), { tries: 3, sleep: async () => {} });
    assert.equal(result, null);
    assert.equal(getDefault(), TV);
    assert.ok(logs.some((m) => /is not in the list — skipped/.test(m)), `log: ${logs.join(' | ')}`);
});

test('restoreDesktopAudio — the poll ends by its time budget even with tries left (slow pactl): the fallback still gets its turn', async () => {
    reset();
    config.set('display', { monitor: 'DP-3', desktop: { monitors: ['HDMI-A-1'], sink: DESKTOP } });
    setSinks([TV, 'alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra4']); setDefault(TV);
    let t = 0;
    let sleeps = 0;
    const sleep = async () => { sleeps += 1; t += 1000; };
    const result = await restoreDesktopAudio(() => {}, { tries: 10, intervalMs: 500, budgetMs: 2500, sleep, now: () => t });
    assert.equal(sleeps, 3, 'not the 9 sleeps the tries would allow');
    assert.equal(result, 'alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra4', 'the renumbered sink by the prefix fallback');
    assert.equal(getDefault(), 'alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra4');
});

test('restoreDesktopAudio — no desktop.sink profile -> logged no-op, null', async () => {
    reset();
    config.set('display', { monitor: 'DP-3' }); // has display, but no desktop
    const logs = [];
    const result = await restoreDesktopAudio((m) => logs.push(m));
    assert.equal(result, null);
    assert.ok(logs.some((m) => /no desktop\.sink profile/.test(m)), `log: ${logs.join(' | ')}`);
});
