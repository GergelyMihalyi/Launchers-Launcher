// @ts-check
'use strict';

// Where a command's executable is — the `which` lookup without spawning `which`: an absolute path if it is an executable file, else the
// first executable file named `cmd` on PATH. Synchronous, for local program paths only (never a ROM path). Background:
// docs/dev/infrastructure.md

const fs = require('fs');
const path = require('path');

/** @param {string} p */
function isExecutableFile(p) {
    try {
        fs.accessSync(p, fs.constants.X_OK);
        return fs.statSync(p).isFile();
    } catch {
        return false;
    }
}

/**
 * `cmd` → its absolute path: an absolute `cmd` when it is an executable file, a bare name (no `/`) by the first executable on `envPath`;
 * null when none — and for a relative path with a `/` (it depends on the working folder).
 * @param {string} cmd
 * @param {string} [envPath]
 * @returns {string | null}
 */
function resolveOnPath(cmd, envPath = process.env.PATH || '') {
    if (!cmd) return null;
    if (path.isAbsolute(cmd)) return isExecutableFile(cmd) ? cmd : null;
    if (cmd.includes('/')) return null;
    for (const dir of envPath.split(path.delimiter).filter(Boolean)) {
        const p = path.join(dir, cmd);
        if (isExecutableFile(p)) return p;
    }
    return null;
}

module.exports = { resolveOnPath };
