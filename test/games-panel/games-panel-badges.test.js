'use strict';

// renderer/games-panel/games-panel-badges.js + the badge builders of the overlay / Proton files (put together by
// games-panel-feature-rows.js) — which cover gets which badge.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const se = requireRenderer('games-panel/games-panel-steam-env.js');
se.setSteamEnvState(null, ['20']); // steam-game-20's launch option runs the env wrapper, steam-game-10's does not
const mh = requireRenderer('games-panel/games-panel-mangohud.js');
const pr = requireRenderer('games-panel/games-panel-proton.js');
const badges = requireRenderer('games-panel/games-panel-badges.js');
// The games with frame generation on (the duck badge).
requireRenderer('games-panel/games-panel-frame-gen.js').setFrameGenState(null, { 'pcsx2-game-A': true, 'steam-game-20': true });

test('coverBadgeKeyTakesEnv — RetroArch ROMs and the sources that take env features; Steam only with the wrapper; not an unknown key', () => {
    assert.equal(badges.coverBadgeKeyTakesEnv('retroarch-rom:/r/x.sfc'), true);
    assert.equal(badges.coverBadgeKeyTakesEnv('heroic-game-abc'), true);
    assert.equal(badges.coverBadgeKeyTakesEnv('steam-game-10'), false);
    assert.equal(badges.coverBadgeKeyTakesEnv('steam-game-20'), true);
    assert.equal(badges.coverBadgeKeyTakesEnv('retroarch:SNES:Zelda'), false);
    assert.equal(badges.coverBadgeKeyTakesEnv(''), false);
});

test('mangohudBadge — own choice wins, the default only on games that take it; the machine icon, else our own', () => {
    mh.setMangohudBadgeData({ defaultOn: false, games: { 'pcsx2-game-A': true, 'pcsx2-game-B': false }, src: null });
    assert.match(mh.mangohudBadge('pcsx2-game-A'), /src="assets\/icons\/mangohud-badge\.svg"/);
    assert.equal(mh.mangohudBadge('pcsx2-game-C'), '');
    mh.setMangohudBadgeData({ defaultOn: true, games: { 'pcsx2-game-B': false }, src: 'file:///usr/share/m.svg' });
    assert.match(mh.mangohudBadge('pcsx2-game-C'), /class="cover-badge mh-badge" src="file:\/\/\/usr\/share\/m\.svg"/);
    assert.equal(mh.mangohudBadge('pcsx2-game-B'), '');
    assert.equal(mh.mangohudBadge('steam-game-1'), '');
    mh.setMangohudBadgeData({ defaultOn: true, games: {}, src: 'file:///usr/share/m.svg', tile: true });
    assert.match(mh.mangohudBadge('pcsx2-game-C'), /class="cover-badge mh-badge mh-tile"/);
});

test('mangohudBadge — the global default reaches a `freshEnv` source (RecompLauncher) too, not RPCS3', () => {
    mh.setMangohudBadgeData({ defaultOn: true, games: {}, src: null });
    assert.equal(badges.coverBadgeKeyTakesEnv('recomplauncher-game-totk'), true);
    assert.match(mh.mangohudBadge('recomplauncher-game-totk'), /mangohud-badge\.svg/);
    assert.equal(badges.coverBadgeKeyTakesEnv('rpcs3-game-BLUS1'), false);
});

test('protonBadge — only the listed games; the Steam logo cropped, else our own', () => {
    pr.setProtonBadgeData({ games: new Set(['heroic-game-abc']), src: null });
    assert.match(pr.protonBadge('heroic-game-abc'), /src="assets\/icons\/proton-badge\.svg"/);
    assert.equal(pr.protonBadge('heroic-game-x'), '');
    pr.setProtonBadgeData({ games: new Set(['heroic-game-abc']), src: 'file:///s/header.jpg' });
    assert.match(pr.protonBadge('heroic-game-abc'), /class="cover-badge proton-logo"/);
});

test('gameCoverBadges — one row, Proton / overlay / duck order; none → ""', () => {
    mh.setMangohudBadgeData({ defaultOn: false, games: { 'pcsx2-game-A': true }, src: null });
    pr.setProtonBadgeData({ games: new Set(), src: null });
    const html = badges.gameCoverBadges('pcsx2-game-A');
    assert.match(html, /^<span class="cover-badges"><img class="cover-badge" [^>]*><img class="fg-duck" [^>]*><\/span>$/);
    assert.equal(badges.gameCoverBadges('pcsx2-game-Z'), '');
    assert.equal(badges.gameCoverBadges(''), '');
});

test('gameCoverBadges — a Steam game: none without the wrapper in its launch option (nothing would reach the game)', () => {
    mh.setMangohudBadgeData({ defaultOn: false, games: { 'steam-game-10': true }, src: null });
    pr.setProtonBadgeData({ games: new Set(['steam-game-10']), src: null });
    assert.equal(badges.gameCoverBadges('steam-game-10'), '');
    assert.match(badges.gameCoverBadges('steam-game-20'), /fg-duck/);
});

test('steam-env row — label by state', () => {
    const t = (k) => k;
    assert.equal(se.steamEnvRowLabel(null, t), 'games.detailsSteamEnv: …');
    assert.equal(se.steamEnvRowLabel({ supported: true, wrapped: true }, t), 'games.detailsSteamEnv: games.steamEnvSet');
    assert.equal(se.steamEnvRowLabel({ supported: true, wrapped: false }, t), 'games.detailsSteamEnv: games.steamEnvMissing');
    assert.equal(se.steamEnvRowLabel({ supported: false }, t), 'games.detailsSteamEnv: games.steamEnvFlatpak');
    se.setSteamEnvState({ key: 'steam-game-1', info: { supported: true, wrapped: false } }, ['20']);
    assert.deepEqual(se.steamEnvDetailsActions(t).map((a) => a.id), ['steam-env']);
    se.setSteamEnvState(null, ['20']);
    assert.deepEqual(se.steamEnvDetailsActions(t), []);
});

test('steam-env row after ✕ — "on the clipboard" / "type it" + the note with the line; gone once Steam has the wrapper', () => {
    const t = (k) => k;
    const info = { supported: true, wrapped: false };
    assert.equal(se.steamEnvRowLabel(info, t, { text: 'x', copied: true }), 'games.detailsSteamEnv: games.steamEnvOnClipboard');
    assert.equal(se.steamEnvRowLabel(info, t, { text: 'x', copied: false }), 'games.detailsSteamEnv: games.steamEnvTypeIt');
    assert.equal(se.steamEnvRowLabel({ supported: true, wrapped: true }, t, { text: 'x', copied: true }), 'games.detailsSteamEnv: games.steamEnvSet');
    se.setSteamEnvState({ key: 'steam-game-1', info }, ['20'], { 1: { text: '/w.sh <b> %command%', copied: true } });
    assert.equal(se.steamEnvDetailsActions(t)[0].label, 'games.detailsSteamEnv: games.steamEnvOnClipboard');
    const note = se.steamEnvDetailsNote(t);
    assert.match(note, /games\.steamEnvPasteHow/);
    assert.match(note, /\/w\.sh &lt;b&gt; %command%/); // escaped
    assert.match(note, /games\.steamEnvSavedOnLaunch/);
    se.setSteamEnvState({ key: 'steam-game-1', info }, ['20'], { 1: { text: 'y', copied: false } });
    assert.match(se.steamEnvDetailsNote(t), /games\.steamEnvTypeHow/);
    se.setSteamEnvState({ key: 'steam-game-1', info: { supported: true, wrapped: true } }, ['20'], { 1: { text: 'y', copied: true } });
    assert.equal(se.steamEnvDetailsNote(t), '');
    se.setSteamEnvState({ key: 'steam-game-2', info }, ['20']);
    assert.equal(se.steamEnvDetailsNote(t), '');
    se.setSteamEnvState(null, ['20']);
});
