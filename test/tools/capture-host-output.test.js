'use strict';

// tools/capture-host-output.js + the real samples in `test/fixtures/host-output/`.
// Today's parser runs on every distro/DE output recorded so far: a parser change that would break an
// older (or other-DE) format fails here.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { listFiles, readRepoFile } = require('../helpers/source-tree.js');
const { PROBES, FIXTURE_DIR, redact, redactMacs, redactNmcliSsids, redactBluetoothctlNames, redactBluezNames } = require('../../tools/capture-host-output.js');


for (const probe of PROBES) {
    const dir = path.join(FIXTURE_DIR, probe.id);
    const samples = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.txt')) : [];
    for (const file of samples) {
        test(`${probe.id} / ${file} — the parser gives the recorded item count`, () => {
            const raw = fs.readFileSync(path.join(dir, file), 'utf8');
            const meta = JSON.parse(fs.readFileSync(path.join(dir, file.replace(/\.txt$/, '.json')), 'utf8'));
            const items = probe.parse(raw);
            assert.ok(items.length > 0, '0 items from a non-empty sample — the parser broke on a known format');
            assert.equal(items.length, meta.count);
        });
    }
}

test('there is at least one recorded sample (otherwise the check above is empty)', () => {
    const any = PROBES.some((p) => fs.existsSync(path.join(FIXTURE_DIR, p.id)));
    assert.ok(any);
});

test('every probe id also gets a format alert in the lib (checkParsed)', () => {
    const libSrc = listFiles('lib', '.js').map(readRepoFile).join('\n');
    const missing = PROBES.map((p) => p.id).filter((id) => !libSrc.includes(`checkParsed('${id}'`));
    assert.deepEqual(missing, [], 'checkParsed(...) is missing at the call site in the lib — or the probe id is misspelled');
});

test('redactMacs — deterministic pseudonym, upper/lower case is kept', () => {
    assert.equal(redactMacs('A AA:BB:CC:DD:EE:FF b aa:bb:cc:dd:ee:ff c 11:22:33:44:55:66'),
        'A 02:00:00:00:00:01 b 02:00:00:00:00:01 c 02:00:00:00:00:02');
});

test('redactMacs — BlueZ\'s underscore form (object paths, PipeWire node names) gets the same alias as the colon form', () => {
    assert.equal(redactMacs('"/org/bluez/hci0/dev_AA_BB_CC_DD_EE_FF":{"Address":{"type":"s","data":"AA:BB:CC:DD:EE:FF"}} bluez_output.11_22_33_44_55_66.1'),
        '"/org/bluez/hci0/dev_02_00_00_00_00_01":{"Address":{"type":"s","data":"02:00:00:00:00:01"}} bluez_output.02_00_00_00_00_02.1');
    // a UUID is not a MAC
    assert.equal(redactMacs('00001124-0000-1000-8000-00805f9b34fb'), '00001124-0000-1000-8000-00805f9b34fb');
});

test('redactBluezNames — every Name / Alias (device names, the adapter\'s host name) → Device-N, the same text the same alias', () => {
    const raw = '{"Name":{"type":"s","data":"Zoë\'s \\"pad\\""},"Alias":{"type":"s","data":"Zoë\'s \\"pad\\""},"Icon":{"type":"s","data":"input-gaming"},'
        + '"Name":{"type":"s","data":"my-host"}}';
    assert.equal(redactBluezNames(raw),
        '{"Name":{"type":"s","data":"Device-1"},"Alias":{"type":"s","data":"Device-1"},"Icon":{"type":"s","data":"input-gaming"},'
        + '"Name":{"type":"s","data":"Device-2"}}');
});

test('redactNmcliSsids — the SSID (with \\:-escape too) gets a pseudonym, the other fields stay', () => {
    assert.equal(redactNmcliSsids('yes:Otthon\\:5G:80:WPA2\nno::30:\nno:Otthon\\:5G:10:WPA2'),
        'yes:Net-1:80:WPA2\nno::30:\nno:Net-1:10:WPA2');
});

test('redact — the BT device name and monitor serial number do not remain in the sample', () => {
    const bt = PROBES.find((p) => p.id === 'bluetoothctl-paired');
    assert.equal(redact(bt, 'Device AA:BB:CC:DD:EE:FF Zoë Müller headphones\n'), 'Device 02:00:00:00:00:01 Device-1\n');
    const mutter = PROBES.find((p) => p.id === 'mutter-state');
    assert.equal(redact(mutter, '[["DP-1","DEL","U2720Q","ABC123"]]'), '[["DP-1","DEL","U2720Q","REDACTED"]]');
});

test('redactBluetoothctlNames — the prompt\'s device name and the device-line names go, the colours and bluetoothctl\'s own prompt stay', () => {
    const raw = '\u001b[0;94m[bluetoothctl]> \u001b[0m\r\u001b[0;94m[Keychron K2]> \u001b[0m\r[NEW] Device 02:00:00:00:00:01 Living room pad\n';
    assert.equal(redactBluetoothctlNames(raw),
        '\u001b[0;94m[bluetoothctl]> \u001b[0m\r\u001b[0;94m[Device]> \u001b[0m\r[NEW] Device 02:00:00:00:00:01 Device-1\n');
});
