'use strict';

// The colour schemes (styles/sidebar/06-sidebar-color-schemes.css, docs/dev/renderer/sidebar.md#color-schemes): every `COLOR_SCHEMES` id of
// lib/prefs.js has its token block and its settings row, the swatch-only mint block repeats the base tokens, and no stylesheet paints with a
// literal the schemes cannot re-colour (the translucent white / mint / cyan / red / dark-scrim rgba()s of the original dark look).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const { COLOR_SCHEMES, DEFAULT_COLOR_SCHEME } = require('../../lib/prefs.js');

const SCHEME_CSS = 'styles/sidebar/06-sidebar-color-schemes.css';

// `selector { body }` pairs of the innermost blocks, comments stripped (enough for these flat stylesheets + @media / @keyframes).
function cssBlocks(css) {
    const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
    return [...clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
}

function tokensOf(body) {
    const out = {};
    for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
    return out;
}

function schemeBlock(id) {
    return cssBlocks(read(SCHEME_CSS)).find((b) => b.selector === `[data-color-scheme="${id}"]`);
}

test('every COLOR_SCHEMES id has a token block, and mint is the default', () => {
    assert.equal(DEFAULT_COLOR_SCHEME, 'mint');
    for (const id of COLOR_SCHEMES) assert.ok(schemeBlock(id), `no [data-color-scheme="${id}"] block in ${SCHEME_CSS}`);
    const ids = cssBlocks(read(SCHEME_CSS))
        .map((b) => /^\[data-color-scheme="([\w-]+)"\]$/.exec(b.selector))
        .filter(Boolean).map((m) => m[1]);
    assert.deepEqual([...new Set(ids)].sort(), [...COLOR_SCHEMES].sort(), 'a scheme block without a COLOR_SCHEMES entry');
});

test('the settings rows list exactly the COLOR_SCHEMES ids, in the same order', () => {
    const src = read('renderer/settings/settings-color-scheme.js');
    const table = /const COLOR_SCHEME_ROWS = \[([\s\S]*?)\];/.exec(src);
    assert.ok(table, 'COLOR_SCHEME_ROWS not found');
    const ids = [...table[1].matchAll(/id: '([\w-]+)'/g)].map((m) => m[1]);
    assert.deepEqual(ids, COLOR_SCHEMES);
});

test('the swatch-only mint block repeats the base tokens', () => {
    const base = {};
    for (const b of cssBlocks(read('styles/01-base.css'))) if (b.selector === ':root') Object.assign(base, tokensOf(b.body));
    const mint = tokensOf(schemeBlock('mint').body);
    assert.ok(Object.keys(mint).length > 0);
    for (const [name, value] of Object.entries(mint)) assert.equal(value, base[name], `${name} of the mint block ≠ the base token`);
});

// Colours that sit on game art or on a fixed dark / black surface in EVERY scheme (sidebar.md#color-schemes "Exceptions").
const FIXED_COLOR_RULES = {
    'styles/07-screen-overlays.css': ['.attract-icon', '.attract-clock', '.fatal-overlay-message:not(:empty)'],
    'styles/09-mangohud-preview.css': '*',
};
const FORBIDDEN = /rgba\((?:255, 255, 255|94, 224, 184|0, 229, 255|255, 61, 110|255, 107, 107|11, 13, 18|4, 4, 10|6, 8, 12|12, 14, 20|13, 13, 26),|#(?:5ee0b8|0b0d12|141822|f2f4f8|ffb454)\b/i;

test('no stylesheet paints with a literal the colour schemes cannot re-colour', () => {
    const files = [
        ...fs.readdirSync(path.join(root, 'styles')).filter((f) => f.endsWith('.css')).map((f) => `styles/${f}`),
        ...fs.readdirSync(path.join(root, 'styles', 'sidebar')).filter((f) => f.endsWith('.css')).map((f) => `styles/sidebar/${f}`),
    ];
    const bad = [];
    for (const file of files) {
        const fixed = FIXED_COLOR_RULES[file];
        if (fixed === '*') continue;
        for (const { selector, body } of cssBlocks(read(file))) {
            if (selector === ':root' || selector.startsWith('[data-color-scheme=') || selector.startsWith(':root[')) continue; // the tokens
            if (fixed && fixed.includes(selector)) continue;
            const m = FORBIDDEN.exec(body);
            if (m) bad.push(`${file} ${selector}: ${m[0]}`);
        }
    }
    assert.deepEqual(bad, [], 'use color-mix() over --ink / --accent / --accent2 / --bg / --shadow, or a token');
});
