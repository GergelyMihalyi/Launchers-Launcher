// @ts-check
'use strict';

// DuckStation's disc-set database (`resources/discsets.yaml`, next to `gamedb.yaml`): which serials are the discs of one game — the merge key
// of its multi-disc rows (lib/launchers/shared/multi-disc.js) and the serials its playtime is summed over. Parsed by line (the file is a
// flat list: `- name:`, `  saveName:`, `  serials:` + `    - <serial>`), no YAML library. Background: docs/dev/launchers/duckstation.md

/** @typedef {{ key: string, name: string, saveName: string, serials: string[] }} DiscSet */

// A double-quoted YAML scalar → its text (`\"` and the other JSON-compatible escapes undone); unquoted → trimmed as is.
/** @param {string} raw */
function yamlString(raw) {
    const v = raw.trim();
    if (!v.startsWith('"')) return v;
    try {
        return JSON.parse(v);
    } catch (err) {
        return v.slice(1, -1);
    }
}

// serial → its set (every serial of a set points at the same object). A set of fewer than 2 serials is dropped.
/** @param {string} text @returns {Map<string, DiscSet>} */
function parseDiscSets(text) {
    /** @type {Map<string, DiscSet>} */
    const out = new Map();
    /** @type {DiscSet|null} */
    let cur = null;
    let inSerials = false;
    let index = 0;
    const flush = () => {
        if (cur && cur.name && cur.serials.length > 1) for (const s of cur.serials) if (!out.has(s)) out.set(s, cur);
    };
    for (const line of String(text == null ? '' : text).split(/\r?\n/)) {
        let m = /^- name:\s*(.+)$/.exec(line);
        if (m) {
            flush();
            cur = { key: `set:${index++}`, name: yamlString(m[1]), saveName: '', serials: [] };
            inSerials = false;
            continue;
        }
        if (!cur) continue;
        if ((m = /^ {2}saveName:\s*(.+)$/.exec(line))) { cur.saveName = yamlString(m[1]); inSerials = false; continue; }
        if (/^ {2}serials:\s*$/.test(line)) { inSerials = true; continue; }
        if (inSerials && (m = /^ {4}-\s*(\S+)\s*$/.exec(line))) { cur.serials.push(yamlString(m[1])); continue; }
        if (/^ {2}\S/.test(line)) inSerials = false;
    }
    flush();
    return out;
}

// The merge key of a disc for `mergeMultiDisc` (its set, the title, the disc's place in the set) — null = not in a known set.
/** @param {Map<string, DiscSet>} sets @param {string|null|undefined} serial */
function discSetOf(sets, serial) {
    const set = serial ? sets.get(serial) : null;
    return set ? { key: set.key, name: set.name, order: set.serials.indexOf(/** @type {string} */ (serial)) } : null;
}

// Every serial of the set the given serial belongs to (itself alone when it is in none) — the details view sums the playtime over them.
/** @param {Map<string, DiscSet>} sets @param {string|null|undefined} serial @returns {string[]} */
function discSetSerials(sets, serial) {
    if (!serial) return [];
    const set = sets.get(serial);
    return set ? [...set.serials] : [serial];
}

module.exports = { parseDiscSets, discSetOf, discSetSerials };
