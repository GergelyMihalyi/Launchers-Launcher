'use strict';

// lib/launchers/duckstation-discsets.js — DuckStation's `discsets.yaml`: serial → its disc set.

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseDiscSets, discSetOf, discSetSerials } = require('../../lib/launchers/duckstation-discsets.js');

const SAMPLE = [
    '- name: "3x3 Eyes - Kyuusei Koushu"',
    '  localizedName: "サザン　アイズ"',
    '  saveName: "3x3 Eyes - Kyuusei Koushu (Japan)"',
    '  serials:',
    '    - SLPS-00071',
    '    - SLPS-00072',
    '- name: "Metal Gear Solid"',
    '  saveName: "Metal Gear Solid (Europe)"',
    '  serials:',
    '    - SLES-01370',
    '    - SLES-11370',
    '- name: "Metal Gear Solid"',
    '  saveName: "Metal Gear Solid (USA)"',
    '  serials:',
    '    - SLUS-00594',
    '    - SLUS-00776',
    '- name: "The \\"Quoted\\" Game"',
    '  serials:',
    '    - SLUS-10001',
    '    - SLUS-10002',
    '    - SLUS-10003',
    '- name: "Lonely"',
    '  serials:',
    '    - SLUS-20000',
    '',
].join('\n');

test('parseDiscSets — every serial points at its set; same-named regional sets stay apart; quotes unescaped; a 1-serial set dropped', () => {
    const sets = parseDiscSets(SAMPLE);
    assert.equal(sets.get('SLPS-00072').name, '3x3 Eyes - Kyuusei Koushu');
    assert.equal(sets.get('SLPS-00072').saveName, '3x3 Eyes - Kyuusei Koushu (Japan)');
    assert.strictEqual(sets.get('SLPS-00071'), sets.get('SLPS-00072'));
    assert.notEqual(sets.get('SLES-01370').key, sets.get('SLUS-00594').key);
    assert.equal(sets.get('SLUS-10002').name, 'The "Quoted" Game');
    assert.deepEqual(sets.get('SLUS-10003').serials, ['SLUS-10001', 'SLUS-10002', 'SLUS-10003']);
    assert.equal(sets.has('SLUS-20000'), false);
    assert.equal(parseDiscSets('').size, 0);
    assert.equal(parseDiscSets(null).size, 0);
});

test('discSetOf / discSetSerials — the merge key with the disc\'s place; all serials of the set (itself alone outside one)', () => {
    const sets = parseDiscSets(SAMPLE);
    assert.deepEqual(discSetOf(sets, 'SLUS-00776'), { key: sets.get('SLUS-00594').key, name: 'Metal Gear Solid', order: 1 });
    assert.equal(discSetOf(sets, 'SLUS-99999'), null);
    assert.equal(discSetOf(sets, null), null);
    assert.deepEqual(discSetSerials(sets, 'SLUS-00594'), ['SLUS-00594', 'SLUS-00776']);
    assert.deepEqual(discSetSerials(sets, 'SLUS-99999'), ['SLUS-99999']);
    assert.deepEqual(discSetSerials(sets, null), []);
});
