// @ts-check
'use strict';

// Is a game of RecompLauncher running right now? Its own "playing" markers say: `<data root>/playing/<game folder name>`, written when a
// game starts, touched every 20 s while it runs, removed when it ends (read in its source, 2026-12-10 `main`: `playing_file`, the marker
// loop); a marker left by a killed RecompLauncher goes stale (it clears those at its next start). Asked before closing RecompLauncher
// after a game (lib/launch/launcher-after-game.js): a game the player started from its own window must not go with it.
// Background: docs/dev/launchers/recomplauncher.md

const fs = require('fs');
const path = require('path');

/** A marker untouched this long belongs to no running game (it is touched every 20 s). */
const MARKER_FRESH_MS = 60 * 1000;

/**
 * Does any fresh marker exist under `<root>/playing`? A missing / unreadable folder = no.
 * @param {string} root RecompLauncher's data root (`recomplauncherDataRoot()`)
 * @param {number} [nowMs] wall clock (the markers' mtime is wall-clock time)
 * @returns {boolean}
 */
function recompGameRunning(root, nowMs = Date.now()) {
    const dir = path.join(root, 'playing');
    let names;
    try {
        names = fs.readdirSync(dir);
    } catch {
        return false;
    }
    return names.some((name) => {
        try {
            const st = fs.statSync(path.join(dir, name));
            return st.isFile() && nowMs - st.mtimeMs < MARKER_FRESH_MS;
        } catch {
            return false;
        }
    });
}

module.exports = { recompGameRunning, MARKER_FRESH_MS };
