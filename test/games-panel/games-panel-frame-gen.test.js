'use strict';

// renderer/games-panel/games-panel-frame-gen.js — the pure helpers of the details view's frame-generation row.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const {
    nextFrameGenMultiplier, frameGenLauncherId, frameGenRowLabel, frameGenTooFast, frameGenFpsLimit, formatHz,
} = requireRenderer('games-panel/games-panel-frame-gen.js');

const t = (k) => ({ 'games.detailsFrameGen': 'FG', 'games.frameGenOff': 'off', 'games.frameGenNotReady': 'not set up' }[k] || k);

test('the ✕ cycle: off → 2 → 3 → 4 → off; an unknown value restarts at off', () => {
    assert.deepEqual([0, 2, 3, 4].map(nextFrameGenMultiplier), [2, 3, 4, 0]);
    assert.equal(nextFrameGenMultiplier(7), 0);
});

test('frameGenLauncherId — a custom ROM source runs in its own launcher', () => {
    assert.equal(frameGenLauncherId({ kind: 'pcsx2' }), 'pcsx2');
    assert.equal(frameGenLauncherId({ kind: 'retroarch', params: { path: '/x' } }), 'retroarch');
    assert.equal(frameGenLauncherId({ kind: 'custom', params: { launcherId: 'custom-x' } }), 'custom-x');
    assert.equal(frameGenLauncherId(null), '');
});

test('frameGenRowLabel — loading / off / on / on but not ready', () => {
    assert.equal(frameGenRowLabel({ multiplier: null }, t), 'FG: …');
    assert.equal(frameGenRowLabel({ multiplier: 0, ready: false }, t), 'FG: off');
    assert.equal(frameGenRowLabel({ multiplier: 3, ready: true }, t), 'FG: 3×');
    assert.equal(frameGenRowLabel({ multiplier: 2, ready: false }, t), 'FG: 2× — not set up');
});

test('frameGenTooFast — a 60 fps game × the multiplier over the refresh rate; unknown refresh / off → no warning', () => {
    assert.equal(frameGenTooFast(60, 2), true);
    assert.equal(frameGenTooFast(120, 2), false);
    assert.equal(frameGenTooFast(119.88, 2), false); // 1% tolerance
    assert.equal(frameGenTooFast(120, 3), true);
    assert.equal(frameGenTooFast(240, 4), false);
    assert.equal(frameGenTooFast(null, 2), false);
    assert.equal(frameGenTooFast(60, 0), false);
});

test('frameGenFpsLimit / formatHz', () => {
    assert.equal(frameGenFpsLimit(60, 2), 30);
    assert.equal(frameGenFpsLimit(59.94, 2), 30);
    assert.equal(frameGenFpsLimit(144, 3), 48);
    assert.equal(formatHz(120), '120');
    assert.equal(formatHz(59.94), '59.94');
});

test('frameGenRowLabel — too fast for the display: the warning; not set up wins over it', () => {
    const tt = (k, p) => (k === 'games.frameGenTooFast' ? `slows (${p.hz} Hz)` : t(k));
    assert.equal(frameGenRowLabel({ multiplier: 2, ready: true, refresh: 60 }, tt), 'FG: 2× — slows (60 Hz)');
    assert.equal(frameGenRowLabel({ multiplier: 2, ready: true, refresh: 120 }, tt), 'FG: 2×');
    assert.equal(frameGenRowLabel({ multiplier: 2, ready: false, refresh: 60 }, tt), 'FG: 2× — not set up');
    assert.equal(frameGenRowLabel({ multiplier: 0, ready: true, refresh: 60 }, tt), 'FG: off');
});

test('frameGenRowKey — RetroArch by ROM path (unified launch / favorite row), otherwise the favorite key', () => {
    const { frameGenRowKey } = requireRenderer('games-panel/games-panel-frame-gen.js');
    assert.equal(frameGenRowKey({ launch: { kind: 'retroarch', params: { system: 'S', path: '/r/a.sfc' } } }, 'retroarch:S:a'), 'retroarch-rom:/r/a.sfc');
    assert.equal(frameGenRowKey({ kind: 'retroarch', params: { path: '/r/b.sfc' } }, 'retroarch:S:b'), 'retroarch-rom:/r/b.sfc');
    assert.equal(frameGenRowKey({ launch: { kind: 'retroarch', params: {} } }, 'k'), '');
    assert.equal(frameGenRowKey({ type: 'duckstation' }, 'duckstation-game-SLUS-00402'), 'duckstation-game-SLUS-00402');
    assert.equal(frameGenRowKey({ type: 'game' }, ''), '');
});

test('frameGenBadge + frameGenDetailsActions — the duck only for a game that has it on; "Set up…" only while on and not ready', () => {
    const m = requireRenderer('games-panel/games-panel-frame-gen.js');
    m.setFrameGenState(null, { 'duckstation-game-A': 2 });
    assert.match(m.frameGenBadge('duckstation-game-A'), /^<img class="fg-duck" src="assets\/icons\/frame-gen-duck\.svg"/);
    assert.equal(m.frameGenBadge('duckstation-game-B'), '');
    assert.equal(m.frameGenBadge(''), '');
    m.setFrameGenState(null, { 'duckstation-game-A': 2 }, 'file:///s/appcache/librarycache/993090/logo.png');
    assert.match(m.frameGenBadge('duckstation-game-A'), /^<img class="fg-duck fg-logo" src="file:\/\/\/s\/appcache\/librarycache\/993090\/logo\.png"/);
    m.setFrameGenState(null, { 'duckstation-game-A': 2 });
    assert.deepEqual(m.frameGenDetailsActions(t), []);
    m.setFrameGenState({ multiplier: 2, ready: false, unsupported: false }, {});
    assert.deepEqual(m.frameGenDetailsActions(t).map((r) => r.id), ['framegen', 'framegen-flow', 'framegen-setup']);
    m.setFrameGenState({ multiplier: 0, ready: false, unsupported: false }, {});
    assert.deepEqual(m.frameGenDetailsActions(t).map((r) => r.id), ['framegen']);
    m.setFrameGenState({ multiplier: 2, ready: false, unsupported: true }, {});
    assert.deepEqual(m.frameGenDetailsActions(t).map((r) => r.id), ['framegen']);
    assert.match(m.frameGenDetailsActions((k) => k)[0].label, /games\.frameGenUnsupported/);
    m.setFrameGenState(null, {});
});

test('a PC (Heroic) game: no "slows down" warning, an FPS cap row while frame generation is on (value from the display)', () => {
    const m = requireRenderer('games-panel/games-panel-frame-gen.js');
    const tt = (k, p) => (k === 'games.frameGenFpsCapOn' ? `on (${p.fps} fps)` : ({ 'games.frameGenFpsCap': 'Cap', 'settings.valueOff': 'off' }[k] || t(k)));
    const pc = { multiplier: 2, ready: true, unsupported: false, refresh: 60, pc: true, cappable: true, fpsCap: true };
    assert.equal(m.frameGenRowLabel(pc, tt), 'FG: 2×', 'no slowdown warning for a PC game');
    assert.match(m.frameGenRowLabel({ ...pc, pc: false }, tt), /games\.frameGenTooFast/);
    m.setFrameGenState(pc, {});
    assert.deepEqual(m.frameGenDetailsActions(tt).map((r) => r.id), ['framegen', 'framegen-flow', 'framegen-fpscap']);
    assert.equal(m.frameGenDetailsActions(tt)[2].label, 'Cap: on (30 fps)');
    assert.equal(m.frameGenFpsCapLabel({ ...pc, fpsCap: false }, tt), 'Cap: off');
    assert.equal(m.frameGenFpsCapLabel({ ...pc, refresh: null }, tt), 'Cap: on (? fps)');
    m.setFrameGenState({ ...pc, multiplier: 0 }, {});
    assert.deepEqual(m.frameGenDetailsActions(tt).map((r) => r.id), ['framegen'], 'frame generation off → no cap row');
    m.setFrameGenState({ ...pc, pc: false, cappable: false }, {});
    assert.deepEqual(m.frameGenDetailsActions(tt).map((r) => r.id), ['framegen', 'framegen-flow'], 'an emulator game has no cap row');
    m.setFrameGenState(null, {});
});

test('a game whose next launch goes without its env (RecompLauncher asks for the game files first): the row, the step and the launch say so', () => {
    const m = requireRenderer('games-panel/games-panel-frame-gen.js');
    const tt = (k) => ({ 'games.frameGenAfterSetup': 'after setup', 'toast.frameGenAfterSetup': 'SETUP FIRST' }[k] || t(k));
    const row = { multiplier: 2, ready: true, unsupported: false, refresh: 60, pc: true, cappable: false, fpsCap: true, envBlocked: 'setup' };
    assert.equal(m.frameGenRowLabel(row, tt), 'FG: 2× — after setup');
    assert.equal(m.frameGenRowLabel({ ...row, multiplier: 0 }, tt), 'FG: off', 'off → nothing to hold back');
    assert.equal(m.frameGenRowLabel({ ...row, ready: false }, tt), 'FG: 2× — not set up', 'not ready says that first');
    m.setFrameGenState(row, {});
    assert.equal(m.frameGenLaunchNotice(tt), 'SETUP FIRST');
    m.setFrameGenState({ ...row, envBlocked: '' }, {});
    assert.equal(m.frameGenLaunchNotice(tt), '');
    m.setFrameGenState({ ...row, multiplier: 0 }, {});
    assert.equal(m.frameGenLaunchNotice(tt), '');
    m.setFrameGenState(null, {});
    assert.equal(m.frameGenLaunchNotice(tt), '');
});

test('a RecompLauncher game: a PC game without the FPS cap (a native Vulkan recomp does not read the DXVK cap) — no warning, no cap row', () => {
    const m = requireRenderer('games-panel/games-panel-frame-gen.js');
    const { PC_GAME_LAUNCHERS } = require('../../lib/launch/game-launch-env.js');
    assert.deepEqual(m.FRAME_GEN_PC_LAUNCHERS, [...PC_GAME_LAUNCHERS], 'mirror of the main-side list');
    assert.ok(m.FRAME_GEN_FPS_CAP_LAUNCHERS.every((id) => m.FRAME_GEN_PC_LAUNCHERS.includes(id)));
    assert.ok(m.FRAME_GEN_PC_LAUNCHERS.includes('recomplauncher') && !m.FRAME_GEN_FPS_CAP_LAUNCHERS.includes('recomplauncher'));
    const recomp = { multiplier: 4, ready: true, unsupported: false, refresh: 60, pc: true, cappable: false, fpsCap: true };
    assert.equal(m.frameGenRowLabel(recomp, t), 'FG: 4×', 'no slowdown warning');
    m.setFrameGenState(recomp, {});
    assert.deepEqual(m.frameGenDetailsActions(t).map((r) => r.id), ['framegen', 'framegen-flow']);
    m.setFrameGenState(null, {});
});

test('flow scale row: 100% → 75% → 50% → 25% → 100%, the default marked; only while frame generation is on', () => {
    const m = requireRenderer('games-panel/games-panel-frame-gen.js');
    assert.deepEqual(m.FRAME_GEN_FLOW_SCALES.map(m.nextFrameGenFlowScale), [0.75, 0.5, 0.25, 1]);
    assert.equal(m.nextFrameGenFlowScale(0.9), 0.75, 'an unknown value → the step after the default');
    const tt = (k) => ({ 'games.frameGenFlowScale': 'Flow', 'games.frameGenFlowScaleDefault': 'default' }[k] || t(k));
    assert.equal(m.frameGenFlowScaleLabel({ flowScale: 1 }, tt), 'Flow: 100% (default)');
    assert.equal(m.frameGenFlowScaleLabel({ flowScale: 0.75 }, tt), 'Flow: 75%');
    assert.equal(m.frameGenFlowScaleLabel({ flowScale: 0.25 }, tt), 'Flow: 25%');
    m.setFrameGenState({ multiplier: 3, ready: true, unsupported: false, flowScale: 0.5 }, {});
    assert.equal(m.frameGenDetailsActions(tt)[1].label, 'Flow: 50%');
    m.setFrameGenState({ multiplier: 0, ready: true, unsupported: false, flowScale: 0.5 }, {});
    assert.deepEqual(m.frameGenDetailsActions(tt).map((r) => r.id), ['framegen'], 'off → no flow scale row');
    m.setFrameGenState(null, {});
});
