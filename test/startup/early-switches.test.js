'use strict';

// lib/startup/early-switches.js — the pre-ready decisions of main.js (safe mode, GPU, screen reader, ozone, autoplay) in one call.

const test = require('node:test');
const assert = require('node:assert/strict');
const { useTempConfigHome } = require('../helpers/fs.js');

useTempConfigHome('gl-early-');
const { applyEarlySwitches } = require('../../lib/startup/early-switches.js');

function fakeApp() {
    const switches = [];
    let gpuOff = false;
    return {
        switches, gpuOff: () => gpuOff,
        disableHardwareAcceleration: () => { gpuOff = true; },
        commandLine: { appendSwitch: (name, value) => switches.push(value === undefined ? name : `${name}=${value}`) },
    };
}

test('applyEarlySwitches — ozone + autoplay always, the screen-reader switch only when it is on; logs the platform + desktop', () => {
    const app = fakeApp();
    const lines = [];
    const env = { LAUNCHERS_LAUNCHER_OZONE: 'x11', DISPLAY: ':0' };
    const saved = process.env.LAUNCHERS_LAUNCHER_OZONE;
    process.env.LAUNCHERS_LAUNCHER_OZONE = 'x11';
    try {
        const r = applyEarlySwitches({ app, log: (m) => lines.push(m), feedback: { screenReader: true }, env });
        assert.equal(r.ozone.platform, 'x11');
        assert.ok(app.switches.includes('ozone-platform=x11'));
        assert.ok(app.switches.includes('autoplay-policy=no-user-gesture-required'));
        assert.ok(app.switches.includes('force-renderer-accessibility'));
        assert.equal(typeof r.safeMode.safe, 'boolean');
        assert.ok(lines.some((l) => l.startsWith('[ozone] x11')) && lines.some((l) => l.startsWith('[desktop] ')));
        const app2 = fakeApp();
        applyEarlySwitches({ app: app2, log: () => {}, feedback: {}, env });
        assert.ok(!app2.switches.includes('force-renderer-accessibility'));
    } finally {
        if (saved === undefined) delete process.env.LAUNCHERS_LAUNCHER_OZONE;
        else process.env.LAUNCHERS_LAUNCHER_OZONE = saved;
    }
});
