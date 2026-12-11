'use strict';

// lib/ipc/tv-mode-ipc.js — body of the "TV mode / CEC" IPC handlers, with fake deps. The point:
// TV-mode exit ALWAYS ends with `quit()` (even on error), the CEC calls are guarded by `cecAvailable()`,
// and saving the TV mode also writes the sidecar.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTvModeHandlers } = require('../../lib/ipc/tv-mode-ipc.js');

function makeHandlers(over = {}) {
    const calls = { sent: [], log: [], quit: 0, cleanup: 0, standby: [], sidecar: [] };
    let tvModePrefs = over.initial || { closeFlatpak: ['org.old.App'], closeNative: [], preCommands: [] };
    const deps = {
        tvMode: {
            exitTvModeCleanup: over.exitTvModeCleanup || (async () => { calls.cleanup += 1; }),
        },
        cec: {
            cecAvailable: async () => over.cec !== false,
            standbyTv: over.standbyTv || (async (target) => { calls.standby.push(target); }),
        },
        displays: { readDisplayConfig: () => ({ monitor: 'DP-3', sink: null, ...(over.displayCfg || {}) }) },
        flatpak: { listRunningFlatpakApps: async () => ['org.running.App'] },
        runningProcessNames: over.runningProcessNames || (async (names) => names.filter((n) => n === 'firefox')),
        prefs: {
            getTvMode: () => ({ ...tvModePrefs }),
            setTvMode: over.setTvMode || ((patch) => { tvModePrefs = { ...tvModePrefs, ...patch }; return { ...tvModePrefs }; }),
        },
        tvModeEnter: { writeSidecar: (tv) => { calls.sidecar.push(tv); } },
        log: (m) => calls.log.push(m),
        sendToRenderer: (ch, payload) => calls.sent.push({ ch, payload }),
        quit: () => { calls.quit += 1; },
    };
    return { h: createTvModeHandlers(deps), calls };
}

test('exitTvMode — cleanup, then quit; without standbyOnExit no CEC standby', async () => {
    const { h, calls } = makeHandlers();
    await h.exitTvMode();
    assert.equal(calls.cleanup, 1);
    assert.deepEqual(calls.standby, []);
    assert.equal(calls.quit, 1);
});

test('exitTvMode — a repeated request while one runs gets the running one: one cleanup, one quit', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    let cleanups = 0;
    const { h, calls } = makeHandlers({ exitTvModeCleanup: async () => { cleanups += 1; await gate; } });
    const first = h.exitTvMode();
    assert.equal(h.exitTvMode(), first);
    release();
    await first;
    assert.equal(cleanups, 1);
    assert.equal(calls.quit, 1);
});

test('exitTvMode — standbyOnExit + CEC: standby to the configured cecTarget', async () => {
    const { h, calls } = makeHandlers({ displayCfg: { standbyOnExit: true, cecTarget: 5 } });
    await h.exitTvMode();
    assert.deepEqual(calls.standby, [5]);
    assert.equal(calls.quit, 1);
});

test('exitTvMode — standbyOnExit, but no CEC on the machine: silent skip', async () => {
    const { h, calls } = makeHandlers({ cec: false, displayCfg: { standbyOnExit: true } });
    await h.exitTvMode();
    assert.deepEqual(calls.standby, []);
    assert.equal(calls.quit, 1);
});

test('exitTvMode — quits even if the cleanup OR the standby fails (the launcher must not get stuck)', async () => {
    const a = makeHandlers({ exitTvModeCleanup: async () => { throw new Error('kscreen-doctor failed'); } });
    await a.h.exitTvMode();
    assert.equal(a.calls.quit, 1);
    assert.match(a.calls.log.join(), /TV mode exit error: kscreen-doctor failed/);

    const b = makeHandlers({ displayCfg: { standbyOnExit: true }, standbyTv: async () => { throw new Error('cec-ctl error'); } });
    await b.h.exitTvMode();
    assert.equal(b.calls.quit, 1);
    assert.match(b.calls.log.join(), /cec-ctl error/);
});

test('getTvCapabilities — cec from cecAvailable()', async () => {
    assert.deepEqual(await makeHandlers().h.getTvCapabilities(), { cec: true });
    assert.deepEqual(await makeHandlers({ cec: false }).h.getTvCapabilities(), { cec: false });
});

test('listTvModeApps — the running flatpak apps + the ALREADY selected (even non-running) entries; native names + running; commands', async () => {
    const { h, calls } = makeHandlers();
    assert.deepEqual(await h.listTvModeApps(), {
        running: ['org.running.App'], selected: ['org.old.App'], closeNative: [], nativeRunning: [], preCommands: [],
    });
    h.setTvMode({ closeNative: ['firefox', 'soffice.bin'] });
    assert.equal(calls.sent.at(-1).payload.ok, true);
    const res = await h.listTvModeApps();
    assert.deepEqual(res.closeNative, ['firefox', 'soffice.bin']);
    assert.deepEqual(res.nativeRunning, ['firefox']);
});

test('listTvModeApps — a failing process query only loses the RUNNING badges', async () => {
    const { h } = makeHandlers({ runningProcessNames: async () => { throw new Error('ps'); } });
    h.setTvMode({ closeNative: ['firefox'] });
    const res = await h.listTvModeApps();
    assert.deepEqual([res.closeNative, res.nativeRunning], [['firefox'], []]);
});

test('setTvMode — the non-app-ID items of closeFlatpak are dropped', () => {
    const { h, calls } = makeHandlers();
    h.setTvMode({ closeFlatpak: ['org.ok.App', '--help', 5, null, 'not an id', 'a;b.c'] });
    assert.deepEqual(calls.sidecar[0].closeFlatpak, ['org.ok.App']);
});

test('setTvMode — closeFlatpak + closeNative from the UI, writes a sidecar, tv-mode-changed ok:true', () => {
    const { h, calls } = makeHandlers();
    h.setTvMode({ closeFlatpak: ['org.new.App'], closeNative: ['firefox'] });
    assert.deepEqual(calls.sidecar[0].closeFlatpak, ['org.new.App']);
    assert.deepEqual(calls.sidecar[0].closeNative, ['firefox']);
    assert.equal(calls.sent[0].ch, 'tv-mode-changed');
    assert.equal(calls.sent[0].payload.ok, true);
    assert.deepEqual(calls.sent[0].payload.rejected, []);
    assert.deepEqual(calls.sent[0].payload.closeFlatpak, ['org.new.App']);
});

test('setTvMode — closeNative: cut to 15 chars, deduped; patterns / protected names rejected and reported (+ logged)', () => {
    const { h, calls } = makeHandlers();
    h.setTvMode({ closeNative: ['akonadi_birthdays', 'akonadi_birthda', '.*', 'plasmashell', 7] });
    assert.deepEqual(calls.sidecar[0].closeNative, ['akonadi_birthda']);
    assert.deepEqual(calls.sent[0].payload.rejected, [
        { name: '.*', reason: 'invalid' }, { name: 'plasmashell', reason: 'protected' }, { name: '7', reason: 'invalid' },
    ]);
    assert.match(calls.log.join(), /rejected: \.\* \(invalid\), plasmashell \(protected\)/);
});

test('setTvMode — preCommands: the UI may only REMOVE (a new command in the payload is never added)', () => {
    const { h, calls } = makeHandlers({ initial: { closeFlatpak: [], closeNative: [], preCommands: ['ssh nas sleep', 'x down'] } });
    h.setTvMode({ preCommands: ['x down', 'rm -rf ~', 5] });
    assert.deepEqual(calls.sidecar[0].preCommands, ['x down'], 'the removed one is gone, the new one never added');
    h.setTvMode({ preCommands: [] });
    assert.deepEqual(calls.sidecar[1].preCommands, []);
    // Without a `preCommands` field the list stays as it is.
    const other = makeHandlers({ initial: { closeFlatpak: [], closeNative: [], preCommands: ['keep me'] } });
    other.h.setTvMode({ closeNative: ['firefox'] });
    assert.deepEqual(other.calls.sidecar[0].preCommands, ['keep me']);
});

test('setTvMode — non-array closeFlatpak / bad payload: empty patch, does not throw', () => {
    const { h, calls } = makeHandlers();
    h.setTvMode({ closeFlatpak: 'org.x' });
    h.setTvMode(null);
    assert.deepEqual(calls.sidecar.map((t) => t.closeFlatpak), [['org.old.App'], ['org.old.App']]);
});

test('setTvMode — save error: ok:false with the current (saved) state, no sidecar write', () => {
    const { h, calls } = makeHandlers({ setTvMode: () => { throw new Error('EACCES'); } });
    h.setTvMode({ closeFlatpak: ['org.new.App'] });
    assert.equal(calls.sidecar.length, 0);
    assert.deepEqual(calls.sent, [{
        ch: 'tv-mode-changed',
        payload: { closeFlatpak: ['org.old.App'], closeNative: [], preCommands: [], ok: false, rejected: [] },
    }]);
    assert.match(calls.log.join(), /TV mode save error: EACCES/);
});
