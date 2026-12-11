// @ts-check
'use strict';

// The saved startup audio device follows a FINAL change of the startup monitor (lib/output/monitor-switch.js; user decision 2026-12-10):
// an HDMI/DP startup sink of another monitor is replaced by the new monitor's own sink — found by the monitor name its EDID and the
// sink's ELD share — which becomes the startup AND the current default sink, with a warning toast (`audio-sink-changed` +
// `startupFollowed`). Not found in time → only the warning (`startupOrphan`). A USB / analog / Bluetooth startup sink and a missing one
// are never touched; with `keepOtherMonitors` a sink still present stays (its monitor stays on). Background:
// docs/dev/output-tv.md#the-startup-sink-follows-the-startup-monitor

const { connectorMonitorName } = require('./monitor-edid.js');
const { STARTUP_SINK_POLL_MS, STARTUP_SINK_POLL_TRIES } = require('../timings.js');

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Pure: an HDMI/DP sink by its PipeWire node name (`alsa_output.<card>.hdmi-stereo-extra2`) — also once its monitor is off and it is gone. */
function isHdmiSinkName(name) {
    return /\.hdmi-/.test(String(name));
}

/**
 * Pure: one check of the saved startup sink against the current sink list. `keep` = nothing to do (not an HDMI sink / already the
 * monitor's own / still present beside kept monitors), `wait` = the monitor's own sink is not there (yet), `{ sink }` = switch to it.
 * @param {{ stored: string|null, sinks: import('../types.js').AudioSink[], monitorName: string|null, keepOthers: boolean }} p
 * @returns {'keep'|'wait'|{ sink: import('../types.js').AudioSink }}
 */
function followStep({ stored, sinks, monitorName, keepOthers }) {
    if (!stored || !isHdmiSinkName(stored)) return 'keep';
    const own = monitorName ? sinks.filter((s) => s.monitorName === monitorName) : [];
    if (own.some((s) => s.name === stored)) return 'keep';
    if (keepOthers && sinks.some((s) => s.name === stored)) return 'keep';
    return own.length === 1 ? { sink: own[0] } : 'wait';
}

/**
 * @param {Object} deps
 * @param {{ listAudioSinks: () => Promise<import('../types.js').AudioSink[]>, setAudioSink: (name: string) => Promise<void> }} deps.audio
 * @param {{ readDisplayConfig: () => any, writeDisplayConfig: (patch: any) => any }} deps.displays
 * @param {(msg: string) => void} deps.log
 * @param {(channel: string, payload?: any) => void} deps.sendToRenderer
 * @param {(output: string) => Promise<string|null>} [deps.monitorNameOf] the EDID monitor name of an output (tests)
 * @param {number} [deps.intervalMs] @param {number} [deps.tries] @param {(ms: number) => Promise<unknown>} [deps.sleep] (tests)
 */
function createStartupSinkFollow({
    audio, displays, log, sendToRenderer, monitorNameOf = connectorMonitorName,
    intervalMs = STARTUP_SINK_POLL_MS, tries = STARTUP_SINK_POLL_TRIES, sleep = defaultSleep,
}) {
    let generation = 0;

    // A disabled monitor's sink lingers for a moment and a woken TV's sink appears seconds later, so the list is re-checked. A newer
    // monitor switch (`cancel`) or a startup sink picked by hand meanwhile ends the run silently. Never throws.
    async function follow(output) {
        const gen = ++generation;
        const stored = displays.readDisplayConfig().sink;
        if (!stored || !isHdmiSinkName(stored)) return;
        const keepOthers = displays.readDisplayConfig().keepOtherMonitors === true;
        const monitorName = await monitorNameOf(output);
        const current = () => gen === generation && displays.readDisplayConfig().sink === stored;
        let sinks = [];
        for (let i = 0; i <= tries; i++) {
            if (i > 0) await sleep(intervalMs);
            if (!current()) return;
            try { sinks = await audio.listAudioSinks(); } catch { continue; }
            const step = followStep({ stored, sinks, monitorName, keepOthers });
            if (step === 'keep') return;
            if (step !== 'wait') return switchTo(step.sink, stored, output);
        }
        if (!current() || sinks.some((s) => s.name === stored)) return;
        log(`Startup audio device (${stored}) belongs to a monitor that is off — no own audio device of ${output} (${monitorName || 'no EDID name'})`);
        sendToRenderer('audio-sink-changed', { success: false, name: stored, startupOrphan: true });
    }

    async function switchTo(sink, stored, output) {
        try {
            await audio.setAudioSink(sink.name);
            displays.writeDisplayConfig({ sink: sink.name });
            log(`Startup audio device follows the startup monitor ${output}: ${stored} -> ${sink.name}`);
            sendToRenderer('audio-sink-changed', { success: true, name: sink.name, description: sink.description, startupFollowed: true });
        } catch (err) {
            log(`Startup audio device follow error: ${err && err.message}`);
            sendToRenderer('audio-sink-changed', { success: false, name: sink.name });
        }
    }

    return { follow, cancel: () => { generation++; } };
}

module.exports = { createStartupSinkFollow, followStep, isHdmiSinkName };
