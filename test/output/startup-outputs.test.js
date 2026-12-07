'use strict';

// `applyStartupOutputs`: a missing startup sink starts a BACKGROUND wait (the returned promise does not wait for it).
// `powerOnTvVerified` / `maybePowerOnTv`: the CEC power-on is checked by the TV's reported power state and repeated without an answer.

const test = require('node:test');
const assert = require('node:assert/strict');

const audio = require('../../lib/output/audio.js');
const cec = require('../../lib/output/cec.js');
const displays = require('../../lib/output/displays.js');
const startupOutputs = require('../../lib/output/startup-outputs.js');

function stub(obj, name, fn) {
    const orig = obj[name];
    obj[name] = fn;
    return () => { obj[name] = orig; };
}

async function run(applied) {
    const calls = { wait: [] };
    const restore = [
        stub(displays, 'listMonitors', async () => []),
        stub(displays, 'captureDesktopSnapshot', async () => {}),
        stub(displays, 'readDisplayConfig', () => ({ monitor: null, sink: 'tv-sink' })),
        stub(audio, 'applyStartupSink', async () => applied),
        stub(audio, 'waitForStartupSink', () => { calls.wait.push('tv-sink'); return new Promise(() => {}); }),
    ];
    try {
        await startupOutputs.applyStartupOutputs(() => {});
    } finally {
        restore.forEach((r) => r());
    }
    return calls;
}

test('sink missing → the wait starts in the background and does not block', async () => {
    const calls = await run(false); // resolves although the (stub) wait never settles
    assert.deepEqual(calls.wait, ['tv-sink']);
});

test('sink applied → no wait', async () => {
    const calls = await run(true);
    assert.deepEqual(calls.wait, []);
});

// --- the verified CEC power-on ---

const noSleep = async () => {};

// `answers`: what the TV reports after each attempt (null = no answer); `powerOn`: the stub of cec.powerOnTv.
async function powerOn(answers, { powerOnFn, tries = 3, cfg = null } = {}) {
    const calls = { powerOn: [], query: [], log: [] };
    const queue = [...answers];
    const restore = [
        stub(cec, 'powerOnTv', powerOnFn || (async (target) => { calls.powerOn.push(target); })),
        stub(cec, 'queryPowerStatus', async (target) => { calls.query.push(target); return queue.length ? queue.shift() : null; }),
    ];
    if (cfg) {
        restore.push(
            stub(cec, 'cecAvailable', async () => true),
            stub(cec, 'cecAdapterConnector', async () => 'DP-3'),
            stub(displays, 'readDisplayConfig', () => cfg),
        );
    }
    try {
        const log = (m) => calls.log.push(m);
        calls.result = cfg
            ? await startupOutputs.maybePowerOnTv(log, { sleep: noSleep, tries })
            : await startupOutputs.powerOnTvVerified(5, log, { sleep: noSleep, tries });
    } finally {
        restore.forEach((r) => r());
    }
    return calls;
}

test('powerOnTvVerified — the TV reports waking after the first attempt: one power-on, done', async () => {
    const calls = await powerOn(['to-on']);
    assert.equal(calls.result, true);
    assert.deepEqual(calls.powerOn, [5]);
    assert.deepEqual(calls.query, [5], 'the state of the same CEC target is asked');
    assert.match(calls.log.join('\n'), /the TV reports "to-on" \(attempt 1\/3\)/);
});

test('powerOnTvVerified — no answer / standby: sent again until the TV reports on', async () => {
    const calls = await powerOn([null, 'standby', 'on']);
    assert.equal(calls.result, true);
    assert.equal(calls.powerOn.length, 3);
    assert.match(calls.log.join('\n'), /reports nothing \(attempt 1\/3\)[\s\S]*reports "standby" \(attempt 2\/3\)[\s\S]*reports "on" \(attempt 3\/3\)/);
});

test('powerOnTvVerified — never answers: gives up after `tries` attempts, false', async () => {
    const calls = await powerOn([], { tries: 2 });
    assert.equal(calls.result, false);
    assert.equal(calls.query.length, 2);
});

test('powerOnTvVerified — a failing power-on command is logged, the state is still asked and the attempt repeated', async () => {
    let n = 0;
    const calls = await powerOn([null, 'on'], { powerOnFn: async () => { n += 1; if (n === 1) throw new Error('cec-ctl gone'); } });
    assert.equal(calls.result, true);
    assert.equal(n, 2);
    assert.match(calls.log.join('\n'), /TV power-on \(CEC\) error: cec-ctl gone/);
});

test('maybePowerOnTv — the startup monitor is the CEC adapter: the verified power-on runs', async () => {
    const calls = await powerOn([null, 'to-on'], { cfg: { monitor: 'DP-3', cecTarget: 0 } });
    assert.deepEqual(calls.powerOn, [0, 0]);
    assert.match(calls.log[0], /TV power-on over CEC \(startup monitor = CEC adapter: DP-3\)/);
});

test('maybePowerOnTv — another startup monitor: no power-on, no query', async () => {
    const calls = await powerOn(['on'], { cfg: { monitor: 'HDMI-A-1' } });
    assert.deepEqual(calls.powerOn, []);
    assert.deepEqual(calls.query, []);
    assert.match(calls.log.join(), /TV power-on skipped \(startup monitor: HDMI-A-1, CEC adapter: DP-3\)/);
});
