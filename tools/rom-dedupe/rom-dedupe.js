#!/usr/bin/env node
'use strict';

// The duplicate-ROM tool's command line: finds the surplus copies of the same ROM in RetroArch's playlists and reports them; with `--move`
// it moves them into a quarantine folder (never deletes) and takes their playlist entries out, `--restore` undoes a run.
//
//   npm run rom-dedupe -- [--list] [--system <text>] [--only <dir>] [--prefer <dir>] [--move <dir> [--yes]]
//   npm run rom-dedupe -- --restore <run folder>
//
// Background: docs/dev/launchers/retroarch.md#removing-duplicate-files

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { retroarchConfigRoot } = require('../../lib/launchers/retroarch-library.js');
const { splitArchivePath } = require('../../lib/launchers/shared/libretro-archive-path.js');
const { runningProcessNames } = require('../../lib/launch/running.js');
const { CONFIG_FILE } = require('../../lib/config/config.js');
const { collectRomFiles, planDedupe } = require('./dedupe-plan.js');
const {
    loadPlaylists, historyFiles, retroarchFolders, filesWithSaves, launcherChoices, sheetDirsOf, m3uListedFiles, readIdentities,
} = require('./dedupe-inputs.js');
const { formatReport, formatBytes, sumBytes } = require('./dedupe-report.js');
const { startRun, appendLine, quarantineFile, readManifest, restoreRun } = require('./quarantine-move.js');
const { removeEntries, restoreEntries, editPlaylists } = require('./playlist-edit.js');

const USAGE = `Finds the copies of the same ROM in RetroArch's playlists (same content, checked on disk) and moves the surplus ones
into a quarantine folder — nothing is deleted. Without --move it only reports.

  npm run rom-dedupe -- [options]

  --list              list every group: the copy that stays (and why) and the copies that go
  --system <text>     only the playlists whose name contains <text> (repeatable)
  --only <dir>        move only the copies under <dir> (repeatable) — e.g. to empty one redundant folder
  --prefer <dir>      keep the copies under <dir> first (repeatable, the first one wins)
  --move <dir>        move the surplus copies to <dir>/run-<date>/ (the original path mirrored below it) and take
                      their entries out of the playlists; asks first. Pick a folder outside your ROM folders.
  --yes               do not ask before moving
  --restore <run>     move a run's files back and put their playlist entries back
  --retroarch <dir>   RetroArch's config folder (default: the flatpak's, else ~/.config/retroarch)
  --help

Close RetroArch before --move / --restore: it rewrites its playlists when it quits.`;

const VALUE_FLAGS = { '--move': 'move', '--restore': 'restore', '--retroarch': 'retroarch' };
const LIST_FLAGS = { '--system': 'systems', '--only': 'only', '--prefer': 'prefer' };
const BOOL_FLAGS = { '--list': 'list', '--yes': 'yes', '--help': 'help', '-h': 'help' };

/** @param {string[]} argv */
function parseArgs(argv) {
    const opts = { move: '', restore: '', retroarch: '', systems: [], only: [], prefer: [], list: false, yes: false, help: false };
    for (let i = 0; i < argv.length; i++) {
        const [flag, inline] = argv[i].startsWith('--') && argv[i].includes('=') ? argv[i].split(/=(.*)/s) : [argv[i], undefined];
        if (BOOL_FLAGS[flag]) { opts[BOOL_FLAGS[flag]] = true; continue; }
        const key = VALUE_FLAGS[flag] || LIST_FLAGS[flag];
        if (!key) throw new Error(`Unknown option: ${argv[i]}`);
        const value = inline !== undefined ? inline : argv[++i];
        if (!value) throw new Error(`${flag} needs a value`);
        if (LIST_FLAGS[flag]) opts[key].push(value);
        else opts[key] = value;
    }
    if (opts.move && opts.restore) throw new Error('--move and --restore do not go together');
    opts.systems = opts.systems.map((s) => s.toLowerCase());
    opts.only = opts.only.map((d) => path.resolve(d));
    opts.prefer = opts.prefer.map((d) => path.resolve(d));
    return opts;
}

const isInside = (p, dir) => p === dir || p.startsWith(dir.endsWith('/') ? dir : `${dir}/`);

/**
 * Why the quarantine folder is a bad place (null: fine): inside a ROM folder or the launcher's game folder RetroArch's / the launcher's
 * scan would pick the copies up again. @param {string} dir resolved @param {Iterable<string>} romDirs @param {string} romRoot
 */
function quarantineProblem(dir, romDirs, romRoot) {
    if (romRoot && isInside(dir, romRoot)) return `${dir} is inside the launcher's game folder (${romRoot})`;
    for (const d of romDirs) if (isInside(dir, d)) return `${dir} is inside a ROM folder of the playlists (${d})`;
    return null;
}

function progress(label) {
    if (!process.stderr.isTTY) return () => {};
    return (done, total) => {
        process.stderr.write(`\r${label} ${done.toLocaleString('en-US')} / ${total.toLocaleString('en-US')}`);
        if (done === total) process.stderr.write('\n');
    };
}

async function confirm(question) {
    if (!process.stdin.isTTY) return false;
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = await new Promise((resolve) => rl.question(question, resolve));
    rl.close();
    return /^y(es)?$/i.test(String(answer).trim());
}

const RETROARCH_RUNNING = 'RetroArch is running — close it first (it rewrites its playlists when it quits).';

async function retroarchRunning() {
    return (await runningProcessNames(['retroarch'])).length > 0;
}

async function dedupe(opts, retroarchDir, deps) {
    const playlistsDir = path.join(retroarchDir, 'playlists');
    const { playlists, broken } = loadPlaylists(playlistsDir);
    for (const f of broken) console.error(`Skipped (not valid JSON): ${f}`);
    if (!playlists.length) { console.error(`No RetroArch playlists in ${playlistsDir} (--retroarch <dir> to point elsewhere)`); return 1; }

    const { saveDirs, systemDir } = retroarchFolders(retroarchDir);
    const { files, candidates, skipped } = collectRomFiles(playlists, {
        sheetDirs: sheetDirsOf(playlists), m3uFiles: m3uListedFiles(playlists), firmwareDirs: [systemDir],
    });
    for (const d of [...opts.only, ...opts.prefer]) {
        if (![...files.keys()].some((f) => isInside(f, d))) console.error(`Note: no ROM of the playlists is under ${d}`);
    }
    const identities = await readIdentities(candidates, files, progress('Checking files on disk…'));
    const { settingFiles, romRoot } = launcherChoices(CONFIG_FILE);
    const saveFiles = filesWithSaves(candidates, files, saveDirs);
    const plan = planDedupe({ files, identities, saveFiles, settingFiles, historyFiles: historyFiles(retroarchDir), ...opts });
    for (const f of plan.folders) {
        if (!f.all) continue;
        try { f.others = fs.readdirSync(f.dir).filter((n) => !files.has(path.join(f.dir, n))).length; } catch (err) { f.others = 0; }
    }
    const info = {
        playlistsDir, playlistCount: playlists.length, entryCount: playlists.reduce((s, p) => s + p.items.length, 0),
        checked: candidates.length, skipped, list: opts.list,
    };
    console.log(formatReport(plan, info));
    if (!opts.move) {
        const hint = opts.list ? '' : '   (--list shows every file)';
        if (plan.moves.length) console.log(`Nothing was moved. To move them: npm run rom-dedupe -- --move <folder>${hint}`);
        return 0;
    }
    if (!plan.moves.length) return 0;

    const quarantineDir = path.resolve(opts.move);
    const problem = quarantineProblem(quarantineDir, new Set([...files.values()].map((r) => r.dir)), romRoot);
    if (problem) { console.error(`Pick another --move folder: ${problem} — a rescan would add the copies again.`); return 1; }
    if (await deps.retroarchRunning()) { console.error(RETROARCH_RUNNING); return 1; }
    const total = `${plan.moves.length.toLocaleString('en-US')} files (${formatBytes(sumBytes(plan.moves))})`;
    if (!opts.yes && !(await confirm(`Move ${total} to ${quarantineDir}? [y/N] `))) {
        console.log(process.stdin.isTTY ? 'Nothing was moved.' : 'Nothing was moved (no terminal to ask — add --yes).');
        return 0;
    }
    return moveSurplus(plan, { quarantineDir, playlistsDir, playlists, reportText: formatReport(plan, { ...info, list: true }) });
}

async function moveSurplus(plan, { quarantineDir, playlistsDir, playlists, reportText }) {
    const runDir = startRun(quarantineDir, { playlistsDir });
    fs.writeFileSync(path.join(runDir, 'report.txt'), `${reportText}\n`);
    let stopping = false;
    const onSigint = () => { stopping = true; console.error('\nStopping after this file…'); };
    process.on('SIGINT', onSigint);
    const moved = new Set();
    const failed = [];
    let warnedCopy = false;
    const tick = progress('Moving…');
    try {
        for (const mv of plan.moves) {
            // The moves are synchronous: without a turn of the event loop per file the SIGINT listener never runs (Ctrl+C was ignored).
            await new Promise((resolve) => { setImmediate(resolve); });
            if (stopping) break;
            try {
                const { copied } = quarantineFile(runDir, mv);
                moved.add(mv.file);
                if (copied && !warnedCopy) {
                    warnedCopy = true;
                    console.error('\nThe quarantine folder is on another file system: every file is copied, then deleted (slower).');
                }
            } catch (err) {
                failed.push(`${mv.file}: ${err.message}`);
            }
            tick(moved.size + failed.length, plan.moves.length);
        }
    } finally {
        process.off('SIGINT', onSigint);
    }
    const edits = editPlaylists(playlists.map((p) => p.file), path.join(runDir, 'playlists-before'),
        (text) => removeEntries(text, (entryPath) => moved.has(splitArchivePath(entryPath).file)));
    let removedEntries = 0;
    for (const [file, res] of edits) {
        if (!res.removed.length) continue;
        removedEntries += res.removed.length;
        appendLine(runDir, { type: 'playlist', file, removed: res.removed });
    }
    const bytes = sumBytes(plan.moves.filter((m) => moved.has(m.file)));
    console.log(`\nMoved ${moved.size.toLocaleString('en-US')} files (${formatBytes(bytes)}) to ${runDir}`);
    const originals = path.join(runDir, 'playlists-before');
    console.log(`Took ${removedEntries.toLocaleString('en-US')} entries out of the playlists (the originals: ${originals}).`);
    if (failed.length) console.error(`Not moved (${failed.length}):\n${failed.map((f) => `  ${f}`).join('\n')}`);
    console.log(`Undo: npm run rom-dedupe -- --restore "${runDir}"`);
    return failed.length || stopping ? 1 : 0;
}

async function restore(opts, deps) {
    const runDir = path.resolve(opts.restore);
    let records;
    try {
        records = readManifest(runDir);
    } catch (err) {
        console.error(err.code === 'ENOENT' ? `No manifest in ${runDir}` : err.message);
        return 1;
    }
    if (await deps.retroarchRunning()) { console.error(RETROARCH_RUNNING); return 1; }
    const res = restoreRun(runDir, { onFile: progress('Moving back…') });
    /** @type {Map<string, Array<{ index: number, item: any }>>} */
    const byPlaylist = new Map();
    for (const r of records.filter((x) => x.type === 'playlist')) {
        const back = (r.removed || []).filter((e) => e.item && fs.existsSync(splitArchivePath(e.item.path).file));
        byPlaylist.set(r.file, [...(byPlaylist.get(r.file) || []), ...back]);
    }
    const present = [...byPlaylist.keys()].filter((f) => fs.existsSync(f));
    for (const f of byPlaylist.keys()) if (!present.includes(f)) console.error(`Playlist gone, its entries not restored: ${f}`);
    const edits = editPlaylists(present, path.join(runDir, 'playlists-before-restore'),
        (text, file) => restoreEntries(text, byPlaylist.get(file)));
    const added = [...edits.values()].reduce((s, r) => s + r.added, 0);
    console.log(`Moved back ${res.restored.length.toLocaleString('en-US')} files (${res.alreadyBack.length} were already back); `
        + `put back ${added.toLocaleString('en-US')} playlist entries.`);
    for (const f of res.missing) console.error(`Missing from both places: ${f}`);
    for (const f of res.failed) console.error(`Not moved back: ${f.file}: ${f.error}`);
    const clean = !res.missing.length && !res.failed.length;
    if (clean) console.log(`The run folder can be deleted now: ${runDir}`);
    return clean ? 0 : 1;
}

/** @param {string[]} argv @param {{ retroarchRunning?: () => Promise<boolean> }} [deps] (tests) */
async function main(argv, deps = {}) {
    const d = { retroarchRunning, ...deps };
    let opts;
    try {
        opts = parseArgs(argv);
    } catch (err) {
        console.error(`${err.message}\n\n${USAGE}`);
        return 2;
    }
    if (opts.help) { console.log(USAGE); return 0; }
    if (opts.restore) return restore(opts, d);
    return dedupe(opts, opts.retroarch ? path.resolve(opts.retroarch) : retroarchConfigRoot(), d);
}

if (require.main === module) {
    main(process.argv.slice(2)).then(
        (code) => { process.exitCode = code; },
        (err) => { console.error(err && err.stack ? err.stack : err); process.exitCode = 1; },
    );
}

module.exports = { parseArgs, quarantineProblem, main, USAGE };
