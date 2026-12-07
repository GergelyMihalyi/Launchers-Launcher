'use strict';

// lib/emu-config/ini-text.js — reading a section's entries / one INI / cfg value, writing an INI from a table.

const test = require('node:test');
const assert = require('node:assert/strict');
const { iniEntries, iniValue, cfgValue, buildIni } = require('../../lib/emu-config/ini-text.js');

test('iniValue — the first value of the key in its section; comments and other sections ignored', () => {
    const text = '[Main]\r\nKey = main\r\n\r\n[BIOS]\n; Key = comment\nSearchDirectory =  /a/b \nKey = bios\n[Other]\nKey = other\n';
    assert.equal(iniValue(text, 'BIOS', 'SearchDirectory'), '/a/b');
    assert.equal(iniValue(text, 'BIOS', 'Key'), 'bios');
    assert.equal(iniValue(text, 'Main', 'Key'), 'main');
    assert.equal(iniValue(text, 'BIOS', 'Missing'), null);
    assert.equal(iniValue(null, 'BIOS', 'Key'), null);
    assert.equal(iniValue('[Folders]\nSaveStates = "states dir"\n', 'Folders', 'SaveStates'), 'states dir', 'a quote pair stripped');
});

test('iniEntries — every key = value of the section in order, every occurrence of it; BOM, comments, blank values', () => {
    const text = '\uFEFF[General]\nISOPath0 = /a\nISOPath1 = \n# x = y\n[Other]\nISOPath2 = /no\n[ General ]\nRecursiveISOPaths=True\nnoequals\n';
    assert.deepEqual(iniEntries(text, 'General'), [['ISOPath0', '/a'], ['ISOPath1', ''], ['RecursiveISOPaths', 'True']]);
    assert.deepEqual(iniEntries(text, 'Missing'), []);
    assert.deepEqual(iniEntries(undefined, 'General'), []);
});

test('cfgValue — a quoted value of a sectionless cfg', () => {
    const text = 'system_directory = "~/sys"\nlibretro_directory="/cores"\n';
    assert.equal(cfgValue(text, 'system_directory'), '~/sys');
    assert.equal(cfgValue(text, 'libretro_directory'), '/cores');
    assert.equal(cfgValue(text, 'system'), null, 'a key prefix does not match');
    assert.equal(cfgValue('a = 1\na = "2"\n', 'a'), '1', 'unquoted taken as it is; the first occurrence wins');
    assert.equal(cfgValue(null, 'a'), null);
});

test('buildIni — sections in order, booleans as true/false, an array repeats the key; iniValue reads it back', () => {
    const text = buildIni({ UI: { A: true, B: 3 }, GameList: { RecursivePaths: ['/g/psx', '/g/ps2'] } });
    assert.equal(text, '[UI]\nA = true\nB = 3\n\n[GameList]\nRecursivePaths = /g/psx\nRecursivePaths = /g/ps2\n');
    assert.equal(iniValue(text, 'UI', 'A'), 'true');
});
