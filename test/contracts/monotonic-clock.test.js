'use strict';

// Durations, deadlines, throttles and cache TTLs run on the monotonic clock (`performance.now()`), in the renderer and in main's lib/: a
// `Date.now()` difference jumps with an NTP correction / clock change / resume (it once suspended the machine right away; a clock set
// back froze a TTL cache until it caught up). `Date.now()` stays only where a wall-clock time is the point — those places are listed here
// with the reason. Background: docs/dev/renderer/overview.md#clock, docs/dev/infrastructure.md#timeouts

const { test } = require('node:test');
const assert = require('node:assert');
const { listFiles, readRepoFile } = require('../helpers/source-tree.js');

const WALL_CLOCK_OK = {
    renderer: new Map([
        ['renderer/settings/system/settings-sleep-timer.js', 1], // main's `endsAt` is an epoch time
        ['renderer/sidebar/sidebar-game-details.js', 1],         // "last played" against a stored timestamp
    ]),
    lib: new Map([
        ['lib/system-power.js', 2],                  // the sleep timer's `endsAt` (an epoch time for the renderer) + its check: a suspend stops the monotonic clock
        ['lib/exec.js', 1],                          // `since`, shown as a time of day (the elapsed time is monotonic)
        ['lib/net.js', 1],                           // a unique temp-file name
        ['lib/config/config-file.js', 1],            // the `.corrupt-<ts>` file name
        ['lib/games/game-collections.js', 2],        // a new id (+ the `now` default: a stored creation time)
        ['lib/launcher-list/launcher-list.js', 1],   // a new id
        ['lib/ipc/saves-ipc.js', 1],                 // compared with a file's mtime
        ['lib/launchers/recomplauncher-playing.js', 1], // compared with RecompLauncher's marker mtime
        ['lib/update/self-update.js', 1],            // a stored timestamp (`appliedAt`)
        ['lib/startup/safe-mode.js', 2],             // the startup-attempt record outlives the process
        // `now = Date.now` defaults: a time stored on disk / in config.json, compared after a restart
        ['lib/games/metadata/gametdb-metadata.js', 1],      // the index / download age
        ['lib/games/metadata/nlib-metadata.js', 1],         // the cached answers' age
        ['lib/games/metadata/remote-json-cache.js', 1],     // the cached answers' age
        ['lib/games/metadata/steam-metadata.js', 1],        // the store cache's age
        ['lib/launchers/flatpak-grants.js', 1],             // a grant's `at`
        ['lib/launchers/shared/cover-miss-cache.js', 1],    // a miss remembered 7 days
        ['lib/launchers/shared/libretro-thumb-index.js', 1], // the thumbnail listing's age
        ['lib/recent/games-first-seen.js', 1],              // a game's first-seen time
        ['lib/update/app-updates.js', 1],                   // `lastRunAt`
    ]),
};

for (const dir of Object.keys(WALL_CLOCK_OK)) {
    test(`${dir}/ measures durations with performance.now(), Date.now() only for wall-clock times`, () => {
        const found = new Map();
        for (const rel of listFiles(dir, '.js')) {
            const code = readRepoFile(rel).split('\n').filter((l) => !/^\s*(\/\/|\*)/.test(l)).join('\n');
            const n = (code.match(/\bDate\.now\b/g) || []).length; // a call AND a `now = Date.now` default
            if (n) found.set(rel, n);
        }
        assert.deepStrictEqual(Object.fromEntries(found), Object.fromEntries(WALL_CLOCK_OK[dir]),
            `a new Date.now() in ${dir}/: a duration → performance.now(); a real wall-clock time → a WALL_CLOCK_OK line with the reason`);
    });
}
