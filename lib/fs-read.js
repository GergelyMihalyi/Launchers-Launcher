// @ts-check
'use strict';

// Reads that never throw: a small file as JSON or text (missing / unreadable / invalid → null), a small file parsed once per change
// (`readParsedSync`), and an exact byte range of an open file (the disc-image header readers). The synchronous ones are for small local files or the scan worker only — never a ROM path in the main
// process (an NFS `hard` mount waits for a sleeping NAS). Background: docs/dev/infrastructure.md

const fs = require('fs');
const fsp = require('fs/promises');

// A UTF-8 BOM (a Windows-made file — RecompLauncher's `library.json`) would fail JSON.parse.
/** @param {string} text */
const parseJson = (text) => JSON.parse(text.replace(/^﻿/, ''));

/** @param {string} file @returns {any} the parsed JSON, or null */
function readJsonSync(file) {
    try {
        return parseJson(fs.readFileSync(file, 'utf8'));
    } catch {
        return null;
    }
}

/** @param {string} file @returns {Promise<any>} the parsed JSON, or null */
async function readJson(file) {
    try {
        return parseJson(await fsp.readFile(file, 'utf8'));
    } catch {
        return null;
    }
}

/** @param {string} file @returns {string|null} */
function readTextSync(file) {
    try {
        return fs.readFileSync(file, 'utf8');
    } catch {
        return null;
    }
}

/** @param {string} file @returns {Promise<string|null>} */
async function readText(file) {
    try {
        return await fsp.readFile(file, 'utf8');
    } catch {
        return null;
    }
}

/** Exactly `length` bytes of an open file from `position`, or null (the file is shorter / a read error). @param {number} fd @param {number} position @param {number} length */
function readAt(fd, position, length) {
    const buf = Buffer.alloc(length);
    try {
        return fs.readSync(fd, buf, 0, length, position) === length ? buf : null;
    } catch {
        return null;
    }
}

/** @type {Map<string, { stamp: string, value: any }>} file → its parsed value at that mtime + size */
const parsedMemo = new Map();

/**
 * A small local file parsed again only when it changed (mtime + size) — an emulator's bookkeeping file, asked per game by the Games panel
 * filter, is read once. `parse(bytes, stat)`; a missing / unreadable file or a throwing parse → `fallback()` (not remembered). The value
 * is shared between callers: never mutate it. One parser per file.
 * @template T
 * @param {string} file
 * @param {(buf: Buffer, st: fs.Stats) => T} parse
 * @param {() => T} fallback
 * @returns {T}
 */
function readParsedSync(file, parse, fallback) {
    try {
        const st = fs.statSync(file);
        const stamp = `${st.mtimeMs}:${st.size}`;
        const hit = parsedMemo.get(file);
        if (hit && hit.stamp === stamp) return hit.value;
        const value = parse(fs.readFileSync(file), st);
        parsedMemo.set(file, { stamp, value });
        return value;
    } catch {
        parsedMemo.delete(file);
        return fallback();
    }
}

module.exports = { readJsonSync, readJson, readTextSync, readText, readAt, readParsedSync };
