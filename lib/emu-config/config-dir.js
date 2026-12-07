// @ts-check
'use strict';

// A folder value read from an emulator's config → a host path, with the conventions these files use: empty / `default` = the default
// folder, `~` / `~/…` = home, `:` / `:/…` = the config folder (RetroArch), relative = relative to the config folder (DuckStation / PCSX2
// write a flatpak document-portal folder as `../../…/run/user/<uid>/doc/…`). Pure.

const os = require('os');
const path = require('path');

/** `~` / `~/…` → the home folder (the RetroArch cfg writes paths like this). @param {string} p @param {string} [homeDir] */
function expandHome(p, homeDir = os.homedir()) {
    if (p === '~') return homeDir;
    if (p.startsWith('~/')) return path.join(homeDir, p.slice(2));
    return p;
}

/**
 * The folder a config value names: see the header for the conventions.
 * @param {string | null | undefined} value @param {string} base the config folder @param {string} fallback @param {string} [homeDir]
 * @returns {string}
 */
function resolveConfigDir(value, base, fallback, homeDir = os.homedir()) {
    if (!value || value === 'default') return fallback;
    if (value.startsWith(':')) return path.join(base, value.slice(1));
    const v = expandHome(value, homeDir);
    return path.isAbsolute(v) ? v : path.resolve(base, v);
}

module.exports = { expandHome, resolveConfigDir };
