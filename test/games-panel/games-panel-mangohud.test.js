'use strict';

// renderer/games-panel/games-panel-mangohud.js — the pure helpers of the details view's performance-overlay row.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const {
    mangohudRowLabel, mangohudDetailsActions, setMangohudRow,
} = requireRenderer('games-panel/games-panel-mangohud.js');

const t = (k, p) => (p ? `${k}(${p.state})` : k);

test('mangohudRowLabel — loading / default (says which way) / on / off', () => {
    assert.equal(mangohudRowLabel({ mode: null }, t), 'games.detailsMangohud: …');
    assert.equal(mangohudRowLabel({ mode: 'default', defaultOn: true }, t), 'games.detailsMangohud: games.mangohudDefault(settings.valueOn)');
    assert.equal(mangohudRowLabel({ mode: 'off', defaultOn: true }, t), 'games.detailsMangohud: settings.valueOff');
});

test('mangohudDetailsActions — a row only while one is loaded', () => {
    setMangohudRow(null);
    assert.deepEqual(mangohudDetailsActions(t), []);
    setMangohudRow({ key: 'k', mode: 'on', defaultOn: false });
    assert.deepEqual(mangohudDetailsActions(t).map((r) => r.id), ['mangohud']);
    setMangohudRow(null);
});
