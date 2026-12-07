'use strict';

// lib/launchers/shared/rom-variants.js — the duplicate / variant collapse of a ROM list. The label shapes are real ones from the RetroArch
// playlists of the machine (No-Intro + the NES database's "(Publisher) (Region)" naming).

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    parseRomLabel, collapseSameLabel, groupRomVariants, countRomEntries, romFileStems,
} = require('../../../lib/launchers/shared/rom-variants.js');

const key = (label) => parseRomLabel(label).key;
const best = (labels) => groupRomVariants(labels.map((label, i) => ({ label, path: `/r/${i}` })))[0].label;

test('parseRomLabel — the known tags come off the group key: region, language, revision, beta, alt, re-release, date, dump flags', () => {
    const k = 'aladdin';
    for (const label of [
        'Aladdin (USA)', 'Aladdin (Europe) (En,Fr,De)', 'Aladdin (Japan)', 'Aladdin (USA) (Beta)', 'Aladdin (USA) (Beta 2)',
        'Aladdin (USA) (Rev 1)', 'Aladdin (USA) (Rev A)', 'Aladdin (USA) (v1.1)', 'Aladdin (USA) (Alt 3)', 'Aladdin (USA) (Virtual Console)',
        'Aladdin (USA) (Proto) (1993-05-12)', 'Aladdin (USA, Europe)', 'Aladdin (JP-US)', 'Aladdin (USA) [b]', 'Aladdin (USA) [h2]',
        'Aladdin (World) (Pirate)', 'Aladdin (Asia) (Unl)', 'Aladdin (Japan) [T-En by RPGe]',
    ]) assert.equal(key(label), k, label);
});

test('parseRomLabel — an UNKNOWN parenthesis stays in the key: a publisher, a disc, a MAME set never merges with another game', () => {
    assert.equal(key('Willow (Capcom) (USA)'), 'willow (capcom)');
    assert.equal(key('Willow (Capcom) (Japan)'), key('Willow (Capcom) (USA)'), 'the same publisher in every region still groups');
    assert.notEqual(key('Tetris (Tengen) (USA)'), key('Tetris (Nintendo) (USA)'));
    assert.notEqual(key('Final Fantasy VII (USA) (Disc 1)'), key('Final Fantasy VII (USA) (Disc 2)'));
    assert.notEqual(key('Galaga (Namco rev. B)'), key('Galaga (Midway set 1)'));
    assert.equal(key('Custom Robo V2 (Japan)'), 'custom robo v2', 'a "V2" in the title is part of the name');
});

test('parseRomLabel — the NES database writes the revision into the title', () => {
    const a = parseRomLabel('Zelda II - The Adventure of Link Rev PRG0 (Nintendo) (Europe)');
    const b = parseRomLabel('Zelda II - The Adventure of Link Rev PRG2 (Nintendo) (Europe)');
    assert.equal(a.key, 'zelda ii - the adventure of link (nintendo)');
    assert.equal(b.key, a.key);
    assert.ok(b.revision > a.revision);
});

test('the representative: USA first, a release before a beta, English, the original before a re-release, the newest revision', () => {
    assert.equal(best(['Aladdin (Japan)', 'Aladdin (Europe)', 'Aladdin (USA)', 'Aladdin (France)']), 'Aladdin (USA)');
    assert.equal(best(['Aladdin (USA) (Beta)', 'Aladdin (Europe)']), 'Aladdin (Europe)', 'a released game beats a beta of the preferred region');
    assert.equal(best(['Sparkster (Japan)', 'Sparkster (Japan) (En)']), 'Sparkster (Japan) (En)');
    assert.equal(best(['Mega Man X (USA) (Virtual Console)', 'Mega Man X (USA)']), 'Mega Man X (USA)');
    assert.equal(best(['Street Fighter II Turbo (USA)', 'Street Fighter II Turbo (USA) (Rev 1)']), 'Street Fighter II Turbo (USA) (Rev 1)');
    assert.equal(best(['Wild Gunman (World)', 'Wild Gunman (Europe)']), 'Wild Gunman (World)');
    assert.equal(best(['Seiken Densetsu 3 (Japan)', 'Seiken Densetsu 3 (Japan) [T-En by Neill Corlett]']), 'Seiken Densetsu 3 (Japan) [T-En by Neill Corlett]');
    assert.equal(best(['Seiken Densetsu 3 (Japan)', 'Seiken Densetsu 3 (Japan) [tr zh MS emumax]']), 'Seiken Densetsu 3 (Japan)');
    assert.equal(best(['Contra (USA) [b]', 'Contra (USA) [h]', 'Contra (Japan)']), 'Contra (Japan)');
});

test('groupRomVariants — one entry per title with every member best first; a single game stays untouched', () => {
    const games = [
        { label: 'Aladdin (Europe)', path: '/eu', cover: null },
        { label: 'Axelay (USA)', path: '/ax', cover: '/c/ax.png' },
        { label: 'Aladdin (USA)', path: '/us', cover: '/c/us.png' },
    ];
    const out = groupRomVariants(games);
    assert.equal(out.length, 2);
    assert.deepEqual(out[0], {
        label: 'Aladdin (USA)', path: '/us', cover: '/c/us.png',
        variants: [{ label: 'Aladdin (USA)', path: '/us', cover: '/c/us.png' }, { label: 'Aladdin (Europe)', path: '/eu', cover: null }],
    });
    assert.equal(out[1], games[1], 'the group order follows the first occurrence; a lone game is the same object');
});

test('groupRomVariants — a pinned / collected variant is the representative', () => {
    const games = [{ label: 'Aladdin (USA)', path: '/us' }, { label: 'Aladdin (Europe)', path: '/eu' }];
    assert.equal(groupRomVariants(games, { preferLabels: new Set(['Aladdin (Europe)']) })[0].label, 'Aladdin (Europe)');
    assert.equal(groupRomVariants(games, { preferLabels: new Set(['Other (USA)']) })[0].label, 'Aladdin (USA)');
});

test('collapseSameLabel — the same label once: the file named like the label stays, else the first; an unlabeled item stays', () => {
    const games = [
        { label: 'Popful Mail (Japan)', path: '/snes/Featured Games/025 POPFUL MAIL.smc' },
        { label: 'Popful Mail (Japan)', path: '/sfc/GAMES/Popful Mail (Japan).zip#Popful Mail (Japan).sfc' },
        { label: 'Popful Mail (Japan)', path: '/sfc/0299 Beautiful girl swordsman.smc' },
        { path: '/no-label.sfc' },
        { label: 'Axelay (USA)', path: '/ax1.sfc' },
        { label: 'Axelay (USA)', path: '/ax2.sfc' },
    ];
    const out = collapseSameLabel(games);
    assert.deepEqual(out.map((g) => g.path), [
        '/sfc/GAMES/Popful Mail (Japan).zip#Popful Mail (Japan).sfc', '/no-label.sfc', '/ax1.sfc',
    ]);
});

test('collapseSameLabel — the copy carrying a per-ROM setting stays', () => {
    const games = [{ label: 'X (USA)', path: '/a/X (USA).sfc' }, { label: 'X (USA)', path: '/b/x.sfc' }];
    assert.equal(collapseSameLabel(games, { preferPaths: new Set(['/b/x.sfc']) })[0].path, '/b/x.sfc');
});

test('countRomEntries — equals the length of the collapsed list', () => {
    const labels = ['A (USA)', 'A (USA)', 'A (Europe)', 'B (Japan)', null, ''];
    const games = labels.map((label, i) => ({ label, path: `/${i}` }));
    assert.equal(countRomEntries(labels), collapseSameLabel(games).length);
    assert.equal(countRomEntries(labels, { grouped: true }), groupRomVariants(collapseSameLabel(games)).length);
    assert.equal(countRomEntries(labels, { grouped: true }), 4);
});

test('romFileStems — the archive and the member after `#`, without extension, lower case', () => {
    assert.deepEqual(romFileStems('/x/Street Fighter II Turbo.zip#Street Fighter II Turbo (U).sfc'),
        { archive: 'street fighter ii turbo', member: 'street fighter ii turbo (u)' });
    assert.deepEqual(romFileStems('/x/Mega Man.nes'), { archive: 'mega man', member: '' });
});
