// @ts-check
'use strict';

// MangoHud's own icon for the cover badge: the one the installed package ships (never shipped in the repo), made transparent — its
// square background is dropped and the result is written to the launcher's own data folder. If the background can't be found, the
// original icon is used and the renderer rounds its corners. Background: docs/dev/mangohud.md#cover-badge

const fs = require('fs');
const os = require('os');
const path = require('path');
const { dataHome, flatpakInstallations } = require('../xdg.js');
const { writeFileAtomic } = require('../fs-atomic.js');
const { MANGOHUD_LAYER_EXTENSION } = require('./mangohud-host.js');

/** The icon the MangoHud package installs (distro package and the flatpak extension alike). */
const MANGOHUD_ICON = path.join('share', 'icons', 'hicolor', 'scalable', 'apps', 'io.github.flightlessmango.mangohud.svg');

/**
 * MangoHud's own icon on this machine, or `null` (the renderer then draws its own): the host package (`/usr`, `/usr/local`, `~/.local`),
 * then the newest branch of the flatpak layer extension (user, then system installation).
 * @param {{ home?: string, exists?: (p: string) => boolean, readdir?: (dir: string) => string[] }} [opts]
 */
function findMangohudIcon(opts = {}) {
    const home = opts.home || os.homedir();
    const exists = opts.exists || fs.existsSync;
    const readdir = opts.readdir || ((dir) => fs.readdirSync(dir));
    const iconRel = MANGOHUD_ICON.split(path.sep).slice(1).join(path.sep); // without the leading `share`
    for (const root of ['/usr/share', '/usr/local/share', path.join(home, '.local', 'share')]) {
        const p = path.join(root, iconRel);
        if (exists(p)) return p;
    }
    for (const inst of flatpakInstallations(home)) {
        const extDir = path.join(inst, 'runtime', MANGOHUD_LAYER_EXTENSION, 'x86_64');
        let branches = [];
        try { branches = readdir(extDir).sort().reverse(); } catch { continue; }
        for (const b of branches) {
            const p = path.join(extDir, b, 'active', 'files', MANGOHUD_ICON);
            if (exists(p)) return p;
        }
    }
    return null;
}

/** An element tag's fill colour (`style="…fill:#abc…"` or `fill="#abc"`), lower case, or `null`. Pure. @param {string} tag */
function fillOf(tag) {
    const m = /(?:[;"\s]fill:\s*|\sfill=")(#[0-9a-fA-F]{3,8})/.exec(tag);
    return m ? m[1].toLowerCase() : null;
}

/** A numeric attribute of a tag. Pure. @param {string} tag @param {string} name */
function numAttr(tag, name) {
    const m = new RegExp(`\\s${name}="([-0-9.eE]+)"`).exec(tag);
    return m ? Number(m[1]) : NaN;
}

/**
 * The SVG without its background: the colour of a `<rect>` that covers the whole viewBox is the background, and every plain shape
 * filled with it is dropped (the MangoHud icon paints its cream background in two shapes — the square and half of the inner drawing's
 * canvas). `null` = no such rect (keep the original). Pure.
 * @param {string} svg
 * @returns {string|null}
 */
function stripSvgBackground(svg) {
    const vb = /\sviewBox="([^"]+)"/.exec(svg);
    const box = vb ? vb[1].trim().split(/[\s,]+/).map(Number) : [];
    if (box.length !== 4 || !(box[2] > 0) || !(box[3] > 0)) return null;
    const near = (/** @type {number} */ a, /** @type {number} */ b) => Math.abs(a - b) <= b * 0.01;
    const bg = (svg.match(/<rect\b[^>]*>/g) || []).find((tag) => near(numAttr(tag, 'width'), box[2]) && near(numAttr(tag, 'height'), box[3]));
    const colour = bg ? fillOf(bg) : null;
    if (!colour) return null;
    let removed = 0;
    const out = svg.replace(/<(?:rect|path|circle|ellipse|polygon)\b[^>]*\/>/g, (tag) => {
        if (fillOf(tag) !== colour) return tag;
        removed += 1;
        return '';
    });
    return removed ? out : null;
}

/**
 * The badge picture: `{ file, tile }` — `tile: false` = the transparent copy (`<dir>/mangohud.svg`, rewritten only when it changes),
 * `tile: true` = the original icon (no background found, or the copy could not be written); `null` = MangoHud's icon is not installed.
 * @param {{ findIcon?: () => string|null, dir?: string }} [opts]
 * @returns {{ file: string, tile: boolean }|null}
 */
function mangohudBadgeIcon(opts = {}) {
    const icon = (opts.findIcon || findMangohudIcon)();
    if (!icon) return null;
    let stripped = null;
    try { stripped = stripSvgBackground(fs.readFileSync(icon, 'utf8')); } catch { /* unreadable → the original */ }
    if (!stripped) return { file: icon, tile: true };
    const file = path.join(opts.dir || path.join(dataHome(), 'launchers-launcher', 'badges'), 'mangohud.svg');
    try {
        let old = null;
        try { old = fs.readFileSync(file, 'utf8'); } catch { /* first time */ }
        if (old !== stripped) {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            writeFileAtomic(file, stripped);
        }
    } catch {
        return { file: icon, tile: true };
    }
    return { file, tile: false };
}

module.exports = { MANGOHUD_ICON, findMangohudIcon, stripSvgBackground, mangohudBadgeIcon };
