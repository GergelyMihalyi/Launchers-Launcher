// @ts-check
'use strict';

// The pure parser of `kscreen-doctor -j` (the KDE monitor list, displays-kde.js) + the refresh-rate rounding the GNOME backend shares.
// Background: docs/dev/output-tv.md

/** A refresh rate in Hz to 2 decimals (59.94), or `null` when missing. @param {unknown} v */
function roundHz(v) {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

// Parsed `kscreen-doctor -j` JSON -> [{ name, width, height, refresh, active, priority, label }] (connected outputs
// only). kscreen gives no friendly vendor/model name, so the label is connector + resolution (e.g.
// "DP-3 — 2560×1080"). `priority` is an int, 1-based (1 = primary); a disabled output gets 0 from kscreen
// -> sorted last (see the desktop snapshot).
// A malformed output entry (not an object, no connector name, `modes` not a list) is skipped, never thrown on — so a changed
// `kscreen-doctor -j` shape parses to fewer / no monitors and `checkParsed` raises the alert (test/tools/host-output-robustness.test.js).
/** @returns {import('../types.js').Monitor[]} */
function parseMonitors(kscreenData) {
    const outputs = kscreenData && Array.isArray(kscreenData.outputs) ? kscreenData.outputs : [];
    return outputs
        .filter((o) => o && typeof o === 'object' && o.connected && typeof o.name === 'string' && o.name)
        .map((o) => {
            const modes = Array.isArray(o.modes) ? o.modes : [];
            const mode = modes.find((m) => m && String(m.id) === String(o.currentModeId));
            const size = mode && mode.size && typeof mode.size === 'object' ? mode.size : null;
            const width = size ? size.width : null;
            const height = size ? size.height : null;
            return {
                name: o.name,
                width,
                height,
                refresh: mode ? roundHz(mode.refreshRate) : null,
                active: !!o.enabled,
                priority: Number.isFinite(o.priority) ? o.priority : 0,
                label: width && height ? `${o.name} — ${width}×${height}` : o.name,
            };
        });
}

module.exports = { parseMonitors, roundHz };
