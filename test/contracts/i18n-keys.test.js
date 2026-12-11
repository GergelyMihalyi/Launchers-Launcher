'use strict';

// The i18n keys of the code and of the `renderer/i18n/i18n-hu.js` (`I18N.hu`) table match, in both directions:
//   - every key the code references exists — on a missing key `tr()` silently prints the key itself on the UI ("toast.fooo"),
//     this test catches it at source level, like dom-ids.test.js catches typo'd DOM ids;
//   - every key of the table is referenced — a key nothing uses is dead text in both tables (the en table has the same key set,
//     test/i18n/i18n.test.js).
//
// What counts as a reference:
//   1. Every `'<prefix>.<name>'` string literal in the renderer/** + lib/** + shared/** files, where `<prefix>` is a known i18n key
//      prefix (`toast`, `sv`, `err`, …) — so keys not written directly into `tr()` are covered too (`labelKey: 'sv.x'`, the errorKey
//      of the main-side `rejectLaunch(..., 'err.x')`, etc.).
//   2. The dynamically built `tr('group.' + id)` / `tr('menu.' + id)` — for every id of `SETTINGS_GROUPS` / `SETTINGS_MENU`.
//   3. (for the unused direction) A template or concatenation with a key-like head builds the key at runtime (`proton.sw.${id}`,
//      `'err.' + code`). A head that is only the namespace (`sidebar.${viewId}`) would cover every key of it, so it is allowed only
//      for the namespaces of OPEN_NAMESPACES — their unused keys are not caught here.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { listFiles, readRepoFile } = require('../helpers/source-tree.js');
const { I18N } = require('../../renderer/i18n/i18n.js');

const root = path.join(__dirname, '..', '..');

// Comment-free source; a `:` before `//` excludes URLs (`https://…`).
function stripComments(src) {
    return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function sources(dir) {
    return listFiles(dir, '.js')
        .filter((file) => !/(^|\/)i18n(-hu|-en)?\.js$/.test(file)) // the tables + tr() itself
        .map((file) => ({ file, src: stripComments(readRepoFile(file)) }));
}

// shared/ = the main + renderer modules (e.g. the `subheadKey`s of launcher-registry.js).
const files = [...sources('renderer'), ...sources('lib'), ...sources('shared')];
const keys = new Set(Object.keys(I18N.hu));
// Only "word"-like prefixes (e.g. `toast`, `sv`) — file-extension-like literals
// (`'settings.xml'`, `'games.yml'`) are dropped by the `FILE_EXT` filter.
const prefixes = [...new Set([...keys].map((k) => k.split('.')[0]))];
const FILE_EXT = /^(xml|ini|ya?ml|json|svg|png|jpe?g|webp|md|js|css|txt|dat|lpl|sh|desktop)$/i;
const keyLiteral = new RegExp(`['\`](${prefixes.join('|')})\\.([A-Za-z][A-Za-z0-9_]*)['\`]`, 'g');

// The namespaces a template builds from the bare namespace → where and why. Their keys cannot be checked for use here.
const OPEN_NAMESPACES = {
    sidebar: 'renderer/sidebar/sidebar-launcher-grid.js — the title of a built-in sidebar view (`sidebar.${viewId}`)',
    download: 'renderer/home/download-status.js — the download chip label of a job kind (`download.${item.kind}`)',
    category: 'the launcher category labels (`category.${id}` over LAUNCHER_CATEGORIES)',
};
// Resolved exactly from the Settings menu ids (settingsMenuKeys), not from their `'menu.' + id` concatenation.
const EXACT_NAMESPACES = new Set(['group', 'menu']);

/** The `group.*` / `menu.*` / `menu.*.desc` keys of the SETTINGS_GROUPS / SETTINGS_MENU ids. */
function settingsMenuKeys() {
    const src = stripComments(fs.readFileSync(path.join(root, 'renderer', 'settings', 'settings-menu.js'), 'utf8'));
    const block = (name) => {
        const m = src.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`));
        assert.ok(m, `${name} not found`);
        return [...m[1].matchAll(/\{\s*id:\s*'([^']+)'/g)].map((x) => x[1]);
    };
    return [
        ...block('SETTINGS_GROUPS').map((id) => `group.${id}`),
        ...block('SETTINGS_MENU').flatMap((id) => [`menu.${id}`, `menu.${id}.desc`]),
    ];
}

/**
 * The keys a source builds at runtime: a template of key characters and `${…}` (`proton.sw.${id}`, nested in an outer template too)
 * or a `'<head>' +` concatenation, whose head is key-like (`ns.` at least). `wide`: the head is the bare namespace, nothing else static.
 * @param {string} src @returns {{ ns: string, wide: boolean, re: RegExp }[]}
 */
function dynamicKeyPatterns(src) {
    const forms = [...src.matchAll(/`((?:[\w.-]|\$\{[^`{}]*\})+)`/g)].map((m) => m[1].split(/\$\{[^`{}]*\}/)).filter((parts) => parts.length > 1);
    for (const m of src.matchAll(/'([A-Za-z][\w-]*\.[\w.-]*)'\s*\+/g)) forms.push([m[1], '']);
    return forms.filter((parts) => /^[A-Za-z][\w-]*\./.test(parts[0])).map((parts) => ({
        ns: parts[0].split('.')[0],
        wide: /^[A-Za-z][\w-]*\.$/.test(parts[0]) && parts.slice(1).every((p) => p === ''),
        re: new RegExp(`^${parts.map((p) => p.replace(/\./g, '\\.')).join('[\\w.-]+')}$`),
    }));
}

test('I18N — there are at least a few prefixes and keys (the regex is not empty)', () => {
    assert.ok(prefixes.length >= 5);
    assert.ok(keys.size >= 100);
});

test('every i18n key literal exists in the hu table', () => {
    const missing = [];
    for (const { file, src } of files) {
        for (const m of src.matchAll(keyLiteral)) {
            if (FILE_EXT.test(m[2])) continue;
            const k = `${m[1]}.${m[2]}`;
            if (!keys.has(k)) missing.push(`${file}: ${k}`);
        }
    }
    assert.deepEqual(missing, [], `unknown i18n key(s): ${missing.join(', ')}`);
});

test('the key of every tr(\'…\') call exists (regardless of the prefix)', () => {
    const missing = [];
    for (const { file, src } of files) {
        for (const m of src.matchAll(/\btr\(\s*'([^'\\]+)'\s*[,)]/g)) {
            if (!keys.has(m[1])) missing.push(`${file}: ${m[1]}`);
        }
    }
    assert.deepEqual(missing, [], `unknown tr() key(s): ${missing.join(', ')}`);
});

test('the Settings categories and menu items have a group.* / menu.* key', () => {
    const missing = settingsMenuKeys().filter((k) => !keys.has(k));
    assert.deepEqual(missing, [], `missing key(s): ${missing.join(', ')}`);
});

test('every key of the hu table is referenced in code (no dead UI string)', () => {
    const src = files.map((f) => f.src).join('\n');
    const literals = new Set([...src.matchAll(/['"`]([A-Za-z][\w.-]*)['"`]/g)].map((m) => m[1]));
    const patterns = dynamicKeyPatterns(src).filter((p) => !EXACT_NAMESPACES.has(p.ns));
    const wideNs = new Set(patterns.filter((p) => p.wide).map((p) => p.ns));
    const unlisted = [...wideNs].filter((ns) => !OPEN_NAMESPACES[ns]);
    assert.deepEqual(unlisted, [], 'a template builds a key from the bare namespace, which hides every dead key of it — give it a narrower '
        + `head (\`ns.kind.\${id}\`), or list the namespace in OPEN_NAMESPACES with the reason: ${unlisted.join(', ')}`);
    const stale = Object.keys(OPEN_NAMESPACES).filter((ns) => !wideNs.has(ns));
    assert.deepEqual(stale, [], `OPEN_NAMESPACES entry with no namespace-wide template left — remove it: ${stale.join(', ')}`);
    const menuKeys = new Set(settingsMenuKeys());
    const unused = [...keys].filter((k) => !literals.has(k) && !menuKeys.has(k) && !patterns.some((p) => p.re.test(k)));
    assert.deepEqual(unused, [], `key(s) no code references — delete them from both tables (i18n-hu.js + i18n-en.js): ${unused.join(', ')}`);
});
