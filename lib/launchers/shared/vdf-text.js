// @ts-check
'use strict';

// Valve's text KeyValues format (VDF: Steam's `config.vdf`, `localconfig.vdf`, a compatibility tool's `compatibilitytool.vdf`) → a plain
// object tree. Pure. Strings are quoted (`\"`, `\\`, `\n`, `\t` escapes) or bare words; `{ … }` opens a block; `// …` is a comment;
// a `[$WIN32]`-style condition after a value is skipped. A repeated key keeps the last value. Never throws: a truncated file gives
// what was read up to that point.

/**
 * @typedef {{ [key: string]: string | VdfNode }} VdfNode
 */

const ESCAPES = /** @type {Record<string, string>} */ ({ n: '\n', t: '\t', '\\': '\\', '"': '"' });

/** @param {string} text @returns {VdfNode} */
function parseVdf(text) {
    const t = String(text || '');
    let i = 0;

    /** @returns {string|null} the next token: `{`, `}`, a string (`"…"` or bare) — `null` at the end */
    function next() {
        for (;;) {
            while (i < t.length && /\s/.test(t[i])) i++;
            if (t[i] === '/' && t[i + 1] === '/') {
                while (i < t.length && t[i] !== '\n') i++;
                continue;
            }
            if (t[i] === '[') { // a platform condition — not a key or value
                while (i < t.length && t[i] !== ']') i++;
                i++;
                continue;
            }
            break;
        }
        if (i >= t.length) return null;
        const c = t[i];
        if (c === '{' || c === '}') { i++; return c; }
        let s = '';
        if (c === '"') {
            i++;
            while (i < t.length && t[i] !== '"') {
                if (t[i] === '\\' && i + 1 < t.length) {
                    const e = t[i + 1];
                    s += Object.hasOwn(ESCAPES, e) ? ESCAPES[e] : `\\${e}`;
                    i += 2;
                    continue;
                }
                s += t[i++];
            }
            i++;
            return `"${s}`; // marked as a string, so a quoted "{" is not a brace
        }
        while (i < t.length && !/[\s{}"]/.test(t[i])) s += t[i++];
        return `"${s}`;
    }

    /** @returns {VdfNode} */
    function block() {
        /** @type {VdfNode} */
        const out = {};
        for (;;) {
            const k = next();
            if (k === null || k === '}') return out;
            if (k === '{') { block(); continue; } // a block without a key: skipped
            const v = next();
            if (v === null) return out;
            if (v === '}') return out;
            out[k.slice(1)] = v === '{' ? block() : v.slice(1);
        }
    }

    return block();
}

/**
 * A nested node by keys, case-insensitively (Steam writes `Steam`/`steam`, `apps`/`Apps` …). Pure.
 * @param {unknown} node @param {...string} keys @returns {VdfNode|string|undefined}
 */
function vdfGet(node, ...keys) {
    let cur = /** @type {any} */ (node);
    for (const key of keys) {
        if (!cur || typeof cur !== 'object') return undefined;
        const want = key.toLowerCase();
        const hit = Object.keys(cur).find((k) => k.toLowerCase() === want);
        if (hit === undefined) return undefined;
        cur = cur[hit];
    }
    return cur;
}

module.exports = { parseVdf, vdfGet };
