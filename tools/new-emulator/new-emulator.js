#!/usr/bin/env node
'use strict';

// Skeleton generator for a new, FULL (library-module) emulator integration (docs/dev/launchers/README.md).
// Creates the `lib/launchers/<id>-library.js` + `test/launchers/<id>-library.test.js` + `docs/dev/launchers/<id>.md` skeleton (ROM
// directory walk by extension, path-hash id, name from the file name — like the custom ROM-folder source) + its descriptor
// `lib/launchers/emulator-sources/<id>-source.js` (`platform`, `scan`, `launch` — the composer derives the loader, the ROM visibility
// check's arguments and the rest from the registry row), and inserts the rows: `launcher-registry.js` (registry row),
// `lib/scan/scan-sources.js` (worker scan), `lib/games/game-loaders.js` (`GAME_WARMUP_ORDER`), i18n (subhead + missing-path error, hu + en).
// The rest (catalog entry + icon, save locations, the real format logic) is printed — those cannot be filled in meaningfully by a
// machine. The new files' templates: ./emulator-templates.js.
//
//   npm run new-emulator -- <id> --name "<Name>" --flatpak <app.id> --ext .nsp,.xci [--dry-run]
//
// Insertion is bound to anchor texts: if an anchor is not found (the target file's structure changed),
// the generator writes NOTHING and reports which anchor is missing.

const fs = require('fs');
const path = require('path');
const { docTemplate, sourceTemplate, libraryTemplate, testTemplate } = require('./emulator-templates.js');

const ROOT = path.join(__dirname, '..', '..');
const ID_RE = /^[a-z][a-z0-9]{1,20}$/;
const FLATPAK_RE = /^[A-Za-z_][A-Za-z0-9_-]*(?:\.[A-Za-z_][A-Za-z0-9_-]*){2,}$/;
const EXT_RE = /^\.[a-z0-9]{1,10}$/;

/** @param {string[]} argv */
function parseArgs(argv) {
    const out = { id: '', name: '', flatpak: '', exts: /** @type {string[]} */ ([]), dryRun: false };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--name') out.name = argv[++i] || '';
        else if (a === '--flatpak') out.flatpak = argv[++i] || '';
        else if (a === '--ext') out.exts = String(argv[++i] || '').split(/[\s,]+/).filter(Boolean).map((e) => (e.startsWith('.') ? e : `.${e}`).toLowerCase());
        else if (a === '--dry-run') out.dryRun = true;
        else if (!a.startsWith('-') && !out.id) out.id = a;
    }
    return out;
}

/** @param {{ id: string, name: string, flatpak: string, exts: string[] }} o @returns {string[]} errors */
function validateArgs(o) {
    const errs = [];
    if (!ID_RE.test(o.id)) errs.push(`invalid id (lowercase + digits, 2-21 chars): ${o.id || '(empty)'}`);
    if (!o.name) errs.push('missing --name');
    if (!FLATPAK_RE.test(o.flatpak)) errs.push(`invalid --flatpak appid: ${o.flatpak || '(empty)'}`);
    if (!o.exts.length || !o.exts.every((e) => EXT_RE.test(e))) errs.push(`invalid --ext list: ${o.exts.join(',') || '(empty)'}`);
    return errs;
}

// The insertions: { file, anchor, text, where: 'before'|'after' } — the anchor is exact text.
/** @param {{ id: string, name: string, flatpak: string, exts: string[] }} o */
function plannedEdits(o) {
    const chip = o.name.toUpperCase().replace(/[^A-Z0-9 ]/g, '');
    return [
        {
            file: 'shared/launcher-registry.js',
            anchor: "];\n\n// The non-emulator (\"store\") sources",
            where: 'before',
            text: `    {
        id: '${o.id}', name: '${o.name}', chip: '${chip}', idField: 'id', subheadKey: 'games.${o.id}Subhead',
        launchParams: ['path'],
    },
`,
        },
        {
            file: 'lib/scan/scan-sources.js',
            anchor: '    romDirs: (id, ...args) =>',
            where: 'before',
            text: `    ${o.id}: (configRoot, extraDirs) => require('../launchers/${o.id}-library.js').findInstalledGames(configRoot, extraDirs),\n`,
        },
        {
            file: 'lib/games/game-loaders.js',
            anchor: "'custom', 'melonds',\n    ];",
            where: 'before',
            text: `'${o.id}', `,
        },
        {
            file: 'renderer/i18n/i18n-hu.js',
            anchor: "    'games.customSubhead':",
            where: 'before',
            text: `    'games.${o.id}Subhead': '${o.name}',\n`,
        },
        {
            file: 'renderer/i18n/i18n-en.js',
            anchor: "    'games.customSubhead':",
            where: 'before',
            text: `    'games.${o.id}Subhead': '${o.name}',\n`,
        },
        {
            file: 'renderer/i18n/i18n-hu.js',
            anchor: "    'err.customNoSource':",
            where: 'before',
            text: `    'err.${o.id}MissingPath': 'Hiányzó ${o.name} ROM-útvonal',\n`,
        },
        {
            file: 'renderer/i18n/i18n-en.js',
            anchor: "    'err.customNoSource':",
            where: 'before',
            text: `    'err.${o.id}MissingPath': 'Missing ${o.name} ROM path',\n`,
        },
    ];
}

// The full plan (new files + insertions) for a repo root — pure apart from reading files; on error
// `{ ok: false, errors }`, and nothing is written.
/** @param {{ id: string, name: string, flatpak: string, exts: string[] }} o @param {string} [root] */
function planNewEmulator(o, root = ROOT) {
    const errors = validateArgs(o);
    if (errors.length) return { ok: false, errors };
    const registry = fs.readFileSync(path.join(root, 'shared', 'launcher-registry.js'), 'utf8');
    if (registry.includes(`id: '${o.id}'`)) return { ok: false, errors: [`such an id already exists in the registry: ${o.id}`] };
    const creates = [
        { file: `lib/launchers/${o.id}-library.js`, content: libraryTemplate(o) },
        { file: `test/launchers/${o.id}-library.test.js`, content: testTemplate(o) },
        { file: `docs/dev/launchers/${o.id}.md`, content: docTemplate(o) },
        { file: `lib/launchers/emulator-sources/${o.id}-source.js`, content: sourceTemplate(o) },
    ];
    for (const c of creates) {
        if (fs.existsSync(path.join(root, c.file))) errors.push(`already exists: ${c.file}`);
    }
    /** @type {Map<string, string>} */
    const contents = new Map();
    for (const e of plannedEdits(o)) {
        const cur = contents.has(e.file) ? contents.get(e.file) : fs.readFileSync(path.join(root, e.file), 'utf8');
        const idx = cur.indexOf(e.anchor);
        if (idx < 0) {
            errors.push(`anchor not found (${e.file}): ${JSON.stringify(e.anchor.slice(0, 60))}`);
            continue;
        }
        const at = e.where === 'before' ? idx : idx + e.anchor.length;
        contents.set(e.file, cur.slice(0, at) + e.text + cur.slice(at));
    }
    if (errors.length) return { ok: false, errors };
    return { ok: true, creates, edits: [...contents.entries()].map(([file, content]) => ({ file, content })) };
}

/** @param {{ creates: Array<{file: string, content: string}>, edits: Array<{file: string, content: string}> }} plan @param {string} [root] */
function applyPlan(plan, root = ROOT) {
    for (const f of [...plan.creates, ...plan.edits]) fs.writeFileSync(path.join(root, f.file), f.content);
}

/** @param {{ id: string, name: string }} o */
function manualSteps(o) {
    return [
        `data/launcher-catalog.json — the catalog entry (\`${o.id}\`, \`"category": "emulator"\`, flatpak + \`nativeCmd\` OR \`flatpakOnly\`) + assets/icons/${o.id}.png`,
        `lib/launchers/${o.id}-library.js — the TODOs (ROM folders from the config, real id, cover, recent)`,
        `lib/emu-setup/emu-systems.js — EMU_SYSTEMS: '${o.id}' into the \`emulators\` of the system folder(s) it plays `
            + `(the game folder → \`rootDirs('${o.id}')\`), and renderer/settings/games/settings-emu-setup.js EMU_SETUP_LAUNCHER_IDS`,
        `lib/games/art-origin.js — CACHE_ORIGINS: one row if the library gets a cover cache folder (\`coverCacheDir('${o.id}')\`)`,
        `lib/saves/save-sources.js — SAVE_SOURCE_DEFS: the save locations of ${o.name} (verified on a machine)`,
        `lib/frame-gen/emulator-vulkan.js — VULKAN_TARGETS: '${o.id}' with its renderer key in its own config, or \`{ unsupported: true }\``,
        `lib/launchers/${o.id}-library.js — ${o.id}GameArgs: the launch CLI flags, verified live (the generated one is only \`flatpak run <id> <rom>\`)`,
        'test/ipc/launch-ipc.test.js — EMULATOR_CASES: one row for the new emulator',
        `lib/launchers/emulator-sources/${o.id}-source.js — its \`platform\`: a shared/facet-vocabulary.js id (the Games panel filter)`,
        `lib/launchers/emulator-sources/${o.id}-source.js — optional \`metadata\`: \`{ gametdb: { db, query, rowKey, rowTdbId, paramKey } }\` `
            + "(a GameTDB platform) or `{ nlib: … }` — the game details' description / genres / year",
        `lib/launchers/emulator-sources/${o.id}-source.js — the cover (\`ensureCovers\` + \`resolveCover\` with the registry's `
            + '`networkCover`), `nativePlay`, `recent` (with `derivedRecent` / `nativeRecent`) once the library has them',
        `lib/games/metadata/emulator-screenshots.js — if ${o.name} saves screenshots with the game in the folder / file name: `
            + `a \`${o.id}ShotDirs\` (from its source code) + \`screenshots(p, name)\` in ${o.id}-source.js`,
        `docs/dev/launchers/${o.id}.md — the format gotchas (the skeleton is generated) + a row in the page list of docs/dev/README.md`,
        'npm test (test/contracts/launcher-tables.test.js tells you if a table was left out)',
    ];
}

function main() {
    const o = parseArgs(process.argv.slice(2));
    const plan = planNewEmulator(o);
    if (!plan.ok) {
        process.stderr.write(`new-emulator: ${plan.errors.join('\n  ')}\n\nUsage: npm run new-emulator -- <id> --name "<Name>" --flatpak <app.id> --ext .a,.b [--dry-run]\n`);
        process.exit(1);
    }
    const files = [...plan.creates.map((c) => `+ ${c.file}`), ...plan.edits.map((e) => `~ ${e.file}`)];
    if (o.dryRun) {
        process.stdout.write(`(dry-run) would write:\n  ${files.join('\n  ')}\n`);
        return;
    }
    applyPlan(plan);
    process.stdout.write(`Done:\n  ${files.join('\n  ')}\n\nStill to do by hand:\n  - ${manualSteps(o).join('\n  - ')}\n`);
}

if (require.main === module) main();

module.exports = { parseArgs, validateArgs, planNewEmulator, applyPlan, manualSteps };
