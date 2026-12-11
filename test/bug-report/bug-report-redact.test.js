'use strict';

// lib/bug-report/bug-report-redact.js — taking the personal data out of a bug report's texts and values.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createRedactor, macToken } = require('../../lib/bug-report/bug-report-redact.js');

const r = createRedactor({ home: '/home/alice', user: 'alice', host: 'alice-pc', deviceNames: ['Bob controller', 'Bob'] });

test('the home folder becomes ~, but a longer folder name that only starts the same stays', () => {
    assert.equal(r.text('scan /home/alice/Games/ps2 done'), 'scan ~/Games/ps2 done');
    assert.equal(r.text('HOME=/home/alice'), 'HOME=~');
    assert.equal(r.text('"/home/alice"'), '"~"');
    assert.equal(r.text('/home/alice2/x'), '/home/alice2/x');
});

test('the user name as a path segment outside the home folder', () => {
    assert.equal(r.text('/run/media/alice/Disk/roms'), '/run/media/<user>/Disk/roms');
    assert.equal(r.text('/var/mnt/alice'), '/var/mnt/<user>');
    assert.equal(r.text('/run/media/aliceko/x'), '/run/media/aliceko/x', 'a longer name is not the user');
    assert.equal(r.text('alice started it'), 'alice started it', 'outside a path the word is left alone');
});

test('the host name, whole word only, any case', () => {
    assert.equal(r.text('Controller 00:00 alice-pc [default]'), 'Controller 00:00 <host> [default]');
    assert.equal(r.text('ALICE-PC.local'), '<host>.local');
    assert.equal(r.text('alice-pc2'), 'alice-pc2');
});

test('a distro default / generic host name is not hidden (it would hide the distro)', () => {
    const f = createRedactor({ home: '/home/u', user: 'u', host: 'fedora' });
    assert.equal(f.text('fedora-release 44'), 'fedora-release 44');
});

test('MAC addresses: every separator form, the same address → the same token', () => {
    const token = macToken('AA:BB:CC:DD:EE:FF');
    assert.match(token, /^<mac:[0-9a-f]{4}>$/);
    assert.equal(r.text('connect AA:BB:CC:DD:EE:FF ok'), `connect ${token} ok`);
    assert.equal(r.text('aa-bb-cc-dd-ee-ff'), token);
    assert.equal(r.text('/org/bluez/hci0/dev_AA_BB_CC_DD_EE_FF'), `/org/bluez/hci0/dev_${token}`);
    assert.notEqual(macToken('AA:BB:CC:DD:EE:00'), token);
    assert.equal(r.text('AA:BB:CC:DD:EE'), 'AA:BB:CC:DD:EE', 'five groups are not a MAC');
    assert.equal(r.text('AA:BB-CC:DD:EE:FF'), 'AA:BB-CC:DD:EE:FF', 'mixed separators are not a MAC');
});

test('the user-given device names (longest first) and e-mail addresses', () => {
    assert.equal(r.text('Bob controller connected; Bob too'), '<device-name> connected; <device-name> too');
    assert.equal(r.text('author someone@example.com'), 'author <email>');
});

test('value() — a deep copy with every string (object keys too) redacted, the rest untouched', () => {
    const input = { dirs: ['/home/alice/roms'], '/home/alice/x': { n: 1, ok: true, none: null } };
    assert.deepEqual(r.value(input), { dirs: ['~/roms'], '~/x': { n: 1, ok: true, none: null } });
    assert.deepEqual(input.dirs, ['/home/alice/roms'], 'the input is not changed');
});

test('nothing to hide → the text is unchanged', () => {
    assert.equal(createRedactor().text('plain line'), 'plain line');
});

test('Wi-Fi names: the same short hash per network, as written and JSON-escaped in its mark; a short name only inside the mark', () => {
    const r = createRedactor({ wifiNames: ['Home "5G"', 'ab'] });
    const out = r.text('Wi-Fi connect: ssid="Home \\"5G\\"" (with password)\nError: No network with SSID \'Home "5G"\' found.\nssid="ab" tab');
    const token = out.match(/<wifi:[0-9a-f]{4}>/)[0];
    assert.equal(out, `Wi-Fi connect: ssid="${token}" (with password)\nError: No network with SSID '${token}' found.\nssid="<wifi:${out.match(/ssid="<wifi:([0-9a-f]{4})>" tab/)[1]}>" tab`);
    assert.ok(!out.includes('5G'));
    assert.ok(out.endsWith(' tab'), 'the short name is not cut out of other words');
});

test('a network name that contains a device name goes whole (one longest-first list across both kinds)', () => {
    const r = createRedactor({ deviceNames: ['Mihi'], wifiNames: ["Mihi's Home"] });
    const out = r.text('connected to Mihi\'s Home with Mihi');
    assert.doesNotMatch(out, /Home|Mihi/);
    assert.match(out, /^connected to <wifi:[0-9a-f]{4}> with <device-name>$/);
});
