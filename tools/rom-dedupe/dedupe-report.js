'use strict';

// The text report of tools/rom-dedupe (pure): surplus copies per system, the folders that lose copies, what was not touched and why, and
// with `list` every group (the copy that stays + why, the copies that go).

const path = require('path');

const num = (n) => n.toLocaleString('en-US');
const count = (n, one, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

/** @param {number} bytes */
function formatBytes(bytes) {
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let v = bytes;
    let u = 0;
    while (v >= 1024 && u < units.length - 1) { v /= 1024; u++; }
    return `${u ? v.toFixed(1) : v} ${units[u]}`;
}

const sumBytes = (moves) => moves.reduce((s, m) => s + m.size, 0);

function systemTable(moves) {
    const by = new Map();
    for (const m of moves) {
        const key = m.systems.join(' + ');
        const row = by.get(key) || { system: key, files: 0, bytes: 0 };
        row.files++;
        row.bytes += m.size;
        by.set(key, row);
    }
    const rows = [...by.values()].sort((a, b) => a.system.localeCompare(b.system));
    const width = Math.max(5, ...rows.map((r) => r.system.length));
    const line = (name, files, bytes) => {
        return `  ${name.padEnd(width)}  ${count(files, 'file').padStart(12)}  ${formatBytes(bytes).padStart(9)}`;
    };
    return [...rows.map((r) => line(r.system, r.files, r.bytes)), line('Total', moves.length, sumBytes(moves))];
}

/** @param {Array<{ dir: string, moving: number, files: number, all: boolean, others?: number }>} folders */
function folderLines(folders) {
    const width = Math.max(...folders.map((f) => f.dir.length));
    return folders.map((f) => {
        const counts = `${num(f.moving)} / ${num(f.files)}`.padStart(15);
        let note = '';
        if (f.all) note = f.others ? `   all of its ROMs (+${num(f.others)} other entries stay)` : '   all — the folder will be empty';
        return `  ${f.dir.padEnd(width)}  ${counts}${note}`;
    });
}

const PROBLEM_TEXT = {
    serial: 'entries carry a serial, not a CRC (disc images)',
    noCrc: 'entries have no CRC',
    disc: 'entries belong to a multi-file disc image (.cue / .gdi / .m3u …)',
    notAbsolute: 'entries have a relative path',
    bios: 'entries are in a BIOS folder (never touched)',
    unsupported: 'files could not be listed (7z / RAR / ZIP64 / broken zip)',
    unreadable: 'files could not be read',
    stale: 'files differ from their playlist entry (rescan that folder in RetroArch)',
    missing: 'entries point to a missing file (RetroArch: Manage Playlists → Clean Playlist)',
};

/**
 * @param {{ groups: any[], moves: any[], folders: any[], problems: Record<string, string[]> }} plan
 * @param {{ playlistsDir: string, playlistCount: number, entryCount: number, checked: number, skipped: Record<string, number>,
 *   list?: boolean, moved?: boolean }} info
 */
function formatReport(plan, info) {
    const out = [
        `RetroArch playlists: ${info.playlistsDir} — ${count(info.playlistCount, 'playlist')}, ${count(info.entryCount, 'entry', 'entries')}`,
        `Checked on disk: ${num(info.checked)} files that share a CRC with another file.`,
        '',
    ];
    if (!plan.moves.length) {
        out.push('No surplus copies found.');
    } else {
        out.push(`Surplus copies (the same content as a copy that stays)${info.moved ? ' — moved' : ''}:`, ...systemTable(plan.moves), '');
        out.push('Folders that lose copies (surplus / ROM files of the playlists in the folder):', ...folderLines(plan.folders), '');
    }
    const notTouched = [
        ...Object.entries(info.skipped).map(([k, n]) => [k, n]),
        ...Object.entries(plan.problems).map(([k, list]) => [k, list.length]),
    ].filter(([, n]) => n > 0);
    if (notTouched.length) {
        out.push('Not touched:', ...notTouched.map(([k, n]) => `  ${num(n)} ${PROBLEM_TEXT[k] || k}`), '');
    }
    if (info.list && plan.groups.length) {
        out.push('Every group (keep = the copy that stays):');
        for (const g of plan.groups) {
            out.push(`${g.label || path.basename(g.keeper)}  [${g.systems.join(' + ')}]`, `  keep  ${g.keeper}   (${g.reason})`);
            for (const m of g.moves) out.push(`  move  ${m.file}`);
        }
        out.push('');
        for (const [k, list] of Object.entries(plan.problems)) {
            if (list.length) out.push(`${PROBLEM_TEXT[k]}:`, ...list.map((f) => `  ${f}`), '');
        }
    }
    return out.join('\n');
}

module.exports = { formatReport, formatBytes, sumBytes };
