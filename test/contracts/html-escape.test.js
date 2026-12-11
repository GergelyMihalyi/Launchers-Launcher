'use strict';

// One escaping style in the renderer's HTML: every template literal that builds markup with `${…}` is a `safeHtml` template
// (renderer/util.js), which escapes each value by itself — a ROM name / SSID / BT name can never go through as raw HTML. Ready,
// code-built HTML goes in as `rawHtml(...)`. Source-level checks:
//   1. an HTML template (a tag in its literal parts) with an interpolation is tagged `safeHtml` — except static markup whose every
//      interpolation is a CONSTANT_CASE name (the icon tables);
//   2. inside `safeHtml` no `esc(...)` — that would escape twice (`&amp;amp;`);
//   3. `rawHtml(...)` never wraps a data-like name (name / label / path / ssid …): text from outside must be escaped, not trusted.
// Outside templates `esc()` stays the "plain text → HTML string" primitive (`body = esc(tr('…'))`).

const { test } = require('node:test');
const assert = require('node:assert');
const { listFiles, readRepoFile } = require('../helpers/source-tree.js');

// Data-like identifiers: member names of text coming from an external source (ROM file name, BT device, SSID, config).
const DATA_NAME = /(?:^|[^\w$])(?:name|label|title|description|desc|ssid|path|text|message|error|subtitle|mac|dir|cmd|appName)\b/;
const CONST_EXPR = /^[A-Z][A-Z0-9_]*(?:\.[A-Za-z0-9_]+)*$/;
const HTML_TAG = /<[a-zA-Z/!]/;

// `rawHtml(<data-like name>)` that is code-built HTML after all. Key: `<file>|<argument>`.
const RAW_ALLOWLIST = new Set([]);

/** Every backtick template of the source, nested ones included: { tag, lits (the literal parts), exprs (the `${}` sources), line }. */
function templateLiterals(src) {
    const out = [];
    const skipQuoted = (k) => {
        const q = src[k];
        for (k++; k < src.length && src[k] !== q; k++) if (src[k] === '\\') k++;
        return k + 1;
    };
    function scan(i) {
        const exprs = [], lits = [];
        let j = i + 1, litStart = j;
        while (j < src.length && src[j] !== '`') {
            if (src[j] === '\\') { j += 2; continue; }
            if (src[j] !== '$' || src[j + 1] !== '{') { j++; continue; }
            lits.push(src.slice(litStart, j));
            let k = j + 2, depth = 1;
            while (k < src.length && depth) {
                const c = src[k];
                if (c === '`') { k = scan(k) + 1; continue; }
                if (c === '\'' || c === '"') { k = skipQuoted(k); continue; }
                if (c === '{') depth++;
                else if (c === '}') depth--;
                k++;
            }
            exprs.push(src.slice(j + 2, k - 1).replace(/\s+/g, ' ').trim());
            j = k;
            litStart = j;
        }
        lits.push(src.slice(litStart, j));
        const tag = /([A-Za-z_$][\w$]*)$/.exec(src.slice(Math.max(0, i - 20), i));
        out.push({ tag: tag ? tag[1] : '', lits, exprs, line: src.slice(0, i).split('\n').length });
        return j;
    }
    for (let i = 0; i < src.length; i++) {
        if (src[i] === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
        if (src[i] === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2); if (i < 0) break; i++; continue; }
        if (src[i] === '\'' || src[i] === '"') { i = skipQuoted(i) - 1; continue; }
        if (src[i] === '`') i = scan(i);
    }
    return out;
}

/** The arguments of the top-level `rawHtml(...)` calls of an expression. */
function rawHtmlArgs(expr) {
    const out = [];
    for (const m of expr.matchAll(/(?:^|[^\w$.])rawHtml\(/g)) {
        let k = m.index + m[0].length, depth = 1;
        const start = k;
        for (; k < expr.length && depth; k++) {
            if (expr[k] === '(') depth++;
            else if (expr[k] === ')') depth--;
        }
        out.push(expr.slice(start, k - 1).trim());
    }
    return out;
}

/** The rule breaks of one source. @param {string} rel @param {string} src @param {Set<string>} used */
function problemsOf(rel, src, used) {
    const problems = [];
    for (const tpl of templateLiterals(src)) {
        const where = `${rel}:${tpl.line}`;
        if (tpl.tag !== 'safeHtml') {
            if (tpl.exprs.length && tpl.lits.some((l) => HTML_TAG.test(l)) && !tpl.exprs.every((e) => CONST_EXPR.test(e))) {
                problems.push(`${where}: HTML template without safeHtml — \${${tpl.exprs[0].slice(0, 60)}}`);
            }
            continue;
        }
        for (const expr of tpl.exprs) {
            if (/^(?:rawHtml\()?esc\(/.test(expr)) problems.push(`${where}: esc() inside safeHtml escapes twice — \${${expr.slice(0, 60)}}`);
            for (const arg of rawHtmlArgs(expr)) {
                if (!DATA_NAME.test(arg) || !/^[\w$.[\]'"]+$/.test(arg)) continue;
                const key = `${rel}|${arg}`;
                if (RAW_ALLOWLIST.has(key)) { used.add(key); continue; }
                problems.push(`${where}: rawHtml() around data — \${rawHtml(${arg.slice(0, 60)})}`);
            }
        }
    }
    return problems;
}

test('renderer HTML templates are safeHtml, without esc() inside and without rawHtml() around data', () => {
    const problems = [];
    const used = new Set();
    for (const rel of listFiles('renderer', '.js')) {
        if (rel === 'renderer/util.js') continue;
        problems.push(...problemsOf(rel, readRepoFile(rel), used));
    }
    assert.deepStrictEqual(problems, [], 'build markup with safeHtml`…` (code-built HTML as rawHtml(...)), see renderer/util.js');
    const stale = [...RAW_ALLOWLIST].filter((k) => !used.has(k));
    assert.deepStrictEqual(stale, [], 'superfluous (no longer occurring) entry in the RAW_ALLOWLIST');
});

test('the guard really catches the three mistakes (self-check)', () => {
    const src = [
        'a.innerHTML = `<b>${row.name}</b>`;',                    // 1. untagged HTML template
        'b.innerHTML = safeHtml`<i>${esc(row.label)}</i>`;',      // 2. esc inside safeHtml
        'c.innerHTML = safeHtml`<i>${rawHtml(game.title)}</i>`;', // 3. rawHtml around data
        'd.innerHTML = safeHtml`<i>${row.name}${rawHtml(btnIcon("x"))}</i>`;', // fine
        'e.innerHTML = `<svg ${ICON_ATTRS}></svg>`;',              // fine: static markup
        'f = `no html ${name}`;',                                   // fine: not HTML
    ].join('\n');
    const problems = problemsOf('x.js', src, new Set());
    assert.strictEqual(problems.length, 3, problems.join('\n'));
    assert.match(problems[0], /x\.js:1: HTML template without safeHtml/);
    assert.match(problems[1], /x\.js:2: esc\(\) inside safeHtml/);
    assert.match(problems[2], /x\.js:3: rawHtml\(\) around data/);
});
