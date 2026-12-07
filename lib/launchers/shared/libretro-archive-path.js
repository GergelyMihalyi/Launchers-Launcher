// @ts-check
'use strict';

// RetroArch's path of a ROM inside an archive, `<archive>.zip#<member>`, split into the file on disk and the member (pure). The rule is
// libretro-common's `path_get_archive_delim`: the delimiter is the FIRST `#` directly after a `.zip` / `.7z` / `.apk` extension (case
// ignored) — any other `#` is part of a file name ("Game #1.sfc"). Its playlists hold such paths for every zipped ROM (most of a No-Intro
// set), and they do not exist as files: a check / stat / file name needs the archive part. Background:
// docs/dev/launchers/retroarch.md#roms-inside-archives

const ARCHIVE_DELIM_RE = /\.(?:zip|7z|apk)#/i;

/**
 * `/r/a.zip#b.sfc` → `{ file: '/r/a.zip', member: 'b.sfc' }`; a plain path → `{ file: <path>, member: '' }`.
 * @param {unknown} romPath
 * @returns {{ file: string, member: string }}
 */
function splitArchivePath(romPath) {
    const p = typeof romPath === 'string' ? romPath : '';
    const m = ARCHIVE_DELIM_RE.exec(p);
    if (!m) return { file: p, member: '' };
    const at = m.index + m[0].length - 1;
    return { file: p.slice(0, at), member: p.slice(at + 1) };
}

module.exports = { splitArchivePath };
