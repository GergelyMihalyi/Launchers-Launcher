'use strict';

// The game key format lives in ONE place, shared/game-key.js (main + renderer). A key built or parsed by hand in lib/ or renderer/ —
// a `${…}-game-${…}` / `retroarch:${…}` / `retroarch-rom:${…}` template, a `-game-` regex or prefix test — drifts from it silently.

const test = require('node:test');
const assert = require('node:assert/strict');
const { listFiles, readRepoFile } = require('../helpers/source-tree.js');

// Comment-free source, so a key shown in a comment does not count.
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');

const HAND_MADE = [
    /-game-\$\{/,              // `${kind}-game-${id}`
    /`retroarch:\$\{/,         // `retroarch:${system}:${label}`
    /retroarch-rom:\$\{/,      // `retroarch-rom:${path}`
    /'retroarch-rom:'/,        // a prefix test / slice
    /'retroarch-game'/,        // the shared launch appId (RETROARCH_LAUNCH_APP_ID)
    /-game-\(|-game-\//,       // a `-game-` regex
    /'-game-'/,                // indexOf / includes / slice on the separator
];

test('no game key is built or parsed by hand outside shared/game-key.js', () => {
    const hits = [];
    for (const dir of ['lib', 'renderer']) {
        for (const file of listFiles(dir, '.js')) {
            const lines = strip(readRepoFile(file)).split('\n');
            lines.forEach((line, i) => {
                if (HAND_MADE.some((re) => re.test(line))) hits.push(`${file}:${i + 1}: ${line.trim()}`);
            });
        }
    }
    assert.deepEqual(hits, [], `use shared/game-key.js:\n${hits.join('\n')}`);
});
