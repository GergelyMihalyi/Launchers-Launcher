'use strict';

// The renderer entry page (lib/launch/main-window.js ENTRY_PAGE): its markup, shared (main + renderer) and renderer <script src> lists (in order), boot scripts,
// stylesheet links and DOM ids. Shared by the source-level contract tests (renderer-smoke, dom-ids, csp, css-links, entry-pages). A list
// (`ENTRY_PAGES`) so the tests stay page-agnostic — today it holds the one page.

const fs = require('node:fs');
const path = require('node:path');
const { ENTRY_PAGE } = require('../../lib/launch/main-window.js');

const root = path.join(__dirname, '..', '..');

/** An ES module's static sibling imports (`import … from './x.js'`), as repo-relative paths. */
function moduleImports(rel) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    return [...src.matchAll(/^import\s[^;]*?from\s+'(\.[^']+)';/gm)].map((m) => path.posix.join(path.posix.dirname(rel), m[1]));
}

/** A module entry's whole graph in evaluation order (dependencies first, a cycle's back edge skipped — the ESM post-order). */
function moduleGraph(entry, seen = new Set(), out = []) {
    if (seen.has(entry)) return out;
    seen.add(entry);
    for (const dep of moduleImports(entry)) moduleGraph(dep, seen, out);
    out.push(entry);
    return out;
}

function readEntry(file) {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    const markup = html.replace(/<!--[\s\S]*?-->/g, '');
    // The renderer's <script>s with their attributes: a classic one runs at once, a `defer` one and a `type="module"` one after the parse,
    // in document order (a module entry = its whole import graph).
    const tags = [...markup.matchAll(/<script\s+([^>]*)><\/script>/g)].map((m) => ({
        src: (m[1].match(/src="([^"]+)"/) || [])[1],
        module: /type="module"/.test(m[1]),
        defer: /\bdefer\b/.test(m[1]),
    })).filter((t) => t.src && t.src.startsWith('renderer/') && !t.src.startsWith('renderer/boot/'));
    const seen = new Set(); // one module map per page: a file evaluates once, where the first tag's graph reaches it
    const late = tags.filter((t) => t.module || t.defer).flatMap((t) => (t.module ? moduleGraph(t.src, seen) : [t.src]));
    return {
        file,
        html,
        markup,
        // `shared/` = the main + renderer modules (IIFE + guarded module.exports), loaded before the renderer.
        shared: [...markup.matchAll(/<script\s+src="(shared\/[^"]+)"><\/script>/g)].map((m) => m[1]),
        // `renderer/boot/` (before the first paint, top-level IIFEs) is NOT part of the bundle. In EXECUTION order: the classic scripts,
        // then the deferred ones and the module graphs.
        scripts: [...tags.filter((t) => !t.module && !t.defer).map((t) => t.src), ...late],
        // The ES modules among them (their `import` / `export` syntax is stripped for the one-scope bundle of renderer-smoke).
        modules: new Set(tags.filter((t) => t.module).flatMap((t) => moduleGraph(t.src, new Set()))),
        boots: [...markup.matchAll(/<script\s+src="(renderer\/boot\/[^"]+)"/g)].map((m) => m[1]),
        styles: [...markup.matchAll(/<link rel="stylesheet" href="(styles\/[^"]+)">/g)].map((m) => m[1]),
        ids: new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])),
    };
}

const ENTRY_PAGES = [readEntry(ENTRY_PAGE)];

module.exports = { root, ENTRY_PAGES };
