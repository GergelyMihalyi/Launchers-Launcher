// @ts-check
'use strict';

// The pure side of the audio output: the `pactl` output parsers (the caller runs `pactl` with LC_ALL=C — lib/output/audio.js) and the
// volume step arithmetic of L1/R1 under the `volumeMax` cap. Background: docs/dev/output-tv.md

// `pactl list sinks` (LC_ALL=C) output -> [{ name, description, isDefault, monitorName? }]. `monitorName` only on an HDMI/DP sink (profile
// `hdmi-…`): PipeWire sets its `alsa.name` to the monitor name of the ELD — the EDID name of the connector it plays on (./monitor-edid.js).
/**
 * @param {string} sinksOutput
 * @param {string} [defaultSink]
 * @returns {import('../types.js').AudioSink[]}
 */
function parseSinks(sinksOutput, defaultSink) {
    const sinks = [];
    for (const block of String(sinksOutput).split(/\n(?=Sink #)/)) {
        const nameMatch = block.match(/Name:\s*(.+)/);
        if (!nameMatch) continue;
        const name = nameMatch[1].trim();
        const descMatch = block.match(/Description:\s*(.+)/);
        const profile = block.match(/device\.profile\.name = "([^"]*)"/);
        const alsaName = block.match(/alsa\.name = "([^"]*)"/);
        const monitorName = profile && /^hdmi-/.test(profile[1]) && alsaName ? alsaName[1].trim() : '';
        sinks.push({
            name,
            description: descMatch ? descMatch[1].trim() : name,
            isDefault: name === defaultSink,
            ...(monitorName ? { monitorName } : {}),
        });
    }
    return sinks;
}

// The percentage from `pactl get-sink-volume @DEFAULT_SINK@` output (no match -> 100).
function parseVolumePercent(stdout) {
    const m = String(stdout).match(/(\d+)%/);
    return m ? parseInt(m[1], 10) : 100;
}

function clampVolume(percent) {
    return Math.max(0, Math.min(100, percent));
}

// Target value of one L1/R1 step with the `volumeMax` cap: up at most to the cap — if the volume is ALREADY
// above it (e.g. raised with the TV remote), stepping up does not move it but does not pull it down
// either; down always steps.
function stepVolume(current, delta, max = 100) {
    if (delta > 0) return clampVolume(Math.min(current + delta, Math.max(max, current)));
    return clampVolume(current + delta);
}

module.exports = { parseSinks, parseVolumePercent, clampVolume, stepVolume };
