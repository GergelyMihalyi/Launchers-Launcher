// @ts-check
'use strict';

// The data file of a `.cue` sheet — the image the serial is read from (DuckStation's PS1 and PCSX2's PS2 scan). A minimal parse, not a
// full CUE-sheet parser. Never throws. Background: docs/dev/launchers/README.md#cue-sheets
//
// A `.cue` is plain text; its FIRST `FILE` line (`FILE "crash 3.bin" BINARY`, the name may be unquoted) names the data track, relative
// to the `.cue`'s folder. Real collections often point it nowhere — the bin was renamed (`Image.bin`), differs in case, or the sheet
// carries the ripper's absolute Windows path — so, in order: the exact path; the same file name in any case in the `.cue`'s folder; a
// `.bin` named like the `.cue` (DuckStation's own fallback for the first file: such a disc also plays there).

const fs = require('fs');
const path = require('path');

const FILE_LINE_RE = /^\s*FILE\s+(?:"([^"]+)"|(\S+))/m;
const MAX_CUE_BYTES = 64 * 1024; // a sheet is a few hundred bytes; never read a big mis-named file whole

function isFile(p) {
    try {
        return fs.statSync(p).isFile();
    } catch (err) {
        return false;
    }
}

function readCueText(cuePath) {
    try {
        if (fs.statSync(cuePath).size > MAX_CUE_BYTES) return null;
        return fs.readFileSync(cuePath, 'utf8');
    } catch (err) {
        return null;
    }
}

// The entry of `dir` named `name`, case ignored (the first in listing order); `null` if none is a file.
function findInDirIgnoringCase(dir, entries, name) {
    const wanted = name.toLowerCase();
    const hit = entries.find((e) => e.toLowerCase() === wanted && isFile(path.join(dir, e)));
    return hit ? path.join(dir, hit) : null;
}

/**
 * @param {string} cuePath
 * @returns {string|null} the data file's path; `null` if the sheet is unreadable, has no `FILE` line, or no candidate exists
 */
function resolveCueDataFile(cuePath) {
    const text = readCueText(cuePath);
    const m = text == null ? null : FILE_LINE_RE.exec(text);
    if (!m) return null;
    const ref = m[1] || m[2];
    const dir = path.dirname(cuePath);
    const exact = path.resolve(dir, ref);
    if (isFile(exact)) return exact;
    let entries;
    try {
        entries = fs.readdirSync(dir);
    } catch (err) {
        return null;
    }
    const refName = ref.split(/[\\/]/).pop() || '';
    const cueBin = `${path.basename(cuePath, path.extname(cuePath))}.bin`;
    return (refName && findInDirIgnoringCase(dir, entries, refName)) || findInDirIgnoringCase(dir, entries, cueBin);
}

module.exports = { resolveCueDataFile };
