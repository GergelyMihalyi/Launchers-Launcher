'use strict';

// lib/evdev/evdev-pads.js — the watcher on a temp sysfs/dev tree (a plain file readable in non-blocking mode instead of the /dev node): the
// PS-combo pad, the PS + Select hold, the inotify hotplug, the idle loop. Its pure parts: evdev-pad-state.test.js; the sysfs listing:
// evdev-sysfs.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('../helpers/fs.js');
const state = require('../../lib/evdev/evdev-pad-state.js');
const ev = require('../../lib/evdev/evdev-pads.js');

// DualSense key capabilities measured on the machine (input39).
const DUALSENSE_CAPS = '7fdb000000000000 0 0 0 0';

function evBuf(events) {
    const b = Buffer.alloc(state.EVENT_SIZE * events.length);
    events.forEach(([type, code, value], i) => {
        b.writeUInt16LE(type, i * 24 + 16);
        b.writeUInt16LE(code, i * 24 + 18);
        b.writeInt32LE(value, i * 24 + 20);
    });
    return b;
}

function makeTree() {
    const root = tmpDir('evdev-');
    const sys = path.join(root, 'sys');
    const dev = path.join(root, 'dev');
    fs.mkdirSync(dev, { recursive: true });
    // `devNode: false` — the sysfs entry without its /dev node yet: the open fails like before udev's ACL (ENOENT instead of EACCES,
    // which a root test run could not reproduce)
    const add = (n, { caps, uniq, name, event, devNode = true }) => {
        const d = path.join(sys, n);
        fs.mkdirSync(path.join(d, 'capabilities'), { recursive: true });
        fs.writeFileSync(path.join(d, 'capabilities', 'key'), caps + '\n');
        if (uniq != null) fs.writeFileSync(path.join(d, 'uniq'), uniq + '\n');
        fs.writeFileSync(path.join(d, 'name'), name + '\n');
        if (event) {
            fs.mkdirSync(path.join(d, event));
            if (devNode) fs.writeFileSync(path.join(dev, event), '');
        }
    };
    add('input39', { caps: DUALSENSE_CAPS, uniq: '02:00:00:00:00:a1', name: 'DualSense Wireless Controller', event: 'event20' });
    add('input40', { caps: '0', uniq: '02:00:00:00:00:a1', name: 'DualSense Wireless Controller Motion Sensors', event: 'event27' });
    add('input3', { caps: '1000 0 0', uniq: '000000000000', name: 'Headset', event: 'event3' });
    add('input50', { caps: DUALSENSE_CAPS, uniq: '', name: 'Generic USB Pad', event: 'event30' });
    fs.writeFileSync(path.join(sys, 'notinput'), '');
    return { root, sys, dev, add };
}

test('createEvdevPads.resolveComboPad: the MAC of the pressing device from the event file', () => {
    const t = makeTree();
    let clock = 5000;
    const pads = ev.createEvdevPads({ sysRoot: t.sys, devRoot: t.dev, now: () => clock });
    try {
        assert.deepEqual(pads.resolveComboPad(), { ok: true, matched: false, mac: null });
        fs.appendFileSync(path.join(t.dev, 'event20'), evBuf([[1, state.BTN_MODE, 1], [1, 0x133, 1], [0, 0, 0]]));
        assert.deepEqual(pads.resolveComboPad(), { ok: true, matched: true, mac: '02:00:00:00:00:A1' });
        clock += state.COMBO_WINDOW_MS + 10; // the window has expired
        assert.deepEqual(pads.resolveComboPad(), { ok: true, matched: false, mac: null });
    } finally {
        pads.stop();
        fs.rmSync(t.root, { recursive: true, force: true });
    }
});

test('createEvdevPads: PS + Select held on a pad → onHoldCombo once, with the pad', () => {
    const t = makeTree();
    let clock = 0;
    const fired = [];
    const pads = ev.createEvdevPads({ sysRoot: t.sys, devRoot: t.dev, now: () => clock, onHoldCombo: (pad) => fired.push(pad) });
    try {
        pads.start(); // the first rescan opens the devices
        fs.appendFileSync(path.join(t.dev, 'event20'), evBuf([[1, state.BTN_MODE, 1], [1, state.BTN_SELECT, 1], [0, 0, 0]]));
        pads.tick();
        clock = state.HOLD_COMBO_MS - 1;
        pads.tick();
        assert.equal(fired.length, 0);
        clock = state.HOLD_COMBO_MS;
        pads.tick();
        pads.tick();
        assert.deepEqual(fired, [{ mac: '02:00:00:00:00:A1', name: 'DualSense Wireless Controller' }]);
    } finally {
        pads.stop();
        fs.rmSync(t.root, { recursive: true, force: true });
    }
});

test('createEvdevPads: no gamepad → ok:false', () => {
    const root = tmpDir('evdev-empty-');
    const pads = ev.createEvdevPads({ sysRoot: root, devRoot: root });
    try {
        assert.deepEqual(pads.resolveComboPad(), { ok: false, matched: false, mac: null });
    } finally {
        pads.stop();
        fs.rmSync(root, { recursive: true, force: true });
    }
});

// Hotplug: an inotify watch on devRoot instead of a 2 s sysfs rescan. A fake `watch` hands the listener to the test.
function fakeWatch() {
    const w = { calls: 0, dir: '', opts: null, listener: null, onError: null, closed: false };
    const watch = (dir, opts, listener) => {
        Object.assign(w, { calls: w.calls + 1, dir, opts, listener, closed: false });
        return { on: (evName, fn) => { if (evName === 'error') w.onError = fn; }, close: () => { w.closed = true; } };
    };
    return { w, watch };
}
const padLogs = (logs, text) => logs.filter((l) => l.includes(text)).length;

function hotplugPads(t, extra = {}) {
    const clock = { t: 0 };
    const logs = [];
    const fw = fakeWatch();
    const pads = ev.createEvdevPads({ sysRoot: t.sys, devRoot: t.dev, now: () => clock.t, log: (m) => logs.push(m), watch: fw.watch, ...extra });
    return { pads, clock, logs, w: fw.w };
}

test('hotplug: a new pad is opened on the tick after its inotify event — the timed rescan is only the rare safety one', () => {
    const t = makeTree();
    const { pads, clock, logs, w } = hotplugPads(t);
    try {
        pads.start();
        assert.equal(w.dir, t.dev);
        assert.equal(w.opts.persistent, false); // does not keep the process alive (like the unref'd drain timer)
        t.add('input60', { caps: DUALSENSE_CAPS, uniq: '02:00:00:00:00:b2', name: 'Hotplug Pad', event: 'event40' });
        clock.t = 5 * ev.FALLBACK_RESCAN_MS; // the old 2 s rescan would have found it by now
        pads.tick();
        assert.equal(padLogs(logs, 'watching: Hotplug Pad'), 0);
        w.listener('rename', 'event40');
        pads.tick();
        assert.equal(padLogs(logs, 'watching: Hotplug Pad'), 1);
        clock.t += ev.SETTLE_RESCAN_MS; // the follow-up rescan
        pads.tick();
        // no event at all (a missed one): the safety rescan still finds it
        t.add('input61', { caps: DUALSENSE_CAPS, uniq: '', name: 'Silent Pad', event: 'event41' });
        clock.t += ev.SAFETY_RESCAN_MS - 1;
        pads.tick();
        assert.equal(padLogs(logs, 'watching: Silent Pad'), 0);
        clock.t += 1;
        pads.tick();
        assert.equal(padLogs(logs, 'watching: Silent Pad'), 1);
    } finally {
        pads.stop();
    }
    assert.equal(w.closed, true, 'stop() closes the watch');
});

test('hotplug: the node is not openable yet (udev\'s ACL comes a moment later) — the ACL\'s change event opens it, no error is logged', () => {
    const t = makeTree();
    const { pads, logs, w } = hotplugPads(t);
    try {
        pads.start();
        t.add('input62', { caps: DUALSENSE_CAPS, uniq: '02:00:00:00:00:c3', name: 'Late ACL Pad', event: 'event42', devNode: false });
        w.listener('rename', 'event42');
        pads.tick();
        assert.equal(padLogs(logs, 'Late ACL Pad'), 0);
        fs.writeFileSync(path.join(t.dev, 'event42'), '');
        w.listener('change', 'event42');
        pads.tick();
        assert.equal(padLogs(logs, 'watching: Late ACL Pad'), 1);
        assert.equal(padLogs(logs, 'cannot open'), 0);
    } finally {
        pads.stop();
    }
});

test('hotplug: a node that stays unopenable is logged once, at the follow-up rescan — not on every later rescan', () => {
    const t = makeTree();
    const { pads, clock, logs, w } = hotplugPads(t);
    try {
        pads.start();
        t.add('input63', { caps: DUALSENSE_CAPS, uniq: '', name: 'Locked Pad', event: 'event43', devNode: false });
        w.listener('rename', 'event43');
        pads.tick();
        assert.equal(padLogs(logs, 'cannot open'), 0);
        clock.t += ev.SETTLE_RESCAN_MS;
        pads.tick();
        assert.equal(padLogs(logs, `cannot open: ${path.join(t.dev, 'event43')}`), 1);
        clock.t += ev.SAFETY_RESCAN_MS;
        pads.tick();
        w.listener('change', 'event43');
        pads.tick();
        assert.equal(padLogs(logs, 'cannot open'), 1);
    } finally {
        pads.stop();
    }
});

test('hotplug: a write to an open node (rumble) and a non-event node do not rescan', () => {
    const t = makeTree();
    const { pads, logs, w } = hotplugPads(t);
    try {
        pads.start();
        assert.equal(padLogs(logs, 'watching: DualSense Wireless Controller'), 1);
        t.add('input64', { caps: DUALSENSE_CAPS, uniq: '', name: 'Unannounced Pad', event: 'event44' });
        w.listener('change', 'event20'); // open → ignored
        w.listener('rename', 'js0');
        w.listener('change', 'event3');  // not a gamepad node we failed to open
        pads.tick();
        assert.equal(padLogs(logs, 'Unannounced Pad'), 0);
    } finally {
        pads.stop();
    }
});

test('hotplug: no inotify (fs.watch throws) → the old periodic rescan, logged once', () => {
    const t = makeTree();
    const { pads, clock, logs } = hotplugPads(t, { watch: () => { throw Object.assign(new Error('ENOSPC: no inotify watches left'), { code: 'ENOSPC' }); } });
    try {
        pads.start();
        t.add('input65', { caps: DUALSENSE_CAPS, uniq: '', name: 'Polled Pad', event: 'event45' });
        clock.t = ev.FALLBACK_RESCAN_MS - 1;
        pads.tick();
        assert.equal(padLogs(logs, 'watching: Polled Pad'), 0);
        clock.t = ev.FALLBACK_RESCAN_MS;
        pads.tick();
        assert.equal(padLogs(logs, 'watching: Polled Pad'), 1);
        pads.stop();
        pads.start(); // a restart (the launcher shown again) does not repeat the log line
        assert.equal(padLogs(logs, 'no hotplug watch'), 1);
    } finally {
        pads.stop();
    }
});

test('hotplug: the watch failing later (error / the folder removed) → the periodic rescan', () => {
    for (const fail of [(w) => w.onError(new Error('boom')), (w, t) => w.listener('rename', path.basename(t.dev))]) {
        const t = makeTree();
        const { pads, clock, logs, w } = hotplugPads(t);
        try {
            pads.start();
            fail(w, t);
            assert.equal(w.closed, true);
            t.add('input66', { caps: DUALSENSE_CAPS, uniq: '', name: 'After Failure Pad', event: 'event46' });
            clock.t = ev.FALLBACK_RESCAN_MS;
            pads.tick();
            assert.equal(padLogs(logs, 'watching: After Failure Pad'), 1);
            assert.equal(padLogs(logs, 'no hotplug watch'), 1);
        } finally {
            pads.stop();
        }
    }
});

test('hotplug with a real fs.watch on a temp folder: a new node is picked up within a few drain ticks', async () => {
    const t = makeTree();
    const logs = [];
    const pads = ev.createEvdevPads({ sysRoot: t.sys, devRoot: t.dev, log: (m) => logs.push(m) });
    try {
        pads.start();
        t.add('input67', { caps: DUALSENSE_CAPS, uniq: '', name: 'Inotify Pad', event: 'event47' });
        const deadline = Date.now() + 3000; // the safety rescan is 30 s away — only the watch can find it this fast
        while (!padLogs(logs, 'watching: Inotify Pad') && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
        assert.equal(padLogs(logs, 'watching: Inotify Pad'), 1);
    } finally {
        pads.stop();
    }
});

test('idle loop: with no pad open the loop sleeps until the safety rescan (no 50 ms drain); a hotplug event wakes it', (tt) => {
    tt.mock.timers.enable({ apis: ['setTimeout'] });
    const t = makeTree();
    for (const n of ['input39', 'input50']) fs.rmSync(path.join(t.sys, n), { recursive: true }); // no gamepad yet
    let nowCalls = 0;
    const clock = { t: 0 };
    const logs = [];
    const fw = fakeWatch();
    const pads = ev.createEvdevPads({
        sysRoot: t.sys, devRoot: t.dev, now: () => { nowCalls++; return clock.t; }, log: (m) => logs.push(m), watch: fw.watch,
    });
    try {
        pads.start();
        const afterStart = nowCalls;
        clock.t = 1000;
        tt.mock.timers.tick(1000);
        assert.equal(nowCalls, afterStart, 'no tick within a second (the drain would have ticked 20 times)');
        t.add('input60', { caps: DUALSENSE_CAPS, uniq: '', name: 'Woken Pad', event: 'event40' });
        fw.w.listener('rename', 'event40');
        tt.mock.timers.tick(0);
        assert.equal(padLogs(logs, 'watching: Woken Pad'), 1);
        const afterWake = nowCalls;
        tt.mock.timers.tick(ev.DRAIN_MS);
        assert.ok(nowCalls > afterWake, 'a pad is open: the drain ticks again');
    } finally {
        pads.stop();
    }
});
