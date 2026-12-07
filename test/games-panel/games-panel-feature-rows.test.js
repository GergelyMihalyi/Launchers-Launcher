'use strict';

// renderer/games-panel/games-panel-feature-rows.js — the per-game env features' table (details rows + cover badges).

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const fs = require('fs');
const path = require('path');
const { GAME_FEATURE_ROWS, gameFeatureSelect, gameFeatureBadges } = requireRenderer('games-panel/games-panel-feature-rows.js');

const dir = path.join(__dirname, '..', '..', 'renderer', 'games-panel');

test('every ✕ target belongs to one row, and the feature file really offers a details row with that id', () => {
    const ids = GAME_FEATURE_ROWS.flatMap((f) => Object.keys(f.select));
    assert.equal(new Set(ids).size, ids.length, 'a row id in two features');
    const src = fs.readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
    for (const id of ids) {
        assert.equal(typeof gameFeatureSelect(id), 'function', id);
        assert.ok(src.includes(`id: '${id}'`), `no details row offers '${id}'`);
    }
    for (const id of ['launch', 'hide', 'options', 'back', 'toString', '']) assert.equal(gameFeatureSelect(id), null, id);
});

test('gameFeatureBadges — right to left in the table order (frame generation rightmost)', () => {
    const key = 'pcsx2-game-K';
    requireRenderer('games-panel/games-panel-frame-gen.js').setFrameGenState(null, { [key]: true });
    requireRenderer('games-panel/games-panel-mangohud.js').setMangohudBadgeData({ defaultOn: false, games: { [key]: true }, src: null });
    requireRenderer('games-panel/games-panel-proton.js').setProtonBadgeData({ games: new Set([key]), src: null });
    const order = [...gameFeatureBadges(key).matchAll(/src="assets\/icons\/([\w-]+)\.svg"/g)].map((m) => m[1]);
    assert.deepEqual(order, ['proton-badge', 'mangohud-badge', 'frame-gen-duck']);
});
