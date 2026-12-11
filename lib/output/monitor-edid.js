// @ts-check
'use strict';

// The monitor name a display connector's EDID carries (the 0xFC "display product name" descriptor) — the same name PipeWire gives the
// HDMI/DP audio device of that monitor (`alsa.name`, from the ELD), so it ties a sink to a connector. Read from sysfs: KMS keeps the
// EDID of a connected but disabled output, and the file is kernel memory (no device or network I/O). Background:
// docs/dev/output-tv.md#the-startup-sink-follows-the-startup-monitor

const fs = require('node:fs');
const path = require('node:path');

const DRM_DIR = '/sys/class/drm';
const DESCRIPTOR_OFFSETS = [54, 72, 90, 108];
const MONITOR_NAME_TAG = 0xfc;

/**
 * Pure: the monitor name descriptor of an EDID base block (up to 13 characters, ended by a line feed), or null.
 * @param {Buffer|null|undefined} buf
 * @returns {string|null}
 */
function edidMonitorName(buf) {
    if (!buf || buf.length < 128) return null;
    for (const o of DESCRIPTOR_OFFSETS) {
        if (buf[o] !== 0 || buf[o + 1] !== 0 || buf[o + 3] !== MONITOR_NAME_TAG) continue;
        const name = buf.subarray(o + 5, o + 18).toString('latin1').split('\n')[0].trim();
        return name || null;
    }
    return null;
}

/**
 * Pure: the sysfs connector names an output name may stand for — KDE uses the kernel's ("HDMI-A-1"), Mutter drops the "-A" ("HDMI-1").
 * @param {string} output
 * @returns {string[]}
 */
function drmConnectorNames(output) {
    const m = /^HDMI-(\d+)$/.exec(output);
    return m ? [output, `HDMI-A-${m[1]}`] : [output];
}

/**
 * The EDID monitor name of an output (`DP-3`), or null (no such connector, no EDID, no name descriptor). Never throws.
 * @param {string} output
 * @param {{ drmDir?: string }} [opts] `drmDir` for tests
 * @returns {Promise<string|null>}
 */
async function connectorMonitorName(output, { drmDir = DRM_DIR } = {}) {
    try {
        const wanted = new Set(drmConnectorNames(String(output)));
        for (const entry of await fs.promises.readdir(drmDir)) {
            const m = /^card\d+-(.+)$/.exec(entry);
            if (!m || !wanted.has(m[1])) continue;
            const name = edidMonitorName(await fs.promises.readFile(path.join(drmDir, entry, 'edid')).catch(() => null));
            if (name) return name;
        }
    } catch { /* no sysfs (container, other OS): the name stays unknown */ }
    return null;
}

module.exports = { edidMonitorName, drmConnectorNames, connectorMonitorName };
