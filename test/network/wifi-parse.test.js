'use strict';

// lib/network/wifi-parse.js — the parsers of the `nmcli` terse / detail output (on a sample recorded on the laptop), the error
// classification + the password redaction, the SSID / password validators.

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    splitTerse, parseWifiList, parseWifiUuids, parseSavedSsids, redact, classifyConnectError, validPassword, validSsid, ssidTag, loggedSsids,
} = require('../../lib/network/wifi-parse.js');

// `LC_ALL=C.UTF-8 nmcli -t -f ACTIVE,SSID,SIGNAL,SECURITY dev wifi list` (on the laptop)
// + manual cases: `:` in the SSID, hidden AP, open network, Enterprise, duplicate SSID.
const LIST = [
    'no:Router-a1b2c3-2.4GHz_EXT:100:WPA2',
    'yes:Router-a1b2c3-2.4GHz_5G_EXT:80:WPA2',
    'no:Router-a1b2c3-2.4GHz_5G_EXT:95:WPA2',
    'no:Café 2.4:35:WPA2 WPA3',
    'no:Cafe\\:Guest:60:',
    'no::70:WPA2',
    'no:Corp:50:WPA2 802.1X',
    'no:Open--:40:--',
    '',
].join('\n');

test('splitTerse — `\\:` and `\\\\` escape', () => {
    assert.deepEqual(splitTerse('no:a\\:b:10:'), ['no', 'a:b', '10', '']);
    assert.deepEqual(splitTerse('x\\\\y:z'), ['x\\y', 'z']);
});

test('parseWifiList — dedup, hidden dropped, active first, by signal', () => {
    const nets = parseWifiList(LIST);
    assert.deepEqual(nets.map((n) => n.ssid),
        ['Router-a1b2c3-2.4GHz_5G_EXT', 'Router-a1b2c3-2.4GHz_EXT', 'Cafe:Guest', 'Corp', 'Open--', 'Café 2.4']);
    const active = nets[0];
    assert.equal(active.active, true);
    assert.equal(active.signal, 80, 'for a duplicate SSID the ACTIVE AP wins, not the stronger one');
    const cafe = nets.find((n) => n.ssid === 'Cafe:Guest');
    assert.equal(cafe.secured, false);
    assert.equal(nets.find((n) => n.ssid === 'Open--').secured, false, '`--` = open');
    assert.equal(nets.find((n) => n.ssid === 'Corp').enterprise, true);
    assert.equal(nets.find((n) => n.ssid === 'Café 2.4').security, 'WPA2 WPA3');
});

test('parseWifiUuids + parseSavedSsids — profile name ≠ SSID', () => {
    const uuids = parseWifiUuids('f6f5:802-11-wireless\ne185:loopback\n');
    assert.deepEqual(uuids, ['f6f5']);
    const saved = parseSavedSsids([
        'connection.uuid:f6f5',
        '802-11-wireless.ssid:Router-a1b2c3-2.4GHz_5G_EXT',
        '',
        'connection.uuid:39c3',
        '802-11-wireless.ssid:Café Zoë: Crème',
        '',
    ].join('\n'));
    assert.deepEqual(saved.get('Router-a1b2c3-2.4GHz_5G_EXT'), ['f6f5']);
    assert.deepEqual(saved.get('Café Zoë: Crème'), ['39c3'], 'detailed view: every value after the first `:`');
});

test('validPassword / validSsid / classifyConnectError / redact', () => {
    assert.equal(validPassword(null), true);
    assert.equal(validPassword('1234567'), false);
    assert.equal(validPassword('12345678'), true);
    assert.equal(validPassword('a'.repeat(64)), true, '64 hex = raw PSK');
    assert.equal(validPassword('z'.repeat(64)), false);
    assert.equal(validSsid(''), false);
    assert.equal(validSsid('x'.repeat(33)), false);
    assert.equal(validSsid('ok\nno'), false);
    const E = (stderr, extra) => Object.assign(new Error('x'), { stderr }, extra);
    assert.equal(classifyConnectError(E('Error: Connection activation failed: Secrets were required, but not provided.')), 'badPassword');
    assert.equal(classifyConnectError(E('Error: No network with SSID \'X\' found.')), 'notFound');
    assert.equal(classifyConnectError(E('Error: Not authorized to control networking.')), 'denied');
    assert.equal(classifyConnectError(E('', { killed: true })), 'timeout');
    assert.equal(classifyConnectError(E('Error: something')), 'failed');
    assert.equal(redact('a secret b secret', 'secret'), 'a *** b ***');
});

test('ssidTag / loggedSsids — the mark round-trips any name; the connect lines of older logs are read too', () => {
    const lines = [
        `[t] Wi-Fi connect: ${ssidTag('Café "net"')} (with password)`,
        `[t] Wi-Fi: forgot network: ${ssidTag('Other')} (1/1 profiles)`,
        `[t] Wi-Fi connect rejected (${ssidTag('?')}): needPassword`,
        '[t] Wi-Fi connect: Old Net (with password)',
        '[t] Wi-Fi csatlakozva: Old Net',
        '[t] Wi-Fi radio: off',
        '[t] Wi-Fi connect: ssid="cut',
    ].join('\n');
    assert.deepEqual(loggedSsids(lines).sort(), ['Café "net"', 'Old Net', 'Other']);
    assert.deepEqual(loggedSsids(''), []);
    assert.deepEqual(loggedSsids(null), []);
});
