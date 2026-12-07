'use strict';

// lib/launchers/shared/libretro-rdb.js — RetroArch's content database file (`<System>.rdb`, "RARCHDB" + MessagePack records).

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildFakeRdb, msgpackValue } = require('../../helpers/fixtures.js');
const { parseRdb, rdbHex, rdbText } = require('../../../lib/launchers/shared/libretro-rdb.js');

// The shape of a real row (Super Nintendo database, 2026-12-05): strings, small ints, a binary crc / md5, a binary serial.
const ROWS = [
    {
        name: 'Secret of Mana (USA)', genre: 'Role-playing (RPG)', developer: 'Square', publisher: 'Square', users: 3,
        releaseyear: 1993, releasemonth: 10, rom_name: 'Secret of Mana (USA).sfc', size: 2097152, crc: 'D0176B24',
        md5: Buffer.from('0123456789abcdef0123456789abcdef', 'hex'),
    },
    { name: 'Crash Bandicoot (USA)', serial: Buffer.from('SCUS-94900', 'latin1'), description: 'x'.repeat(300) },
];

test('parseRdb — the records, the binary fields as buffers, the file\'s own count', () => {
    const db = parseRdb(buildFakeRdb(ROWS));
    assert.equal(db.complete, true);
    assert.equal(db.count, 2);
    assert.equal(db.records.length, 2);
    const [mana, crash] = db.records;
    assert.equal(mana.name, 'Secret of Mana (USA)');
    assert.equal(mana.users, 3);
    assert.equal(mana.size, 2097152); // uint32
    assert.equal(rdbHex(mana.crc), 'D0176B24');
    assert.equal(rdbHex(mana.md5), '0123456789ABCDEF0123456789ABCDEF');
    assert.equal(rdbText(crash.serial), 'SCUS-94900');
    assert.equal(crash.description.length, 300); // str16
});

test('parseRdb — not a RARCHDB file / too short / not a buffer → null', () => {
    assert.equal(parseRdb(buildFakeRdb(ROWS, { badMagic: true })), null);
    assert.equal(parseRdb(Buffer.from('RARCHDB')), null);
    assert.equal(parseRdb(/** @type {any} */ ('RARCHDB\0\0\0\0\0\0\0\0\0')), null);
});

test('parseRdb — a cut-off file keeps the records decoded so far (complete: false), never throws', () => {
    const full = buildFakeRdb(ROWS);
    const cut = full.subarray(0, full.length - 40); // inside the 2nd record (the metadata offset now points past the end)
    const db = parseRdb(cut);
    assert.equal(db.complete, false);
    assert.equal(db.count, null);
    assert.deepEqual(db.records.map((r) => r.name), ['Secret of Mana (USA)']);
});

test('parseRdb — an unknown MessagePack type ends the read; a non-map value between records is skipped', () => {
    const header = Buffer.alloc(16);
    header.write('RARCHDB', 0, 'latin1');
    const body = Buffer.concat([msgpackValue({ name: 'A' }), msgpackValue(7), msgpackValue({ name: 'B' }), Buffer.from([0xc1, 0x00])]);
    header.writeBigUInt64BE(BigInt(0), 8); // no valid metadata offset → read to the end
    const db = parseRdb(Buffer.concat([header, body]));
    assert.deepEqual(db.records.map((r) => r.name), ['A', 'B']);
    assert.equal(db.complete, false);
    assert.equal(db.count, null);
});

test('parseRdb — negative ints, booleans, arrays decode; a `__proto__` key does not touch the prototype', () => {
    const db = parseRdb(buildFakeRdb([{ name: 'X', n: -5, m: -70000, ok: true, list: [1, 'two'] }]));
    const [row] = db.records;
    assert.equal(row.n, -5);
    assert.equal(row.m, -70000);
    assert.equal(row.ok, true);
    assert.deepEqual(row.list, [1, 'two']);
    const header = Buffer.alloc(16);
    header.write('RARCHDB', 0, 'latin1');
    const evil = Buffer.concat([Buffer.from([0x82]), msgpackValue('__proto__'), msgpackValue({ polluted: 1 }), msgpackValue('name'),
        msgpackValue('Y'), Buffer.from([0xc0])]);
    const out = parseRdb(Buffer.concat([header, evil])).records[0];
    assert.equal(Object.getPrototypeOf(out), Object.prototype);
    assert.equal(out.polluted, undefined);
    assert.equal(out.name, 'Y');
});

test('rdbHex / rdbText — strings and buffers, anything else empty', () => {
    assert.equal(rdbHex('ab9db689'), 'AB9DB689');
    assert.equal(rdbHex('not hex'), '');
    assert.equal(rdbHex(12), '');
    assert.equal(rdbText(Buffer.from('SLUS-00001\0\0', 'latin1')), 'SLUS-00001');
    assert.equal(rdbText('  SCES-01420 '), 'SCES-01420');
    assert.equal(rdbText(null), '');
});
