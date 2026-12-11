'use strict';

// lib/output/monitor-switch.js — the startup monitor's switch: one at a time (the latest queued), the read-back check, the TV power-on
// before the switch, and the "Keep this display?" countdown with its restore (CEC wake + a second attempt) — against a live fake layout.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMonitorSwitch, activeNames } = require('../../lib/output/monitor-switch.js');

const MONITORS = [{ name: 'DP-3', label: 'DP-3 — 2560×1080' }, { name: 'HDMI-A-1', label: 'HDMI-A-1 — 3840×2160' }];

function makeHandlers(over = {}) {
    const calls = { sent: [], log: [], writeCfg: [], applyMonitor: [], powerOnTv: 0, restoreActive: [], moveWindow: [], order: [], follow: [] };
    let displayCfg = { monitor: null, sink: null, ...(over.displayCfg || {}) };
    const monitors = (over.monitors || MONITORS).map((m) => ({ ...m }));
    const h = createMonitorSwitch({
        displays: {
            // Live fake display state: apply/restore really switches `active` (the post-switch check — verifyLayout — reads it back).
            listMonitors: async () => monitors.map((m) => ({ ...m })),
            restoreActiveMonitors: async (names) => {
                calls.restoreActive.push(names);
                if (over.restoreResults && over.restoreResults.length) return over.restoreResults.shift();
                monitors.forEach((m) => { m.active = names.includes(m.name); });
                return true;
            },
            readDisplayConfig: () => ({ ...displayCfg }),
            writeDisplayConfig: (patch) => {
                calls.writeCfg.push(patch);
                displayCfg = { ...displayCfg, ...patch };
                return { ...displayCfg };
            },
            applyStartupMonitor: over.applyStartupMonitor || (async (name, log, opts) => {
                calls.applyMonitor.push({ name, opts });
                calls.order.push('apply');
                if (over.applyNoEffect) return; // KWin "did not accept it" — the check retries
                if (over.applyDelayMs) await new Promise((r) => setTimeout(r, over.applyDelayMs));
                monitors.forEach((m) => {
                    if (m.name === name) m.active = true;
                    else if (!opts.keepOthers) m.active = false;
                });
            }),
        },
        startupOutputs: {
            maybePowerOnTv: async () => {
                calls.powerOnTv += 1;
                calls.order.push('powerOn');
                calls.powerOnCfg = (calls.powerOnCfg || []).concat(displayCfg.monitor);
            },
        },
        revertRetryMs: 5,
        log: (m) => calls.log.push(m),
        sendToRenderer: (ch, payload) => calls.sent.push({ ch, payload }),
        confirmMs: over.confirmMs || 40,
        moveWindowToOutput: async (output) => { calls.moveWindow.push(output); return true; },
        startupSinkFollow: {
            follow: async (name) => { calls.follow.push(`follow:${name}`); },
            cancel: () => { calls.follow.push('cancel'); },
        },
    });
    return { h, calls };
}

test('activeNames — the active monitors in priority order, an unknown priority last', () => {
    assert.deepEqual(activeNames([
        { name: 'A', active: true, priority: 0 }, { name: 'B', active: true, priority: 2 }, { name: 'C', active: false, priority: 1 },
        { name: 'D', active: true, priority: 1 },
    ]), ['D', 'B', 'A']);
    assert.deepEqual(activeNames([]), []);
});

test('setStartupMonitor — writes, requests TV power-on, applies (keepOthers from the saved flag), replies with the label', async () => {
    const { h, calls } = makeHandlers({ displayCfg: { keepOtherMonitors: true } });
    await h.setStartupMonitor('HDMI-A-1');
    assert.deepEqual(calls.writeCfg, [{ monitor: 'HDMI-A-1' }]);
    assert.equal(calls.applyMonitor.length, 1);
    assert.equal(calls.applyMonitor[0].name, 'HDMI-A-1');
    assert.equal(calls.applyMonitor[0].opts.keepOthers, true);
    assert.equal(calls.powerOnTv, 1);
    // the power-on goes out BEFORE the output switch (sent after it, it was lost in production) and sees the config already written
    assert.deepEqual(calls.order, ['powerOn', 'apply']);
    assert.deepEqual(calls.powerOnCfg, ['HDMI-A-1']);
    assert.deepEqual(calls.sent, [{
        ch: 'monitor-config-changed', payload: { success: true, name: 'HDMI-A-1', label: 'HDMI-A-1 — 3840×2160' },
    }]);
});

test('setStartupMonitor — failure of the apply: success:false (the TV power-on, sent before it, stands — the TV was chosen)', async () => {
    const { h, calls } = makeHandlers({ applyStartupMonitor: async () => { throw new Error('kscreen-doctor timeout'); } });
    await h.setStartupMonitor('DP-3');
    assert.equal(calls.powerOnTv, 1);
    assert.deepEqual(calls.sent, [{ ch: 'monitor-config-changed', payload: { success: false, name: 'DP-3' } }]);
    assert.match(calls.log.join(), /Startup monitor switch error: kscreen-doctor timeout/);
});

// --- "Keep this display?" ---

const ACTIVE_DP3 = [
    { name: 'DP-3', label: 'DP-3 — 2560×1080', active: true, priority: 1 },
    { name: 'HDMI-A-1', label: 'HDMI-A-1 — 3840×2160', active: false, priority: 0 },
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('setStartupMonitor — switching to an already active monitor: no confirmation', async () => {
    const { h, calls } = makeHandlers({ monitors: ACTIVE_DP3 });
    await h.setStartupMonitor('DP-3');
    assert.equal(calls.sent[0].payload.confirmMs, undefined);
});

test('setStartupMonitor — to an inactive monitor: confirmMs, after confirmation no revert', async () => {
    const { h, calls } = makeHandlers({ monitors: ACTIVE_DP3, displayCfg: { monitor: 'DP-3' } });
    await h.setStartupMonitor('HDMI-A-1');
    assert.equal(calls.sent[0].payload.confirmMs, 40);
    h.confirmStartupMonitor();
    await sleep(70);
    assert.deepEqual(calls.restoreActive, []);
    assert.deepEqual(calls.writeCfg, [{ monitor: 'HDMI-A-1' }]);
});

test('setStartupMonitor — countdown expired: previous layout + previous config.monitor', async () => {
    const { h, calls } = makeHandlers({ monitors: ACTIVE_DP3, displayCfg: { monitor: 'DP-3' } });
    await h.setStartupMonitor('HDMI-A-1');
    await sleep(70);
    assert.deepEqual(calls.restoreActive, [['DP-3']]);
    assert.deepEqual(calls.writeCfg, [{ monitor: 'HDMI-A-1' }, { monitor: 'DP-3' }]);
    assert.deepEqual(calls.sent.at(-1), { ch: 'monitor-config-reverted', payload: { name: 'DP-3', reason: 'timeout' } });
});

test('revertStartupMonitor — ○ reverts immediately; without a pending switch a no-op', async () => {
    const { h, calls } = makeHandlers({ monitors: ACTIVE_DP3, confirmMs: 5000 });
    await h.revertStartupMonitor('user');
    assert.deepEqual(calls.restoreActive, []);
    await h.setStartupMonitor('HDMI-A-1');
    await h.revertStartupMonitor('user');
    assert.deepEqual(calls.restoreActive, [['DP-3']]);
    // config.monitor was not set -> reverts to null (deletion)
    assert.deepEqual(calls.writeCfg.at(-1), { monitor: null });
    assert.equal(calls.sent.at(-1).payload.reason, 'user');
});

test('abandonPendingMonitor — on exit only restores the config, without a timer', async () => {
    const { h, calls } = makeHandlers({ monitors: ACTIVE_DP3, displayCfg: { monitor: 'DP-3' }, confirmMs: 5000 });
    await h.setStartupMonitor('HDMI-A-1');
    h.abandonPendingMonitor();
    assert.deepEqual(calls.writeCfg.at(-1), { monitor: 'DP-3' });
    assert.deepEqual(calls.restoreActive, []);
    h.abandonPendingMonitor(); // idempotent
    assert.equal(calls.writeCfg.length, 2);
});

// --- Queued switching + verification (in production: 7 parallel switches → several active monitors) ---

test('setStartupMonitor — quick repeated requests: no parallel kscreen call, the last one wins', async () => {
    const { h, calls } = makeHandlers({ monitors: ACTIVE_DP3, applyDelayMs: 20, confirmMs: 5000 });
    const first = h.setStartupMonitor('HDMI-A-1');
    h.setStartupMonitor('DP-3');
    h.setStartupMonitor('HDMI-A-1');
    h.setStartupMonitor('DP-3'); // the very last one
    await first;
    assert.deepEqual(calls.applyMonitor.map((a) => a.name), ['HDMI-A-1', 'DP-3']);
    assert.equal(calls.writeCfg.at(-1).monitor, 'DP-3');
    h.abandonPendingMonitor();
});

test('setStartupMonitor — the chosen one is already the only active + saved: no kscreen, no CEC', async () => {
    const { h, calls } = makeHandlers({ monitors: ACTIVE_DP3, displayCfg: { monitor: 'DP-3' } });
    await h.setStartupMonitor('DP-3');
    assert.deepEqual(calls.applyMonitor, []);
    assert.equal(calls.powerOnTv, 0);
    assert.deepEqual(calls.sent, [{ ch: 'monitor-config-changed', payload: { success: true, name: 'DP-3', label: 'DP-3 — 2560×1080' } }]);
});

test('setStartupMonitor — if the switch has no effect, retries once and logs', async () => {
    const { h, calls } = makeHandlers({ monitors: ACTIVE_DP3, applyNoEffect: true, confirmMs: 5000 });
    await h.setStartupMonitor('HDMI-A-1');
    assert.equal(calls.applyMonitor.length, 2);
    assert.match(calls.log.join('\n'), /still active after the retry: DP-3/);
    h.abandonPendingMonitor();
});

test('setStartupMonitor — with keepOtherMonitors puts the window on the chosen output, without it does not', async () => {
    const keep = makeHandlers({ monitors: ACTIVE_DP3, displayCfg: { keepOtherMonitors: true }, confirmMs: 5000 });
    await keep.h.setStartupMonitor('HDMI-A-1');
    assert.deepEqual(keep.calls.moveWindow, ['HDMI-A-1']);
    keep.h.abandonPendingMonitor();

    const exclusive = makeHandlers({ monitors: ACTIVE_DP3, confirmMs: 5000 });
    await exclusive.h.setStartupMonitor('HDMI-A-1');
    assert.deepEqual(exclusive.calls.moveWindow, []); // KWin moves it off the disabled output by itself
    exclusive.h.abandonPendingMonitor();
});

// --- Waking the TV over CEC on revert (in production: a TV switched off during "Keep?" stayed dark) ---

const TV_ACTIVE = [
    { name: 'DP-2', label: 'DP-2 — TV', active: true, priority: 1 },
    { name: 'DP-3', label: 'DP-3 — 2560×1080', active: false, priority: 0 },
];

test('revertStartupMonitor — requests a CEC wake based on the written-back config (TV)', async () => {
    const { h, calls } = makeHandlers({ monitors: TV_ACTIVE, displayCfg: { monitor: 'DP-2' }, confirmMs: 5000 });
    await h.setStartupMonitor('DP-3');
    const before = calls.powerOnTv;
    await h.revertStartupMonitor('timeout');
    assert.equal(calls.powerOnTv, before + 1);
    assert.equal(calls.powerOnCfg.at(-1), 'DP-2', 'maybePowerOnTv sees the ALREADY written-back TV config');
    assert.deepEqual(calls.restoreActive, [['DP-2']]);
    assert.deepEqual(calls.sent.at(-1).payload, { name: 'DP-2', reason: 'timeout' });
});

test('revertStartupMonitor — the TV output appears only after the wake: the second attempt succeeds', async () => {
    const { h, calls } = makeHandlers({
        monitors: TV_ACTIVE, displayCfg: { monitor: 'DP-2' }, confirmMs: 5000, restoreResults: [false, true],
    });
    await h.setStartupMonitor('DP-3');
    await h.revertStartupMonitor('timeout');
    assert.equal(calls.restoreActive.length, 2);
    assert.deepEqual(calls.sent.at(-1).payload, { name: 'DP-2', reason: 'timeout' });
    assert.equal(calls.writeCfg.at(-1).monitor, 'DP-2');
});

test('revertStartupMonitor — the previous output is permanently unavailable: the visible monitor stays (config too)', async () => {
    const { h, calls } = makeHandlers({
        monitors: TV_ACTIVE, displayCfg: { monitor: 'DP-2' }, confirmMs: 5000, restoreResults: [false, false],
    });
    await h.setStartupMonitor('DP-3');
    await h.revertStartupMonitor('timeout');
    assert.equal(calls.writeCfg.at(-1).monitor, 'DP-3');
    assert.deepEqual(calls.sent.at(-1).payload, { name: 'DP-3', reason: 'timeout', kept: true });
});


test('startup sink follow — after a final switch; with "Keep?" only on ✕, never on a revert; a new switch cancels the old follow', async () => {
    const direct = makeHandlers({ monitors: MONITORS.map((m) => ({ ...m, active: true })) });
    await direct.h.setStartupMonitor('DP-3'); // already active: no confirmation → final at once
    assert.deepEqual(direct.calls.follow, ['cancel', 'follow:DP-3']);

    const confirmed = makeHandlers({ monitors: [{ ...MONITORS[0], active: true }, { ...MONITORS[1] }] });
    await confirmed.h.setStartupMonitor('HDMI-A-1');
    assert.deepEqual(confirmed.calls.follow, ['cancel'], 'pending: not yet');
    confirmed.h.confirmStartupMonitor();
    assert.deepEqual(confirmed.calls.follow, ['cancel', 'follow:HDMI-A-1']);

    const reverted = makeHandlers({ monitors: [{ ...MONITORS[0], active: true }, { ...MONITORS[1] }] });
    await reverted.h.setStartupMonitor('HDMI-A-1');
    await reverted.h.revertStartupMonitor('user');
    assert.deepEqual(reverted.calls.follow, ['cancel']);
});

test('startup sink follow — picking the current monitor again re-checks the sink (mends an old mismatch)', async () => {
    const { h, calls } = makeHandlers({ displayCfg: { monitor: 'DP-3' }, monitors: [{ ...MONITORS[0], active: true }, { ...MONITORS[1] }] });
    await h.setStartupMonitor('DP-3');
    assert.deepEqual(calls.order, [], 'no kscreen call, no CEC');
    assert.deepEqual(calls.follow, ['follow:DP-3']);
});
