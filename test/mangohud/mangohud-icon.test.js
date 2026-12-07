'use strict';

// lib/mangohud/mangohud-icon.js — MangoHud's own icon for the cover badge, made transparent.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir, writeFile } = require('../helpers/fs.js');
const { findMangohudIcon, stripSvgBackground, mangohudBadgeIcon } = require('../../lib/mangohud/mangohud-icon.js');

test('findMangohudIcon — the host package first, then the newest branch of the flatpak extension (user, then system); none → null', () => {
    const ICON = 'icons/hicolor/scalable/apps/io.github.flightlessmango.mangohud.svg';
    const ext = '/h/.local/share/flatpak/runtime/org.freedesktop.Platform.VulkanLayer.MangoHud/x86_64';
    const files = (list) => ({ exists: (p) => list.includes(p), readdir: (d) => (d === ext ? ['25.08', '26.08'] : (() => { throw new Error('ENOENT'); })()) });
    assert.equal(findMangohudIcon({ home: '/h', ...files([`/usr/share/${ICON}`]) }), `/usr/share/${ICON}`);
    const both = [`${ext}/25.08/active/files/share/${ICON}`, `${ext}/26.08/active/files/share/${ICON}`];
    assert.equal(findMangohudIcon({ home: '/h', ...files(both) }), both[1]);
    assert.equal(findMangohudIcon({ home: '/h', ...files([]) }), null);
});

// The shape of the real icon (MangoHud 0.8): a full-size cream <rect>, the drawing, and a cream half-canvas inside the drawing.
const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-6.468 0 86.038221 86.038221">
  <defs><clipPath id="c"><rect style="opacity:1" width="207" height="243" x="893" y="-713"/></clipPath></defs>
  <g id="layer1">
    <rect
       style="display:inline;fill:#fffae3;fill-opacity:1"
       id="rect235" width="86.038216" height="86.038216" x="-6.4" y="0" />
    <path d="M 2000,0 H 5 v 983 h 1995 z" style="fill:#FFFAE3;fill-opacity:1" id="path2400" />
    <path d="M 1 1 L 2 2 z" style="fill:#f7941e" id="body" />
    <path d="M 3 3 L 4 4 z" fill="#ffffff" id="eye" />
  </g>
</svg>`;

test('stripSvgBackground — drops every shape in the full-size rect\'s colour (any case), keeps the rest; no such rect → null', () => {
    const out = stripSvgBackground(ICON_SVG);
    assert.ok(out);
    assert.ok(!/rect235|path2400/.test(out));
    for (const id of ['id="body"', 'id="eye"', 'id="c"', 'width="207"']) assert.ok(out.includes(id), id);
    assert.equal(stripSvgBackground(ICON_SVG.replace('width="86.038216"', 'width="40"')), null);
    assert.equal(stripSvgBackground('<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'), null); // no fill
    assert.equal(stripSvgBackground('<svg><rect width="10" height="10" fill="#fff"/></svg>'), null); // no viewBox
});

test('mangohudBadgeIcon — the transparent copy in the data folder (rewritten only on change); the original as a tile; none → null', () => {
    const src = tmpDir('mh-icon-src-');
    writeFile(src, 'icon.svg', ICON_SVG);
    const dir = path.join(tmpDir('mh-icon-out-'), 'badges');
    const res = mangohudBadgeIcon({ findIcon: () => path.join(src, 'icon.svg'), dir });
    assert.deepEqual(res, { file: path.join(dir, 'mangohud.svg'), tile: false });
    assert.equal(fs.readFileSync(res.file, 'utf8'), stripSvgBackground(ICON_SVG));
    fs.utimesSync(res.file, new Date(0), new Date(0));
    mangohudBadgeIcon({ findIcon: () => path.join(src, 'icon.svg'), dir });
    assert.equal(fs.statSync(res.file).mtimeMs, 0); // the same content → not rewritten

    writeFile(src, 'plain.svg', '<svg viewBox="0 0 10 10"><path d="M0 0" fill="#000"/></svg>');
    assert.deepEqual(mangohudBadgeIcon({ findIcon: () => path.join(src, 'plain.svg'), dir }), { file: path.join(src, 'plain.svg'), tile: true });
    assert.equal(mangohudBadgeIcon({ findIcon: () => null, dir }), null);
});
