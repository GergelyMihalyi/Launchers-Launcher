#!/usr/bin/env node
// @ts-check
'use strict';

// Prints the start plan of `bin/start.sh` (the entry point of `npm start`, the watcher and the menu icon): the Electron binary,
// the `lib/startup/ozone-platform.js` `pickOzonePlatform()` decision and the display variables to export — one `key=value` per
// line. The shell script then `exec`s Electron with `--ozone-platform=<x>`, so no wrapper process stays alive for the whole run
// (a Node wrapper that spawned Electron and waited cost ~27 MB, `npm` above it another ~48 MB — measured 2026-12-03).
// The CLI switch is REQUIRED: Chromium picks the ozone platform before the JS (main.js) loads, so an
// `app.commandLine.appendSwitch` is too late — when started without env (systemd --user watcher) it would fall back to x11 →
// "Missing X server or $DISPLAY" → SIGTRAP.
// It runs on the PATH `node`, NOT Electron's: an install from before the `engines` bump to 24 (2026-12-06) may still have Node 22 —
// keep this file and lib/startup/ozone-platform.js free of Node 24-only APIs.

const { pickOzonePlatform } = require('../lib/startup/ozone-platform.js');

/**
 * @param {{ platform: string, display?: string | null, waylandDisplay?: string | null }} ozone
 * @param {string} electronBin
 * @param {NodeJS.ProcessEnv} env
 * @returns {string} the plan, `key=value` lines (a value never holds a newline — such a value is dropped)
 */
function formatStartPlan(ozone, electronBin, env) {
    const lines = [`electron=${electronBin}`, `ozone=${ozone.platform}`];
    if (ozone.display && !env.DISPLAY) lines.push(`display=${ozone.display}`);
    if (ozone.waylandDisplay && !env.WAYLAND_DISPLAY) lines.push(`wayland_display=${ozone.waylandDisplay}`);
    return lines.filter((l) => !/[\r\n]/.test(l)).join('\n') + '\n';
}

if (require.main === module) {
    const electronBin = /** @type {string} */ (/** @type {unknown} */ (require('electron')));
    process.stdout.write(formatStartPlan(pickOzonePlatform(), electronBin, process.env));
}

module.exports = { formatStartPlan };
