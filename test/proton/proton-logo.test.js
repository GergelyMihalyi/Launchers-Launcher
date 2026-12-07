'use strict';

// lib/proton/proton-logo.js — Proton's logo from the user's Steam cache (never shipped in the repo).

const test = require('node:test');
const assert = require('node:assert/strict');
const { findProtonLogo, PROTON_STEAM_APPIDS } = require('../../lib/proton/proton-logo.js');

const cache = '/s/appcache/librarycache';
const fake = (files, dirs = {}) => ({
    exists: (p) => files.includes(p),
    readdir: (d) => { if (dirs[d]) return dirs[d]; throw new Error('ENOENT'); },
});

test('Proton Experimental first, then the others; the flat and the hashed-subfolder layout too; none → null', () => {
    assert.equal(PROTON_STEAM_APPIDS[0], '1493710');
    const all = [`${cache}/1493710/header.jpg`, `${cache}/2180100/header.jpg`];
    assert.equal(findProtonLogo('/s', fake(all)), all[0]);
    assert.equal(findProtonLogo('/s', fake([`${cache}/2180100_header.jpg`])), `${cache}/2180100_header.jpg`);
    const nested = `${cache}/4628710/b4c1/header.jpg`;
    assert.equal(findProtonLogo('/s', fake([nested], { [`${cache}/4628710`]: ['b4c1'] })), nested);
    assert.equal(findProtonLogo('/s', fake([])), null);
});
