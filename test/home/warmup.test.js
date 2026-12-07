'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { requireRenderer } = require('../helpers/renderer-env.js');
const { warmupAction, applyWarmupState, WARMUP_SHOW_DELAY_MS } = requireRenderer('home/warmup.js');

// The indicator is the stub DOM's #warmupSpinner; every test ends with the run over (no timer pending, hidden), so they share the module.
const spinner = document.getElementById('warmupSpinner');
spinner.hidden = true;

test('warmupAction — the decision table', () => {
    assert.equal(warmupAction(true, false, false), 'schedule', 'a starting run → scheduled display');
    assert.equal(warmupAction(true, true, false), 'none', 'already scheduled');
    assert.equal(warmupAction(true, false, true), 'none', 'already visible');
    assert.equal(warmupAction(false, true, false), 'cancel', 'ended during the delay → never flashes up');
    assert.equal(warmupAction(false, false, true), 'hide');
    assert.equal(warmupAction(false, false, false), 'none');
});

test('applyWarmupState — the indicator appears only after the delay, disappears at the end', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    applyWarmupState({ running: true, done: 0, total: 5 });
    assert.equal(spinner.hidden, true, 'still hidden before the delay');
    t.mock.timers.tick(WARMUP_SHOW_DELAY_MS - 1);
    assert.equal(spinner.hidden, true);
    t.mock.timers.tick(1);
    assert.equal(spinner.hidden, false, 'visible after the delay');
    applyWarmupState({ running: true, done: 3, total: 5 });
    assert.equal(spinner.hidden, false, 'the intermediate state does not hide it');
    applyWarmupState({ running: false, done: 5, total: 5 });
    assert.equal(spinner.hidden, true, 'hidden at the end');
});

test('applyWarmupState — a run shorter than the delay never flashes up', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    applyWarmupState({ running: true, done: 0, total: 5 });
    t.mock.timers.tick(100);
    applyWarmupState({ running: false, done: 5, total: 5 });
    t.mock.timers.tick(WARMUP_SHOW_DELAY_MS * 2);
    assert.equal(spinner.hidden, true);
});

test('applyWarmupState — a missing/empty state does not throw', () => {
    assert.doesNotThrow(() => applyWarmupState(undefined));
    assert.doesNotThrow(() => applyWarmupState(null));
});
