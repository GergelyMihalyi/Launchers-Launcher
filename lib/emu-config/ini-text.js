// @ts-check
'use strict';

// Reading an emulator's own INI / cfg text as pure functions — the `key = value` lines of a `[Section]` (DuckStation, PCSX2, PPSSPP,
// Dolphin, RPCS3's Qt ini), one value of it, one value of RetroArch's sectionless `retroarch.cfg` — and writing a whole INI from a table
// (the starting configs). Not a general INI library: no escapes, no multi-line values — none of these files use them. Editing ONE value
// in place: emulator-config-edit.js; a folder value → a path: config-dir.js.

/**
 * Every `key = value` line of `[section]` in file order (every occurrence of the section), key and value trimmed; blank lines,
 * `;` / `#` comments and lines without `=` skipped. A UTF-8 BOM and CRLF are tolerated.
 * @param {string | null | undefined} text @param {string} section
 * @returns {Array<[string, string]>}
 */
function iniEntries(text, section) {
    const out = [];
    let inSection = false;
    for (const raw of String(text == null ? '' : text).replace(/^﻿/, '').split(/\r?\n/)) {
        const line = raw.trim();
        const head = /^\[(.+)\]$/.exec(line);
        if (head) { inSection = head[1].trim() === section; continue; }
        if (!inSection || !line || line.startsWith(';') || line.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq > 0) out.push([line.slice(0, eq).trim(), line.slice(eq + 1).trim()]);
    }
    return /** @type {Array<[string, string]>} */ (out);
}

/**
 * The value of `key` in `[section]` (the first occurrence), trimmed, a surrounding `"…"` pair stripped; null if missing.
 * @param {string | null | undefined} text @param {string} section @param {string} key
 * @returns {string | null}
 */
function iniValue(text, section, key) {
    const hit = iniEntries(text, section).find(([k]) => k === key);
    return hit ? hit[1].replace(/^"(.*)"$/, '$1') : null;
}

/**
 * The value of a `key = "value"` line of a sectionless cfg (RetroArch; the quotes stripped, an unquoted value taken as it is); null if
 * missing. The first occurrence wins.
 * @param {string | null | undefined} text @param {string} key
 * @returns {string | null}
 */
function cfgValue(text, key) {
    for (const raw of String(text == null ? '' : text).split(/\r?\n/)) {
        const eq = raw.indexOf('=');
        if (eq <= 0 || raw.slice(0, eq).trim() !== key) continue;
        return raw.slice(eq + 1).trim().replace(/^"(.*)"$/, '$1');
    }
    return null;
}

/**
 * An INI text from `{ Section: { key: value } }` (insertion order; a value array = the key repeated, e.g. PCSX2's `RecursivePaths`).
 * @param {Record<string, Record<string, string | number | boolean | Array<string>>>} sections
 * @returns {string}
 */
function buildIni(sections) {
    const out = [];
    for (const [name, keys] of Object.entries(sections)) {
        if (out.length) out.push('');
        out.push(`[${name}]`);
        for (const [key, value] of Object.entries(keys)) {
            for (const v of Array.isArray(value) ? value : [value]) out.push(`${key} = ${typeof v === 'boolean' ? (v ? 'true' : 'false') : v}`);
        }
    }
    return `${out.join('\n')}\n`;
}

module.exports = { iniEntries, iniValue, cfgValue, buildIni };
