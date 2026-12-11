// @ts-check
'use strict';

// Proton's logo for the cover badge, from the user's own Steam client cache — the repo never ships it (Valve's brand), like Lossless
// Scaling's duck (lib/frame-gen/lsfg-vk.js `findLosslessLogo`). Proton is a Steam "app"; its `header.jpg` (460×215) has the logo on
// the left, a square at x 21–128, y 54–161 (the renderer crops it: styles/16-cover-badges.css `.proton-logo`). Background: docs/dev/proton.md

const fs = require('fs');
const path = require('path');

/** Proton Experimental, Proton Hotfix, Proton 11.0 — the first cached one wins. */
const PROTON_STEAM_APPIDS = Object.freeze(['1493710', '2180100', '4628710']);

/**
 * `appcache/librarycache/<appid>/header.jpg`, the newer `<appid>/<hash>/header.jpg`, or the old flat `<appid>_header.jpg`; `null` if none.
 * @param {string} steamRoot
 * @param {{ exists?: (p: string) => boolean, readdir?: (dir: string) => string[] }} [opts]
 */
function findProtonLogo(steamRoot, opts = {}) {
    const exists = opts.exists || fs.existsSync;
    const readdir = opts.readdir || ((dir) => fs.readdirSync(dir));
    const cache = path.join(steamRoot, 'appcache', 'librarycache');
    for (const id of PROTON_STEAM_APPIDS) {
        for (const p of [path.join(cache, id, 'header.jpg'), path.join(cache, `${id}_header.jpg`)]) if (exists(p)) return p;
        let subs = [];
        try { subs = readdir(path.join(cache, id)); } catch { continue; }
        for (const s of subs) {
            const p = path.join(cache, id, s, 'header.jpg');
            if (exists(p)) return p;
        }
    }
    return null;
}

module.exports = { PROTON_STEAM_APPIDS, findProtonLogo };
