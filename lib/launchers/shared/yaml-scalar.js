// @ts-check
'use strict';

// One YAML scalar of a flat, line-parsed file (DuckStation's `discsets.yaml`, RPCS3's `games.yml`) → its text. yaml-cpp's emitter
// quotes a value it cannot write plain (`&`, `: `, ` #`, a leading `*` …): double-quoted with JSON-compatible escapes, or single-quoted
// with `''` for a quote. Pure; never throws.

/** @param {string} raw */
function yamlScalar(raw) {
    const v = String(raw).trim();
    if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
    if (!v.startsWith('"')) return v;
    try {
        return JSON.parse(v);
    } catch {
        return v.slice(1, -1);
    }
}

module.exports = { yamlScalar };
