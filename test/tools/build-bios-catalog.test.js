'use strict';

// tools/build-bios-catalog.js — parsing libretro's System.dat into the BIOS catalog (one entry per MD5, every name it is known by).

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSystemDat, SYSTEMS } = require('../../tools/build-bios-catalog.js');

const DAT = `clrmamepro (
\tname "System"
\tversion 1.19.0
)

game (
\tname "System"
\tcomment "Sony - PlayStation"
\trom ( name scph5501.bin size 524288 crc 8d8cb7e4 md5 490F666E1AFB15B7362B406ED1CEA246 sha1 0555c6fae8906f3f09baf5988f00e55f88e9f30b )
\trom ( name "scph7003.bin" size 524288 crc 8d8cb7e4 md5 490f666e1afb15b7362b406ed1cea246 sha1 0555c6fae8906f3f09baf5988f00e55f88e9f30b )
\tcomment "Sega - Dreamcast"
\trom ( name dc/dc_boot.bin size 2097152 crc 89f2b1a1 md5 e10c53c2f8b90bab96ead2d368858623 )
\tcomment "Sony - PlayStation 2"
\trom ( name pcsx2/bios/scph39001.bin size 4194304 crc 00000000 md5 d5ce2c7d119f563ce04bc04dbc3a323e )
)
`;

test('parseSystemDat — the known systems only, one entry per MD5 with every name, lowercase hashes', () => {
    const files = parseSystemDat(DAT);
    assert.deepEqual(files, [
        { system: 'psx', md5: '490f666e1afb15b7362b406ed1cea246', size: 524288, names: ['scph5501.bin', 'scph7003.bin'] },
        { system: 'ps2', md5: 'd5ce2c7d119f563ce04bc04dbc3a323e', size: 4194304, names: ['pcsx2/bios/scph39001.bin'] },
    ]);
});

test('SYSTEMS — short ids of the checklist', () => {
    assert.ok(SYSTEMS.psx && SYSTEMS.ps2 && SYSTEMS.saturn);
});
