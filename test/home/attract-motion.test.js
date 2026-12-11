'use strict';

// renderer/home/attract-motion.js — the screensaver's bounce / spin as Web Animations timings: the triangle wave must put an icon exactly
// where the earlier frame-by-frame wall reflection did.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const { bounceTiming, spinTiming } = requireRenderer('home/attract-motion.js');

// Where the bounce of `bounceTiming` is after `t` seconds (the triangle wave the compositor plays).
function bouncePositionAt(pos, v, max, t) {
    const timing = bounceTiming(pos, v, max);
    if (!timing) return Math.min(Math.max(pos, 0), max);
    const leg = timing.durationMs / 1000;
    const phase = ((t - timing.delayMs / 1000) % (2 * leg) + 2 * leg) % (2 * leg);
    return phase <= leg ? (phase / leg) * max : (2 - phase / leg) * max;
}

// The frame-by-frame reflection the compositor animation replaced (one axis, between 0 and max).
function reflect(pos, v, max, seconds, dt = 1 / 240) {
    let p = pos;
    let vel = v;
    for (let t = 0; t < seconds - 1e-9; t += dt) {
        p += vel * dt;
        if (p < 0) { p = -p; vel = -vel; }
        if (p > max) { p = 2 * max - p; vel = -vel; }
    }
    return p;
}

test('bouncePositionAt — the triangle wave matches the frame-by-frame reflection (both directions, many bounces)', () => {
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 40; i++) {
        const max = 200 + rnd() * 1800;
        const pos = rnd() * max;
        const v = (rnd() < 0.5 ? -1 : 1) * (80 + rnd() * 70);
        const t = rnd() * 60;
        const expected = reflect(pos, v, max, t);
        assert.ok(Math.abs(bouncePositionAt(pos, v, max, t) - expected) < 1, `pos ${pos} v ${v} max ${max} t ${t}`);
    }
});

test('bounceTiming — one leg = max / speed; the start position + direction is the negative delay', () => {
    assert.deepEqual(bounceTiming(0, 100, 500), { durationMs: 5000, delayMs: -0 });
    assert.deepEqual(bounceTiming(250, 100, 500), { durationMs: 5000, delayMs: -2500 });       // half-way, going right
    assert.deepEqual(bounceTiming(250, -100, 500), { durationMs: 5000, delayMs: -7500 });      // half-way, going left (2nd leg)
    assert.deepEqual(bounceTiming(-20, 100, 500), { durationMs: 5000, delayMs: -0 });          // clamped into the box
    assert.equal(bounceTiming(10, 100, 0), null);                                              // no room (window narrower than the icon)
    assert.equal(bounceTiming(10, 0, 500), null);
    assert.equal(bouncePositionAt(-5, 100, 0, 3), 0);
});

test('spinTiming — period 360/|vr|; a negative speed spins in reverse from the same start angle', () => {
    assert.deepEqual(spinTiming(90, 45), { durationMs: 8000, delayMs: -2000, direction: 'normal' });
    assert.deepEqual(spinTiming(90, -45), { durationMs: 8000, delayMs: -6000, direction: 'reverse' });
    assert.deepEqual(spinTiming(450, 45), spinTiming(90, 45));
    assert.equal(spinTiming(0, 0), null);
});
