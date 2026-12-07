// @ts-check
'use strict';

// Reading and setting ONE value in an emulator's own config file, as text — everything else (comments, order, spacing, a UTF-8 BOM, CRLF)
// stays byte-identical. Four formats: `ini` (`[Section]` + `Key = Value`: DuckStation, PCSX2, Dolphin, PPSSPP), `cfg` (RetroArch
// `key = "value"`), `xml` (one `<tag>` inside a `<block>`: Cemu), `json` (a top-level key: Ryujinx). Pure. Used by
// lib/frame-gen/emulator-vulkan.js (the renderer → Vulkan) and lib/update/rpcs3-update.js. Background: docs/dev/frame-gen.md#the-setup-wizard

const { escapeRegExp: escapeRe } = require('../parse.js');

/** @typedef {{ format: 'ini', section: string, key: string } | { format: 'cfg', key: string }
 *  | { format: 'xml', block: string, tag: string } | { format: 'json', key: string }} ConfigWhere */

const eolOf = (text) => (text.includes('\r\n') ? '\r\n' : '\n');

/** The line range `[start, end)` of an INI section's body, or `null`. @param {string[]} lines @param {string} section */
function iniSectionRange(lines, section) {
    const head = lines.findIndex((l) => l.replace(/^﻿/, '').trim() === `[${section}]`);
    if (head < 0) return null;
    let end = head + 1;
    while (end < lines.length && !/^\s*\[.*\]\s*$/.test(lines[end])) end++;
    return { head, start: head + 1, end };
}

/**
 * The value of `where` in `text` — `null` when the key (or file structure) is missing.
 * @param {string} text @param {ConfigWhere} where
 * @returns {string|null}
 */
function readConfigValue(text, where) {
    const src = String(text || '');
    if (where.format === 'ini') {
        const lines = src.split(/\r?\n/);
        const r = iniSectionRange(lines, where.section);
        if (!r) return null;
        const re = new RegExp(`^\\s*${escapeRe(where.key)}\\s*=\\s*(.*?)\\s*$`);
        for (let i = r.start; i < r.end; i++) { const m = re.exec(lines[i]); if (m) return m[1]; }
        return null;
    }
    if (where.format === 'cfg') {
        const m = new RegExp(`^\\s*${escapeRe(where.key)}\\s*=\\s*"([^"]*)"\\s*$`, 'm').exec(src);
        return m ? m[1] : null;
    }
    if (where.format === 'xml') {
        const block = new RegExp(`<${escapeRe(where.block)}>([\\s\\S]*?)</${escapeRe(where.block)}>`).exec(src);
        const m = block && new RegExp(`<${escapeRe(where.tag)}>([^<]*)</${escapeRe(where.tag)}>`).exec(block[1]);
        return m ? m[1].trim() : null;
    }
    try {
        const v = JSON.parse(src.replace(/^﻿/, ''))[where.key];
        return v == null ? null : String(v);
    } catch {
        return null;
    }
}

/**
 * `text` with `where` set to `value` (replaced in place; a missing key is added to its section/block, a missing INI section is
 * appended). Throws on a file it cannot edit safely (an XML without the block, broken JSON) — the caller writes nothing then.
 * @param {string} text @param {ConfigWhere} where @param {string} value
 */
function writeConfigValue(text, where, value) {
    const src = String(text || '');
    const eol = eolOf(src);
    if (where.format === 'ini') {
        const lines = src.split(/\r?\n/);
        const r = iniSectionRange(lines, where.section);
        const re = new RegExp(`^(\\s*${escapeRe(where.key)}\\s*=\\s*).*$`);
        if (!r) {
            const tail = src.length && !src.endsWith('\n') ? eol : '';
            return `${src}${tail}${eol}[${where.section}]${eol}${where.key} = ${value}${eol}`;
        }
        for (let i = r.start; i < r.end; i++) {
            if (re.test(lines[i])) { lines[i] = lines[i].replace(re, `$1${value}`); return lines.join(eol); }
        }
        let at = r.end;
        while (at > r.start && !lines[at - 1].trim()) at--; // before the blank lines that close the section
        lines.splice(at, 0, `${where.key} = ${value}`);
        return lines.join(eol);
    }
    if (where.format === 'cfg') {
        const re = new RegExp(`^(\\s*${escapeRe(where.key)}\\s*=\\s*)"[^"]*"`, 'm');
        if (re.test(src)) return src.replace(re, `$1"${value}"`);
        const tail = src.length && !src.endsWith('\n') ? eol : '';
        return `${src}${tail}${where.key} = "${value}"${eol}`;
    }
    if (where.format === 'xml') {
        const blockRe = new RegExp(`(<${escapeRe(where.block)}>)([\\s\\S]*?)(</${escapeRe(where.block)}>)`);
        const block = blockRe.exec(src);
        if (!block) throw new Error(`no <${where.block}> block`);
        const tagRe = new RegExp(`(<${escapeRe(where.tag)}>)[^<]*(</${escapeRe(where.tag)}>)`);
        const body = tagRe.test(block[2])
            ? block[2].replace(tagRe, `$1${value}$2`)
            : `${eol}<${where.tag}>${value}</${where.tag}>${block[2]}`;
        return src.replace(blockRe, `$1${body}$3`);
    }
    const bom = src.startsWith('﻿') ? '﻿' : '';
    const obj = JSON.parse(src.slice(bom.length)); // broken JSON → throws
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('not a JSON object');
    const indent = (/\n([ \t]+)"/.exec(src) || [null, '  '])[1];
    obj[where.key] = value;
    return bom + JSON.stringify(obj, null, indent).replace(/\n/g, eol) + (/\r?\n$/.test(src) ? eol : '');
}

module.exports = { readConfigValue, writeConfigValue };
