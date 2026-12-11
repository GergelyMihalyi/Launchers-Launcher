'use strict';

// Moves files into a quarantine run folder and back for tools/rom-dedupe: a file goes to `<run>/<its absolute path>` (never overwriting),
// every finished move is one line of the run's `manifest.jsonl` at once (an interrupted run can still be restored), and `restoreRun` moves
// the run's files back where they came from. Across file systems a move is copy + size check + delete.

const fs = require('fs');
const path = require('path');

const MANIFEST = 'manifest.jsonl';
const MANIFEST_VERSION = 1;

const pad = (n) => String(n).padStart(2, '0');

/** `run-2026-12-06_143012` (local time). @param {Date} d */
function runDirName(d) {
    const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    return `run-${day}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/** @param {string} runDir @param {string} file absolute */
const quarantinePath = (runDir, file) => path.join(runDir, path.resolve(file));

/**
 * Moves one file; the destination must not exist. → `{ copied }` (true: it crossed file systems).
 * @param {string} from @param {string} to
 */
function moveFile(from, to) {
    if (fs.existsSync(to)) throw new Error(`already exists: ${to}`);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    try {
        fs.renameSync(from, to);
        return { copied: false };
    } catch (err) {
        if (!err || err.code !== 'EXDEV') throw err;
    }
    fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
    if (fs.statSync(to).size !== fs.statSync(from).size) {
        fs.rmSync(to, { force: true });
        throw new Error(`copy size differs: ${to}`);
    }
    try {
        fs.unlinkSync(from);
    } catch (err) {
        fs.rmSync(to, { force: true }); // a read-only ROM share: the copy would stay in the run folder, untracked
        throw err;
    }
    return { copied: true };
}

/**
 * A new run folder with its manifest header.
 * @param {string} quarantineDir @param {{ playlistsDir: string, now?: Date }} info
 */
function startRun(quarantineDir, { playlistsDir, now = new Date() }) {
    let runDir = path.join(path.resolve(quarantineDir), runDirName(now));
    for (let i = 2; fs.existsSync(runDir); i++) runDir = path.join(path.resolve(quarantineDir), `${runDirName(now)}-${i}`);
    fs.mkdirSync(runDir, { recursive: true });
    appendLine(runDir, { type: 'run', version: MANIFEST_VERSION, createdAt: now.toISOString(), playlistsDir });
    return runDir;
}

function appendLine(runDir, obj) {
    fs.appendFileSync(path.join(runDir, MANIFEST), `${JSON.stringify(obj)}\n`);
}

/**
 * Moves one surplus copy into the run and records it. The copy that stays must still be there — before AND after the move (a path
 * of the same file the plan did not catch would take it along: the move is undone then).
 * @param {string} runDir
 * @param {{ file: string, keeper: string, refs: Array<{ playlist: string, path: string }> }} move
 */
function quarantineFile(runDir, move) {
    if (!fs.existsSync(move.keeper)) throw new Error(`the copy that stays is gone: ${move.keeper}`);
    const to = quarantinePath(runDir, move.file);
    const { copied } = moveFile(move.file, to);
    if (!fs.existsSync(move.keeper)) {
        moveFile(to, move.file);
        throw new Error(`the copy that stays went with the move (the same file by another path?): ${move.keeper}`);
    }
    const refs = move.refs.map((r) => ({ playlist: r.playlist, path: r.path }));
    appendLine(runDir, { type: 'move', from: move.file, to, keeper: move.keeper, refs });
    return { to, copied };
}

/**
 * The run's records (`run` header, `move`s, `playlist` edits, `restored` marks) in order; unparsable lines are skipped.
 * @param {string} runDir
 */
function readManifest(runDir) {
    const text = fs.readFileSync(path.join(runDir, MANIFEST), 'utf8');
    const out = [];
    for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        try { out.push(JSON.parse(line)); } catch (err) { /* a line cut by a crash */ }
    }
    if (!out.length || out[0].type !== 'run') throw new Error(`not a rom-dedupe run folder: ${runDir}`);
    return out;
}

/**
 * Moves every file of the run back (last first). A file already back is skipped; one missing on both sides is reported.
 * @param {string} runDir
 * @param {{ onFile?: (done: number, total: number) => void }} [opts]
 */
function restoreRun(runDir, { onFile } = {}) {
    const moves = readManifest(runDir).filter((r) => r.type === 'move');
    const result = { restored: [], alreadyBack: [], missing: [], failed: [] };
    [...moves].reverse().forEach((mv, i) => {
        if (onFile) onFile(i + 1, moves.length);
        if (fs.existsSync(mv.from)) { result.alreadyBack.push(mv.from); return; }
        if (!fs.existsSync(mv.to)) { result.missing.push(mv.from); return; }
        try {
            moveFile(mv.to, mv.from);
            result.restored.push(mv.from);
        } catch (err) {
            result.failed.push({ file: mv.from, error: err.message });
        }
    });
    appendLine(runDir, { type: 'restored', at: new Date().toISOString(), files: result.restored.length });
    return { ...result, moves };
}

module.exports = { runDirName, quarantinePath, moveFile, startRun, appendLine, quarantineFile, readManifest, restoreRun, MANIFEST };
