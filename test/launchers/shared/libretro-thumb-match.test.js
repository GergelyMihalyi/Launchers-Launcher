'use strict';

// lib/launchers/shared/libretro-thumb-match.js — which libretro-thumbnails file belongs to a playlist item (label → ROM file name → short
// name → the base game).

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    romFileStem, thumbShortKey, buildThumbLookup, pickThumbName, blindThumbNames,
} = require('../../../lib/launchers/shared/libretro-thumb-match.js');

test('romFileStem — the archive member, else the file, without extension', () => {
    assert.equal(romFileStem('/roms/nes/1942 (Japan, USA).zip#1942 (Japan, USA) (En).nes'), '1942 (Japan, USA) (En)');
    assert.equal(romFileStem('/roms/snes/F-Zero (USA).sfc'), 'F-Zero (USA)');
    assert.equal(romFileStem(undefined), '');
});

test('thumbShortKey — tags off, case-folded, RetroArch\'s cleanup (the repo\'s TOSEC names keep their `&`)', () => {
    assert.equal(thumbShortKey('Metal Mech - Man & Machine (1991-03)(Jaleco)(US)'), 'metal mech - man _ machine');
    assert.equal(thumbShortKey('Wizards _ Warriors (USA) [!]'), 'wizards _ warriors');
});

test('pickThumbName — the label first, then the ROM\'s file name (the publisher-tagged NES label)', () => {
    const lk = buildThumbLookup(['1942 (Japan, USA) (En)', 'F-Zero (USA)', 'Wizards _ Warriors (USA)']);
    assert.equal(pickThumbName(lk, { label: 'F-Zero (USA)', romPath: '/x.sfc' }), 'F-Zero (USA)');
    assert.equal(pickThumbName(lk, {
        label: '1942 (Japan, USA) (Capcom)', romPath: '/n/1942.zip#1942 (Japan, USA) (En).nes',
    }), '1942 (Japan, USA) (En)');
    // the label's `&` through RetroArch's rule
    assert.equal(pickThumbName(lk, { label: 'Wizards & Warriors (USA)' }), 'Wizards _ Warriors (USA)');
    assert.equal(pickThumbName(lk, { label: 'Nothing (USA)', romPath: '/n/Nothing.nes' }), null);
});

test('pickThumbName — by short name: the ROM\'s own tags, no hack / beta, then USA › World › Europe › Japan', () => {
    const lk = buildThumbLookup([
        'Winter Games (Europe)', 'Winter Games (USA)', 'Winter Games (USA) (Beta)', 'Winter Games (USA) [h]',
        'Xevious (Japan) (En)', 'Xevious (USA) (Proto)',
        'Metal Mech - Man & Machine (1991-03)(Jaleco)(US)', 'Metal Mech - Man & Machine (1991-03)(Jaleco)(US)[b]',
    ]);
    // "Rev A" is not listed: the region decides
    assert.equal(pickThumbName(lk, { label: 'Winter Games Rev PRG1 (USA)', romPath: '/w.zip#Winter Games (USA) (Rev A).nes' }),
        'Winter Games (USA)');
    assert.equal(pickThumbName(lk, { label: 'Winter Games (Europe) (Rev 1)' }), 'Winter Games (Europe)');
    assert.equal(pickThumbName(lk, { label: 'Xevious (Namco) (Japan)', romPath: '/x.zip#Xevious (Japan).nes' }), 'Xevious (Japan) (En)');
    // a prototype ROM may take a prototype picture
    assert.equal(pickThumbName(lk, { label: 'Xevious (USA) (Proto 2)' }), 'Xevious (USA) (Proto)');
    // the TOSEC-style name with a raw `&` — returned as listed
    assert.equal(pickThumbName(lk, { label: 'Metal Mech - Man & Machine (Jaleco) (USA)' }), 'Metal Mech - Man & Machine (1991-03)(Jaleco)(US)');
});

test('pickThumbName — no picture of its own → the base game: a hack\'s `[h][<game>]` tag, the title without its written-in revision', () => {
    const lk = buildThumbLookup([
        'Super Mario Bros. (Europe)', 'Super Mario Bros. (World)', 'Super Mario Bros. (1985-09-13)(Nintendo)(JP-US)[h][iNES title]',
        'Star Fox (Japan)', 'Star Fox (USA) (Rev 2)', 'Star Fox (USA)',
        'Final Fantasy III (USA) (Beta)', 'Final Fantasy III (USA)',
        'Bible Adventures (USA)', 'Mr. Nutz (Europe)', 'Coded Arms - Contagion (Japan)', 'Hammer Bros. (Japan)',
    ]);
    // the hack's base game — a clean picture (no other hack's), the region order; a qualifier after the name is dropped
    assert.equal(pickThumbName(lk, { label: 'Super Purin Bros. (Yuifa) (Japan)[h][Super Mario Bros.]', romPath: '/n/Super Purin Bros.nes' }),
        'Super Mario Bros. (World)');
    assert.equal(pickThumbName(lk, { label: 'SMB Squid Eyeballs! (Banedon)[h][Super Mario Bros. Eu]' }), 'Super Mario Bros. (World)');
    assert.equal(pickThumbName(lk, { label: 'Mario X (Teppe)[h][Super Mario Bros., iNES title]' }), 'Super Mario Bros. (World)');
    // the hack's base game wins over its own title stripped of the version
    assert.equal(pickThumbName(lk, { label: 'Hammer Bros. v0.50beta (YY) (Japan)[h][Super Mario Bros. no title]' }),
        'Super Mario Bros. (World)');
    // a dump note after the hack flag is not a game
    assert.equal(pickThumbName(lk, { label: 'Some Hack (Japan)[h][enlarged rom]' }), null);
    // GoodTools-style revision / version in the title: the label's own tags rank the original's pictures
    assert.equal(pickThumbName(lk, { label: 'Star Fox Rev 0 (Nintendo) (USA) (Alt 1)', romPath: '/s/Starfox.SMC' }), 'Star Fox (USA)');
    assert.equal(pickThumbName(lk, { label: 'Final Fantasy III Rev 0 (Square) (USA)[tr zh]' }), 'Final Fantasy III (USA)');
    assert.equal(pickThumbName(lk, { label: 'Bible Adventures v5.0 (Wisdom Tree) (USA)[f checksum][p]' }), 'Bible Adventures (USA)');
    // a subtitle is a different game (a sequel), never cut / extended
    assert.equal(pickThumbName(lk, { label: 'Mr. Nutz - Hoppin\' Mad (Europe) (Proto)' }), null);
    assert.equal(pickThumbName(lk, { label: 'Coded Arms (Asia) (En,Ja) (v1.01)' }), null);
});

test('blindThumbNames — the cleaned label, then the ROM file name, once each', () => {
    assert.deepEqual(blindThumbNames({ label: 'A & B (USA)', romPath: '/r/A & B (USA) (En).zip#A & B (USA) (En).nes' }),
        ['A _ B (USA)', 'A _ B (USA) (En)']);
    assert.deepEqual(blindThumbNames({ label: 'F-Zero (USA)', romPath: '/r/F-Zero (USA).sfc' }), ['F-Zero (USA)']);
});
