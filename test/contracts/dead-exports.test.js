'use strict';

// No dead code behind an export: every name a `lib/**` / `shared/**` module or a `renderer/**` ES module exports is either used by the
// app's own code outside the module (lib, shared, renderer, the entry points, tools, bin — NOT the tests) or used inside the module itself
// (a pure helper exported so its unit test can reach it — the project's normal pattern; NOT for a name the module itself imports: a
// re-export of an imported binding is not kept alive by the module's own calls). An export used by neither is code that only its
// test keeps alive: delete it (and point the test at what the app really calls). A deliberate test seam / contract mirror goes into
// `ALLOWED` with the reason. Comments do not count as a use.
//
// "Used outside" follows the imports: a file counts only if it requires / imports THIS module and names the export, or reaches it as a
// property (`launchersLib.readCustomSections()` — a module object handed over as a dependency). A same-named function of another
// module, or a re-export, does not keep an export alive (nor a property access of a name that is also a built-in method — BUILTIN_PROPS)
// — except a spread barrel (`module.exports = { ...require('./x.js') }`, lib/timings.js): a file that requires the barrel and names the
// export uses it. `shared/*.js` are ES modules: the renderer imports them, main require()s them.
// A renderer `setX` of a module with top-level `let` state is the documented state seam (tests and the e2e harness write through it).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { listFiles, sourceFiles, readRepoFile } = require('../helpers/source-tree.js');

/** @type {Record<string, string>} `<file>:<export>` → why it stays */
const ALLOWED = {
    'lib/bluetooth/bt-trigger-parse.js:parseConnectEvent':
        'the tested mirror of the bash `case` in bin/launchers-launcher-bt-trigger.sh (the script itself cannot be unit-tested)',
    'lib/host-deps/format-drift.js:resetFormatDrift': 'test seam: the module-level alert state between tests',
    'lib/apps/app-icons.js:clearIconIndexCache': 'test seam: the module-level icon index cache between tests',
};

// Conservative: whole-line block comments (JSDoc) and `//` comments that follow whitespace — a `/*` or `//` inside a string, a glob or a
// regex literal (`'**/*.iso'`, `https://`) must not swallow code.
const stripComments = (text) => text.replace(/^[ \t]*\/\*[\s\S]*?\*\//gm, '').replace(/(^|\s)\/\/(?:\s.*)?$/gm, '$1');

const escapeName = (name) => name.replace(/\$/g, '\\$');
/** A bare use of `name`: not a property (`x.name`), but a spread (`...name`) is one. @param {string} name */
const bareRe = (name) => new RegExp(`(?:(?<![\\w$.])|(?<=\\.\\.\\.))${escapeName(name)}(?![\\w$])`, 'g');
/** A property access (`x.name`, `x['name']`). @param {string} name */
const propRe = (name) => new RegExp(`(?<!\\.\\.)\\.${escapeName(name)}(?![\\w$])|\\[['"]${escapeName(name)}['"]\\]`);
/** @param {string} text @param {string} name */
const bareCount = (text, name) => (text.match(bareRe(name)) || []).length;

/**
 * The entries of the `module.exports = { … };` object literal: `{ name, local }` (`local` = the identifier the value refers to, `null`
 * for an expression such as `pref.get`). Nested brackets are skipped so an inline value cannot split an entry.
 * @param {string} text comment-stripped source
 */
function exportEntries(text) {
    const start = text.search(/module\.exports\s*=\s*\{/);
    if (start < 0) return null;
    const open = text.indexOf('{', start);
    let depth = 0;
    let current = '';
    const parts = [];
    for (let i = open + 1; i < text.length; i++) {
        const c = text[i];
        if (c === '{' || c === '(' || c === '[') depth++;
        if (c === '}' || c === ')' || c === ']') {
            if (depth === 0) { parts.push(current); break; }
            depth--;
        }
        if (c === ',' && depth === 0) { parts.push(current); current = ''; continue; }
        current += c;
    }
    return {
        start,
        entries: parts.map((p) => p.trim()).filter((p) => p && !p.startsWith('...')).map((p) => {
            const m = p.match(/^([A-Za-z_$][\w$]*)\s*(?::\s*([\s\S]+))?$/);
            if (!m) return null;
            const value = m[2] ? m[2].trim() : m[1];
            return { name: m[1], local: /^[A-Za-z_$][\w$]*$/.test(value) ? value : null };
        }).filter(Boolean),
    };
}

/** The `export function|const|let|class <name>` declarations of an ES module (renderer/, shared/). @param {string} text */
const esmExports = (text) => [...text.matchAll(/^export (?:async )?(?:function\*? |const |let |class )([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);

const exporting = listFiles('lib', '.js');
const rendererModules = listFiles('renderer', '.js').filter((f) => !f.startsWith('renderer/boot/') && !/\/i18n-[a-z]+\.js$/.test(f));
const esModules = [...rendererModules, ...listFiles('shared', '.js')];
const appCode = sourceFiles('js');
const sources = new Map(appCode.map((f) => [f, stripComments(readRepoFile(f))]));

/** The repo-relative modules a file requires / imports (relative specifiers only). @param {string} file */
function importsOf(file) {
    const out = new Set();
    for (const m of sources.get(file).matchAll(/(?:require\(\s*|\bfrom\s+|\bimport\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) {
        let p = path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1]));
        if (!p.endsWith('.js')) p += '.js';
        out.add(p);
    }
    return out;
}
const imports = new Map(appCode.map((f) => [f, importsOf(f)]));

/** The identifiers a file binds a whole module to (`const x = require('./m.js')`, `import * as x from`). @param {string} file */
function moduleBindingsOf(file) {
    /** @type {Map<string, Set<string>>} module → binding names */
    const out = new Map();
    const re = /(?:(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\(\s*|import\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s+)['"](\.{1,2}\/[^'"]+)['"]/g;
    for (const m of sources.get(file).matchAll(re)) {
        let p = path.posix.normalize(path.posix.join(path.posix.dirname(file), m[3]));
        if (!p.endsWith('.js')) p += '.js';
        out.set(p, new Set([...(out.get(p) || []), m[1] || m[2]]));
    }
    return out;
}
const moduleBindings = new Map(appCode.map((f) => [f, moduleBindingsOf(f)]));

/** module → the barrels that spread it into their own `module.exports` (`...require('./x.js')`) */
const spreadBy = new Map();
for (const f of exporting) {
    for (const m of sources.get(f).matchAll(/\.\.\.require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) {
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1]));
        spreadBy.set(target, [...(spreadBy.get(target) || []), f]);
    }
}

// Names that are also built-in methods / statics (`stat.isDirectory()`, `list.filter()`, `path.join()` …): a property access of one says
// nothing about THIS export, so for them only a bare use in an importing file or `<the module's binding>.name` counts (an injected module
// object is not followed then).
const BUILTIN_PROPS = new Set([
    String.prototype, Array.prototype, Map.prototype, Set.prototype, Promise.prototype, Object.prototype, Date.prototype, RegExp.prototype,
    Function.prototype, Number.prototype, Buffer.prototype, fs.Stats.prototype, fs.Dirent.prototype, require('node:events').prototype,
    Object, Array, JSON, Math, Number, Promise, path, fs, fs.promises,
].flatMap((o) => Object.getOwnPropertyNames(o)));

/** @param {string} file @param {string} name */
function usedOutside(file, name) {
    const builtin = BUILTIN_PROPS.has(name);
    const direct = appCode.some((g) => {
        if (g === file) return false;
        const text = sources.get(g);
        const importsIt = imports.get(g).has(file);
        if (!builtin && propRe(name).test(text)) return true;
        if (builtin && [...(moduleBindings.get(g).get(file) || [])].some((b) => new RegExp(`\\b${escapeName(b)}\\.${escapeName(name)}\\b`).test(text))) {
            return true;
        }
        return importsIt && bareCount(text, name) > 0;
    });
    return direct || (spreadBy.get(file) || []).some((barrel) => usedOutside(barrel, name));
}

/** The module binds `local` from a require (`const { a, b: local } = require(…)`) — then exporting it is a re-export. @param {string} own @param {string} local */
const importedLocal = (own, local) => new RegExp(`(?:const|let|var)\\s*\\{[^}]*(?<![\\w$])${escapeName(local)}(?![\\w$:])[^}]*\\}\\s*=\\s*require\\(`).test(own);

function findDeadExports() {
    const dead = [];
    for (const file of exporting) {
        const text = sources.get(file);
        const parsed = exportEntries(text);
        if (!parsed) continue;
        const own = text.slice(0, parsed.start); // what the module itself uses — WITHOUT its export block
        for (const { name, local } of parsed.entries) {
            if (usedOutside(file, name)) continue;
            // its definition is one occurrence — any further one is a use inside the module
            if (!(local !== null && !importedLocal(own, local) && bareCount(own, local) > 1)) dead.push(`${file}:${name}`);
        }
    }
    for (const file of esModules) {
        const text = sources.get(file);
        const hasState = /^(?:export )?let /m.test(text);
        for (const name of esmExports(text)) {
            const seam = hasState && /^set[A-Z]/.test(name); // a state setter: another module, a test or the e2e harness writes through it
            if (seam || usedOutside(file, name) || bareCount(text, name) > 1) continue;
            dead.push(`${file}:${name}`);
        }
    }
    return dead;
}

const dead = findDeadExports();

test('no export is kept alive only by its test (delete it, or allow-list a deliberate seam with the reason)', () => {
    const unexpected = dead.filter((d) => !(d in ALLOWED));
    assert.deepEqual(unexpected, [], `dead export(s) — used by neither the app nor the module itself:\n${unexpected.join('\n')}`);
});

test('every allow-listed seam still exists and is still unused by the app (a stale entry goes)', () => {
    const stale = Object.keys(ALLOWED).filter((k) => !dead.includes(k));
    assert.deepEqual(stale, [], `remove from ALLOWED: ${stale.join(', ')}`);
});

test('the export parsers see the modules (otherwise the checks above are empty)', () => {
    const withExports = exporting.filter((f) => exportEntries(sources.get(f)));
    assert.ok(withExports.length > 200, `only ${withExports.length} modules with a module.exports object`);
    const esm = rendererModules.filter((f) => esmExports(sources.get(f)).length);
    assert.ok(esm.length > 100, `only ${esm.length} renderer modules with an export`);
});

test('the import graph is followed (a require / import resolves to a module the check knows)', () => {
    assert.ok(imports.get('main.js').has('lib/prefs.js'));
    assert.ok(imports.get('renderer/main.js').size > 5);
});

test('renderer/globals.d.ts declares no page global (the shared/ modules are imported; only window.launcher comes from outside)', () => {
    const decl = readRepoFile('renderer/globals.d.ts');
    assert.deepEqual([...decl.matchAll(/^declare (?:var|let|const|function) ([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]), []);
});
