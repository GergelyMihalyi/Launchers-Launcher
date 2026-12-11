// @ts-check
'use strict';

// Bodies of the "Audio" + "Display" (monitor) IPC handlers; the module does not know Electron. The startup monitor's switch with its
// "Keep this display?" countdown is lib/output/monitor-switch.js; the TV CEC power-on + applying the startup profile live in
// `lib/output/startup-outputs.js`. Background: docs/dev/output-tv.md
const { stepVolume } = require('../output/audio-parse.js');
const { requireDeps } = require('./require-deps.js');
const { str } = require('../validate.js');
const { createMonitorSwitch } = require('../output/monitor-switch.js');
const { createStartupSinkFollow } = require('../output/startup-sink-follow.js');

/**
 * @param {Object} deps
 * @param {Object} deps.audio
 * @param {Object} deps.displays
 * @param {Object} deps.startupOutputs
 * @param {(msg: string) => void} deps.log
 * @param {(channel: string, payload?: any) => void} deps.sendToRenderer
 * @param {(label: string, fn: () => Promise<any>) => Promise<{ok: boolean, items: any[]}>} deps.safeList
 * @param {number} [deps.confirmMs] length of the "Keep?" window (overridable for tests)
 * @param {number} [deps.revertRetryMs] wait before the 2nd restore attempt (the output of a TV just woken
 *   over CEC may appear within this; overridable for tests)
 * @param {(output: string) => Promise<boolean>} [deps.moveWindowToOutput] moves the launcher window
 *   (lib/window/window-to-output.js) — needed with `keepOtherMonitors`, because the old output stays on
 *   and KWin does not move the window by itself.
 * @param {() => number} [deps.getVolumeMax] cap of the L1/R1 volume in % (`volumeMax` pref;
 *   missing → 100 (no cap))
 * @param {{ follow: (output: string) => Promise<void>, cancel: () => void }} [deps.startupSinkFollow] the startup sink following the
 *   startup monitor (lib/output/startup-sink-follow.js; overridable for tests)
 */
function createOutputHandlers(deps) {
    const {
        audio, displays, startupOutputs, log, sendToRenderer, safeList, confirmMs, moveWindowToOutput, revertRetryMs, getVolumeMax = null,
        startupSinkFollow = createStartupSinkFollow({ audio, displays, log, sendToRenderer }),
    } = deps;
    requireDeps(deps, ['audio', 'displays', 'startupOutputs', 'log', 'sendToRenderer', 'safeList'], 'createOutputHandlers');
    const monitorSwitch = createMonitorSwitch({
        displays, startupOutputs, log, sendToRenderer, confirmMs, revertRetryMs, moveWindowToOutput, startupSinkFollow,
    });
    // --- Audio ---
    function listAudioSinks() {
        return safeList('Audio sink list error', audio.listAudioSinks);
    }

    // Switching the sink (+ an optional preceding step, e.g. writing the startup profile) and the
    // `audio-sink-changed` notification with the fresh description — the shared core of `setAudioSink` and
    // `setStartupSink`.
    async function switchSinkAndNotify(sinkName, errLabel, before = () => {}) {
        try {
            before();
            await audio.setAudioSink(sinkName);
            const sinks = await audio.listAudioSinks();
            const chosen = sinks.find((s) => s.name === sinkName);
            sendToRenderer('audio-sink-changed', {
                success: true, name: sinkName, description: chosen ? chosen.description : sinkName,
            });
        } catch (err) {
            log(`${errLabel}: ${err.message}`);
            sendToRenderer('audio-sink-changed', { success: false, name: sinkName });
        }
    }

    function setAudioSink(sinkName) {
        return switchSinkAndNotify(sinkName, 'Audio sink switch error');
    }

    function setStartupSink(sinkName) {
        return switchSinkAndNotify(sinkName, 'Startup audio device switch error',
            () => displays.writeDisplayConfig({ sink: sinkName }));
    }

    async function changeVolume(delta) {
        try {
            const current = await audio.getVolume();
            const next = await audio.setVolume(stepVolume(current, delta, getVolumeMax ? getVolumeMax() : 100));
            sendToRenderer('volume-changed', { volume: next });
        } catch (err) {
            log(`Volume change error: ${err.message}`);
        }
    }

    // --- Display (monitor) ---
    function listMonitors() {
        return safeList('Monitor list error', displays.listMonitors);
    }

    function getDisplayConfig() {
        return displays.readDisplayConfig();
    }

    // "Output behavior" subview: the 3 flags of the `display` config. `keepOtherMonitors` takes effect on the next
    // start / output choice, `standbyOnExit`/`cecPowerOn` on TV-mode exit / at boot.
    function setOutputBehavior(patch) {
        try {
            const changes = patch && typeof patch === 'object' ? patch : {};
            const next = displays.writeDisplayConfig({
                ...('keepOtherMonitors' in changes ? { keepOtherMonitors: changes.keepOtherMonitors === true } : {}),
                ...('standbyOnExit' in changes ? { standbyOnExit: changes.standbyOnExit === true } : {}),
                ...('cecPowerOn' in changes ? { cecPowerOn: changes.cecPowerOn !== false } : {}),
            });
            sendToRenderer('output-behavior-changed', {
                keepOtherMonitors: next.keepOtherMonitors === true,
                standbyOnExit: next.standbyOnExit === true,
                cecPowerOn: next.cecPowerOn !== false,
                ok: true,
            });
        } catch (err) {
            log(`Output behavior save error: ${err.message}`);
            sendToRenderer('output-behavior-changed', { ok: false });
        }
    }

    return {
        listAudioSinks, setAudioSink, setStartupSink, changeVolume,
        listMonitors, getDisplayConfig, setOutputBehavior,
        setStartupMonitor: monitorSwitch.setStartupMonitor,
        confirmStartupMonitor: monitorSwitch.confirmStartupMonitor,
        revertStartupMonitor: monitorSwitch.revertStartupMonitor,
        abandonPendingMonitor: monitorSwitch.abandonPendingMonitor,
    };
}

/**
 * @param {Parameters<typeof createOutputHandlers>[0] & { ipcMain: import('../types.js').IpcMainLike }} deps
 */
function registerOutputIpc(deps) {
    const { ipcMain } = deps;
    requireDeps(deps, ['ipcMain'], 'registerOutputIpc');
    const h = createOutputHandlers(deps);
    // --- Audio ---
    ipcMain.handle('list-audio-sinks', () => h.listAudioSinks());
    // Sink/monitor names go into the `pactl` / `kscreen-doctor` arguments and the config: short, non-empty
    // strings (the handler checks actual existence against the list / the command rejects it).
    ipcMain.on('set-audio-sink', (event, sinkName) => { const n = str(sinkName, 300); if (n) h.setAudioSink(n); });
    ipcMain.on('set-startup-sink', (event, sinkName) => { const n = str(sinkName, 300); if (n) h.setStartupSink(n); });
    ipcMain.on('change-volume', (event, delta) => { if (Number.isFinite(delta)) h.changeVolume(delta); });
    // --- Display ---
    ipcMain.handle('list-monitors', () => h.listMonitors());
    ipcMain.handle('get-display-config', () => h.getDisplayConfig());
    ipcMain.on('set-output-behavior', (event, patch) => h.setOutputBehavior(patch));
    ipcMain.on('set-startup-monitor', (event, name) => { const n = str(name, 300); if (n) h.setStartupMonitor(n); });
    ipcMain.on('confirm-startup-monitor', () => h.confirmStartupMonitor());
    ipcMain.on('revert-startup-monitor', () => h.revertStartupMonitor('user'));
    return h;
}

module.exports = { createOutputHandlers, registerOutputIpc };
