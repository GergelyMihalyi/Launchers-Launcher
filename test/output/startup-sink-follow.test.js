'use strict';

// lib/output/startup-sink-follow.js — after a final startup-monitor change the saved HDMI/DP startup sink follows the monitor: the new
// monitor's own sink (matched by its EDID name) becomes the startup and the default sink with a warning; none in time → only a warning;
// a non-HDMI sink, a sink kept alive beside kept monitors, a newer switch or a sink picked by hand meanwhile → nothing.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createStartupSinkFollow, followStep, isHdmiSinkName } = require('../../lib/output/startup-sink-follow.js');

const TV = { name: 'alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra2', description: 'HDMI 3 [LG TV SSCR2]', monitorName: 'LG TV SSCR2' };
const DESK = { name: 'alsa_output.pci-0000_0a_00.1.hdmi-stereo-extra3', description: 'HDMI 4 [SAMSUNG]', monitorName: 'SAMSUNG' };
const USB = { name: 'alsa_output.usb-Kingston_HyperX-00.analog-stereo', description: 'HyperX' };

test('isHdmiSinkName — by the node name, also for a sink that is gone', () => {
    assert.equal(isHdmiSinkName(TV.name), true);
    assert.equal(isHdmiSinkName(USB.name), false);
    assert.equal(isHdmiSinkName('bluez_output.AC_80_0A.1'), false);
});

test('followStep — the decision table', () => {
    const step = (stored, sinks, keepOthers = false, monitorName = 'LG TV SSCR2') => followStep({ stored, sinks, monitorName, keepOthers });
    assert.equal(step(null, [TV]), 'keep');
    assert.equal(step(USB.name, [TV]), 'keep', 'a USB / analog startup sink is never touched');
    assert.equal(step(TV.name, [TV, DESK]), 'keep', 'already the monitor\'s own');
    assert.deepEqual(step(DESK.name, [TV]), { sink: TV });
    assert.deepEqual(step(DESK.name, [TV, DESK]), { sink: TV }, 'the old monitor\'s sink still lingering does not matter without keepOthers');
    assert.equal(step(DESK.name, [TV, DESK], true), 'keep', 'with keepOtherMonitors a sink still present stays');
    assert.deepEqual(step(DESK.name, [TV], true), { sink: TV });
    assert.equal(step(DESK.name, [DESK]), 'wait', 'the TV\'s sink has not appeared yet');
    assert.equal(step(DESK.name, [TV, { ...TV, name: `${TV.name}x` }]), 'wait', 'two sinks of the same name: no guess');
    assert.equal(step(DESK.name, [TV], false, null), 'wait', 'no EDID name: no guess');
});

function makeFollow({ cfg = {}, lists = [], monitorName = 'LG TV SSCR2', setFails = false } = {}) {
    const calls = { sent: [], log: [], setSink: [], writeCfg: [], sleeps: 0 };
    let displayCfg = { monitor: 'DP-3', sink: DESK.name, ...cfg };
    const queue = lists.slice();
    let last = [];
    const f = createStartupSinkFollow({
        audio: {
            listAudioSinks: async () => { if (queue.length) last = queue.shift(); return last; },
            setAudioSink: async (n) => { if (setFails) throw new Error('pactl failed'); calls.setSink.push(n); },
        },
        displays: {
            readDisplayConfig: () => ({ ...displayCfg }),
            writeDisplayConfig: (patch) => { calls.writeCfg.push(patch); displayCfg = { ...displayCfg, ...patch }; return displayCfg; },
        },
        log: (m) => calls.log.push(m),
        sendToRenderer: (ch, payload) => calls.sent.push({ ch, payload }),
        monitorNameOf: async () => monitorName,
        intervalMs: 1,
        tries: 3,
        sleep: async () => { calls.sleeps += 1; },
    });
    return { f, calls, setCfg: (patch) => { displayCfg = { ...displayCfg, ...patch }; } };
}

test('follow — the TV\'s sink appears after the switch: saved, switched, warned', async () => {
    const { f, calls } = makeFollow({ lists: [[DESK, USB], [USB], [TV, USB]] });
    await f.follow('DP-3');
    assert.deepEqual(calls.setSink, [TV.name]);
    assert.deepEqual(calls.writeCfg, [{ sink: TV.name }]);
    assert.deepEqual(calls.sent, [{
        ch: 'audio-sink-changed', payload: { success: true, name: TV.name, description: TV.description, startupFollowed: true },
    }]);
    assert.equal(calls.sleeps, 2);
});

test('follow — no own sink in time and the saved one is gone: only the warning, the config stays', async () => {
    const { f, calls } = makeFollow({ lists: [[USB]] });
    await f.follow('DP-3');
    assert.deepEqual(calls.setSink, []);
    assert.deepEqual(calls.writeCfg, []);
    assert.deepEqual(calls.sent, [{ ch: 'audio-sink-changed', payload: { success: false, name: DESK.name, startupOrphan: true } }]);
    assert.match(calls.log.join(), /belongs to a monitor that is off/);
});

test('follow — nothing to do: USB startup sink / already the own sink / no saved sink (no list query, no message)', async () => {
    for (const cfg of [{ sink: USB.name }, { sink: null }]) {
        const { f, calls } = makeFollow({ cfg, lists: [[TV]] });
        await f.follow('DP-3');
        assert.deepEqual(calls.sent, []);
        assert.equal(calls.sleeps, 0);
    }
    const own = makeFollow({ cfg: { sink: TV.name }, lists: [[TV, DESK]] });
    await own.f.follow('DP-3');
    assert.deepEqual(own.calls.sent, []);
});

test('follow — a newer switch (cancel) or a sink picked by hand meanwhile ends the run silently', async () => {
    const a = makeFollow({ lists: [[DESK]] });
    const run = a.f.follow('DP-3');
    a.f.cancel();
    await run;
    assert.deepEqual(a.calls.sent, []);
    const b = makeFollow({ lists: [[DESK], [DESK], [TV]] });
    const run2 = b.f.follow('DP-3');
    b.setCfg({ sink: USB.name });
    await run2;
    assert.deepEqual(b.calls.setSink, []);
    assert.deepEqual(b.calls.sent, []);
});

test('follow — a failed switch: error toast, the config keeps the old sink', async () => {
    const { f, calls } = makeFollow({ lists: [[TV]], setFails: true });
    await f.follow('DP-3');
    assert.deepEqual(calls.writeCfg, []);
    assert.deepEqual(calls.sent, [{ ch: 'audio-sink-changed', payload: { success: false, name: TV.name } }]);
    assert.match(calls.log.join(), /follow error: pactl failed/);
});
