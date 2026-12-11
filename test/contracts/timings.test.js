'use strict';

// The timeouts in ONE place (lib/timings.js, the values by domain in lib/timings/).
// The test fails if:
//   - a value is not a positive integer ms, or a constant is not used anywhere;
//   - an old export name of a module (e.g. `EXEC_TIMEOUT_MS` in `lib/exec.js`) differs from lib/timings.js;
//   - a hard-coded number `timeout:` or `withTimeout(…, <number>, …)` shows up again in
//     lib/** / main.js / bootstrap.js (a new timeout belongs in lib/timings.js);
//   - the renderer launch watchdog is not longer than the main-side launch timers;
//   - a module requires a lib/timings/ domain file directly, or two domain files export the same name.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { listFiles } = require('../helpers/source-tree.js');
const timings = require('../../lib/timings.js');

const root = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
// Comment-free source; a `:` before `//` excludes URLs (`https://…`).
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const { LAUNCH_TIMINGS } = timings;
// The grouped (object) exports: `LAUNCH_TIMINGS` + the per-channel IPC limits.
const GROUPS = ['LAUNCH_TIMINGS', 'IPC_HANDLE_TIMEOUT_OVERRIDES'];
const flatNames = Object.keys(timings).filter((k) => !GROUPS.includes(k));
// The table keys: the flat constants + `<GROUP>.<field>`.
const expected = new Map([
    ...flatNames.map((k) => [k, timings[k]]),
    ...GROUPS.flatMap((g) => Object.entries(timings[g]).map(([f, v]) => [`${g}.${f}`, v])),
]);

// The main-side source where the constants must be used (except lib/timings.js + its domain files).
const isTimingsFile = (rel) => rel === 'lib/timings.js' || rel.startsWith('lib/timings/');
const mainSources = [
    ...listFiles('lib', '.js').filter((rel) => !isTimingsFile(rel)),
    'main.js', 'bootstrap.js',
].map((rel) => ({ rel, src: strip(read(rel)) }));

// The value of a renderer-side `const NAME = <number>;`.
function rendererConst(rel, name) {
    const m = strip(read(rel)).match(new RegExp(`\\bconst ${name} = (\\d+);`));
    assert.ok(m, `${rel}: ${name} not found`);
    return Number(m[1]);
}
const RENDERER = {
    LAUNCH_WATCHDOG_MS: rendererConst('renderer/launching.js', 'LAUNCH_WATCHDOG_MS'),
    MONITOR_SWITCH_GUARD_MS: rendererConst('renderer/settings/output/settings-startup.js', 'MONITOR_SWITCH_GUARD_MS'),
    RENDERER_HEARTBEAT_MS: rendererConst('renderer/heartbeat.js', 'RENDERER_HEARTBEAT_MS'),
};

// The arguments of a call (with paren balancing, skipping strings) from after the opening `(`.
function callArgs(src, openIdx) {
    const args = [];
    let depth = 0;
    let cur = '';
    for (let i = openIdx + 1; i < src.length; i++) {
        const ch = src[i];
        if (ch === '\'' || ch === '"' || ch === '`') {
            const end = src.indexOf(ch, i + 1);
            cur += src.slice(i, end + 1);
            i = end;
            continue;
        }
        if (ch === '(' || ch === '[' || ch === '{') depth++;
        if (ch === ')' || ch === ']' || ch === '}') {
            if (depth === 0) { args.push(cur.trim()); return args; }
            depth--;
        }
        if (ch === ',' && depth === 0) { args.push(cur.trim()); cur = ''; continue; }
        cur += ch;
    }
    return args;
}

test('every value is a positive integer ms, LAUNCH_TIMINGS is frozen', () => {
    assert.ok(expected.size >= 25, `only ${expected.size} values`);
    for (const [k, v] of expected) assert.ok(Number.isInteger(v) && v > 0, `${k}: ${v}`);
    for (const g of GROUPS) assert.ok(Object.isFrozen(timings[g]), `${g} is not frozen`);
});

test('every constant is used by some module (no dead entry)', () => {
    for (const name of flatNames) {
        const re = new RegExp(`\\b${name}\\b`);
        assert.ok(mainSources.some(({ src }) => re.test(src)), `${name}: not used anywhere`);
    }
    // The state machine = the controller + the parts it hands its merged `T` to.
    const machineFiles = [
        'launch-controller', 'launch-child', 'launch-window', 'launch-session', 'external-process-watch', 'launch-return', 'launch-force-close',
    ].map((f) => `lib/launch/${f}.js`);
    const machine = mainSources.filter((s) => machineFiles.includes(s.rel)).map((s) => s.src).join('\n');
    assert.equal(mainSources.filter((s) => machineFiles.includes(s.rel)).length, machineFiles.length, 'a state machine file is missing');
    for (const f of Object.keys(LAUNCH_TIMINGS)) {
        assert.ok(machine.includes(`T.${f}`), `LAUNCH_TIMINGS.${f}: the launch state machine does not use it`);
    }
});

test('the old export names of the modules give the values of lib/timings.js', () => {
    const exec = require('../../lib/exec.js');
    assert.equal(exec.EXEC_TIMEOUT_MS, timings.EXEC_TIMEOUT_MS);
    assert.equal(exec.PACTL_OPTS.timeout, timings.EXEC_TIMEOUT_MS);
    assert.equal(exec.BT_TIMEOUT_OPTS.timeout, timings.BT_CONNECT_TIMEOUT_MS);
    const flatpak = require('../../lib/flatpak/flatpak-cli.js');
    for (const k of ['FLATPAK_QUERY_TIMEOUT_MS', 'FLATPAK_REMOTE_TIMEOUT_MS', 'FLATPAK_INSTALL_TIMEOUT_MS']) {
        assert.equal(flatpak[k], timings[k], k);
    }
    assert.equal(require('../../lib/net.js').DEFAULT_TIMEOUT_MS, timings.DOWNLOAD_TIMEOUT_MS);
    assert.equal(require('../../lib/launch/launch-controller.js').DEFAULT_TIMINGS, LAUNCH_TIMINGS);
});

test('no hardcoded numeric timeout in the main-side source (it belongs in lib/timings.js)', () => {
    const found = [];
    for (const { rel, src } of mainSources) {
        for (const m of src.matchAll(/\btimeout(?:Ms)?\s*:\s*[\d(]/g)) {
            found.push(`${rel}: ${src.slice(m.index, m.index + 30).split('\n')[0]}`);
        }
        for (const m of src.matchAll(/\bwithTimeout\(/g)) {
            if (/function\s+$/.test(src.slice(Math.max(0, m.index - 12), m.index))) continue; // the definition
            const args = callArgs(src, m.index + m[0].length - 1);
            if (args.length >= 2 && /^[\d(]/.test(args[1])) found.push(`${rel}: withTimeout(…, ${args[1]}, …)`);
        }
    }
    assert.deepEqual(found, [], `hardcoded numeric timeout(s):\n  ${found.join('\n  ')}`);
});

test('lib/timings.js is the only door: no module requires a domain file, no name in two domain files', () => {
    const direct = mainSources.filter(({ src }) => /require\([^)]*timings\/[a-z-]+-timings(\.js)?['"]\)/.test(src)).map((s) => s.rel);
    assert.deepEqual(direct, [], 'require lib/timings.js, not a lib/timings/ file');
    const seen = new Map();
    for (const f of fs.readdirSync(path.join(root, 'lib', 'timings'))) {
        for (const name of Object.keys(require(`../../lib/timings/${f}`))) {
            assert.ok(!seen.has(name), `${name}: in ${seen.get(name)} and ${f} (the spread in lib/timings.js would hide one)`);
            seen.set(name, f);
        }
    }
    assert.deepEqual([...seen.keys()].sort(), Object.keys(timings).sort());
});

test('the argument splitter (helper of the test above) works', () => {
    const src = "withTimeout(foo(a, [1, 2]), 6000, 'x, y')";
    assert.deepEqual(callArgs(src, src.indexOf('(')), ['foo(a, [1, 2])', '6000', "'x, y'"]);
});

test('the renderer launch watchdog is longer than the main-side launch timers', () => {
    const { hideFallbackMs, quickExitMs, bringToFrontMs } = LAUNCH_TIMINGS;
    // On the longest branch main reports back (app-error / app-closed) or hides the window
    // within this time — the renderer watchdog must not fire earlier (a false "launch failed" toast).
    // Before the spawn a path-based emulator game may wait for the game-file check (a sleeping NAS) and its first starting config.
    const preSpawnMs = timings.ROM_CHECK_TIMEOUT_MS + timings.EMU_SEED_TIMEOUT_MS;
    const mainWorstMs = preSpawnMs + Math.max(hideFallbackMs, quickExitMs) + bringToFrontMs;
    assert.ok(RENDERER.LAUNCH_WATCHDOG_MS > mainWorstMs,
        `LAUNCH_WATCHDOG_MS (${RENDERER.LAUNCH_WATCHDOG_MS}) <= ${mainWorstMs}`);
    // One kscreen-doctor call must fit within the monitor-switch UI lock.
    assert.ok(RENDERER.MONITOR_SWITCH_GUARD_MS > timings.EXEC_TIMEOUT_MS);
});

test('the hang watchdog waits out several renderer heartbeats; its probe waits for a frame within its own limit', () => {
    // A single late beat (a long render, a GC pause) must not count as a hang.
    assert.ok(timings.RENDERER_HEARTBEAT_TIMEOUT_MS >= 3 * RENDERER.RENDERER_HEARTBEAT_MS,
        `RENDERER_HEARTBEAT_TIMEOUT_MS (${timings.RENDERER_HEARTBEAT_TIMEOUT_MS}) < 3 × the renderer's ${RENDERER.RENDERER_HEARTBEAT_MS}`);
    assert.ok(timings.RENDERER_PROBE_FRAME_WAIT_MS < timings.RENDERER_PROBE_TIMEOUT_MS);
});

test('the internal relations: the step limit below the total wait, the quick query shorter than the general one', () => {
    assert.ok(timings.STARTUP_STEP_TIMEOUT_MS < timings.STARTUP_OUTPUTS_MAX_WAIT_MS);
    assert.ok(timings.FLATPAK_QUERY_TIMEOUT_MS <= timings.EXEC_TIMEOUT_MS);
    // BlueZ's ~5 s page timeout should return with its own error before our timeout does.
    assert.ok(timings.BT_CONNECT_TIMEOUT_MS > 5000);
});
