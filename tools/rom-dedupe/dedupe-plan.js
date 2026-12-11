'use strict';

// Which ROM files of the RetroArch playlists are surplus copies (pure): the playlists' CRCs only pick the CANDIDATES, a file is surplus
// only when its on-disk content identity (rom-identity.js) equals a copy that stays and its playlist entries still match it. The copy that
// stays comes from KEEPER_RULES (first difference wins). Background: docs/dev/launchers/retroarch.md#removing-duplicate-files

const path = require('path');
const { splitArchivePath } = require('../../lib/launchers/shared/libretro-archive-path.js');
const { romFileStems } = require('../../lib/launchers/shared/rom-variants.js');

// A cue sheet & co. reference other files: moving one breaks the disc image, so they are never touched.
const SHEET_EXTS = new Set(['.cue', '.gdi', '.m3u', '.ccd', '.toc', '.mds', '.cdi']);
// Track files of such an image — only in a folder that also holds a sheet (a Mega Drive `.bin` alone is a ROM).
const TRACK_EXTS = new Set(['.bin', '.img', '.iso', '.sub', '.raw', '.wav']);

const CRC_RE = /^([0-9a-f]{8})\|crc$/i;
// A core's firmware may sit in a game playlist too (`bios/sk.bin`, the Super Game Boy): a `bios` folder is never touched.
const BIOS_DIR_RE = /(^|\/)bios(\/|$)/i;

const isUnder = (file, dir) => file.startsWith(dir.endsWith('/') ? dir : `${dir}/`);

/**
 * @typedef {{ playlist: string, system: string, index: number, path: string, label: string, member: string, crc: string }} PlaylistRef
 * @typedef {{ file: string, dir: string, refs: PlaylistRef[], systems: string[] }} RomFile
 * @typedef {{ ok: true, signature: string, size: number, members: Map<string, { crc: string, size: number }>, inode?: string }
 *   | { ok: false, why: 'missing' | 'unsupported' | 'unreadable' }} Identity `inode`: `<dev>:<ino>` — two paths of ONE file on disk (a
 *   symlinked / bind-mounted folder) are not two copies
 */

/**
 * Every ROM file the playlists list (one record per file on disk — an archive holds its members' entries) + the files worth checking on
 * disk: one of their entries shares its system + CRC with an entry of ANOTHER file.
 * @param {Array<{ file: string, system: string, items: any[] }>} playlists
 * @param {{ sheetDirs?: Set<string>, m3uFiles?: Set<string>, firmwareDirs?: string[] }} [opts] `sheetDirs`: folders holding a disc sheet
 *   (their track files are left alone); `m3uFiles`: the disk images an `.m3u` lists (left alone too); `firmwareDirs`: never touched, like
 *   any `bios` folder (RetroArch's system folder)
 */
function collectRomFiles(playlists, { sheetDirs = new Set(), m3uFiles = new Set(), firmwareDirs = [] } = {}) {
    /** @type {Map<string, RomFile>} */
    const files = new Map();
    const skipped = { serial: 0, noCrc: 0, disc: 0, notAbsolute: 0, bios: 0 };
    /** @type {Map<string, Set<string>>} */
    const byCrc = new Map();
    for (const pl of playlists) {
        pl.items.forEach((item, index) => {
            if (!item || typeof item.path !== 'string') return;
            const { file, member } = splitArchivePath(item.path);
            if (!path.isAbsolute(file)) { skipped.notAbsolute++; return; }
            if (BIOS_DIR_RE.test(path.dirname(file)) || firmwareDirs.some((d) => isUnder(file, d))) { skipped.bios++; return; }
            const ext = path.extname(file).toLowerCase();
            const inSheet = TRACK_EXTS.has(ext) && sheetDirs.has(path.dirname(file));
            if (SHEET_EXTS.has(ext) || inSheet || m3uFiles.has(file)) { skipped.disc++; return; }
            const crcField = typeof item.crc32 === 'string' ? item.crc32 : '';
            const m = CRC_RE.exec(crcField);
            if (!m || m[1] === '00000000') { skipped[/\|serial$/i.test(crcField) ? 'serial' : 'noCrc']++; return; }
            const crc = m[1].toUpperCase();
            let rec = files.get(file);
            if (!rec) files.set(file, (rec = { file, dir: path.dirname(file), refs: [], systems: [] }));
            const label = typeof item.label === 'string' ? item.label : '';
            rec.refs.push({ playlist: pl.file, system: pl.system, index, path: item.path, label, member, crc });
            if (!rec.systems.includes(pl.system)) rec.systems.push(pl.system);
            const key = `${pl.system}\n${crc}`;
            if (!byCrc.has(key)) byCrc.set(key, new Set());
            byCrc.get(key).add(file);
        });
    }
    for (const rec of files.values()) rec.systems.sort();
    const candidates = new Set();
    for (const set of byCrc.values()) if (set.size > 1) for (const f of set) candidates.add(f);
    return { files, candidates: [...candidates].sort(), skipped };
}

function namedLikeTheGame(rec) {
    const ref = rec.refs[0];
    const label = ref.label.toLowerCase();
    const { archive, member } = romFileStems(ref.path);
    return !!label && (member === label || archive === label);
}

// The copy that stays: the lowest score of the first rule where two copies differ. A save belongs to a file name, a per-ROM launcher
// setting to a path (`retroarch-rom:<path>`), RetroArch's history / favorites point at one copy — those copies stay, whatever the folder.
const KEEPER_RULES = [
    { reason: 'has a save file', score: (rec, ctx) => (ctx.saveFiles.has(rec.file) ? 0 : 1) },
    { reason: 'has a launcher setting', score: (rec, ctx) => (ctx.settingFiles.has(rec.file) ? 0 : 1) },
    { reason: 'in RetroArch history / favorites', score: (rec, ctx) => (ctx.historyFiles.has(rec.file) ? 0 : 1) },
    { reason: 'outside --only', score: (rec, ctx) => (ctx.only.some((d) => isUnder(rec.file, d)) ? 1 : 0) },
    { reason: 'preferred folder', score: (rec, ctx) => preferRank(rec.file, ctx.prefer) },
    { reason: 'its folder has more ROMs of its own', score: (rec, ctx) => -(ctx.ownByDir.get(rec.dir) || 0) },
    { reason: 'named like the game', score: (rec) => (namedLikeTheGame(rec) ? 0 : 1) },
    { reason: 'shorter path', score: (rec) => rec.file.length },
];

function preferRank(file, prefer) {
    const i = prefer.findIndex((d) => isUnder(file, d));
    return i === -1 ? prefer.length : i;
}

function compareKeepers(a, b, ctx) {
    for (const rule of KEEPER_RULES) {
        const d = rule.score(a, ctx) - rule.score(b, ctx);
        if (d) return { d, reason: rule.reason };
    }
    return { d: a.file < b.file ? -1 : a.file > b.file ? 1 : 0, reason: 'first by name' };
}

// Does every playlist entry of the file still match its content (a rescanned / replaced file → no).
function refsMatch(rec, id) {
    return rec.refs.every((r) => {
        const m = id.members.get(r.member || '');
        return !!m && m.crc === r.crc;
    });
}

/**
 * @param {{
 *   files: Map<string, RomFile>, identities: Map<string, Identity>, saveFiles?: Set<string>, settingFiles?: Set<string>,
 *   historyFiles?: Set<string>, only?: string[], prefer?: string[], systems?: string[],
 * }} input `only` / `prefer`: absolute folders; `systems`: lower-case parts of playlist names (a file moves only if all of its match)
 */
function planDedupe({
    files, identities, saveFiles = new Set(), settingFiles = new Set(), historyFiles = new Set(), only = [], prefer = [], systems = [],
}) {
    const problems = { missing: [], unsupported: [], unreadable: [], stale: [] };
    /** @type {Map<string, RomFile[]>} */
    const bySignature = new Map();
    // The same file reached by another path is no copy: only its first path joins the group (moving the other would move the keeper),
    // and that path never moves either — the rename takes the twin path along, whose playlist entry would then point at nothing.
    /** @type {Map<string, string>} */
    const firstOfInode = new Map();
    const twinned = new Set();
    for (const [file, id] of identities) {
        const rec = files.get(file);
        if (!rec) continue;
        if (!id.ok) { problems[id.why].push(file); continue; }
        if (!refsMatch(rec, id)) { problems.stale.push(file); continue; }
        if (id.inode) {
            if (firstOfInode.has(id.inode)) { twinned.add(firstOfInode.get(id.inode)); continue; }
            firstOfInode.set(id.inode, file);
        }
        const key = `${id.signature}\n${rec.systems.join('\n')}`;
        if (!bySignature.has(key)) bySignature.set(key, []);
        bySignature.get(key).push(rec);
    }
    const groups = [...bySignature.values()].filter((g) => g.length > 1);
    const inGroup = new Set(groups.flat().map((r) => r.file));
    const ownByDir = new Map();
    for (const rec of files.values()) if (!inGroup.has(rec.file)) ownByDir.set(rec.dir, (ownByDir.get(rec.dir) || 0) + 1);

    const ctx = { saveFiles, settingFiles, historyFiles, only, prefer, ownByDir };
    const systemOk = (rec) => !systems.length || rec.systems.every((s) => systems.some((p) => s.toLowerCase().includes(p)));
    const planned = [];
    const moves = [];
    for (const group of groups) {
        const sorted = [...group].sort((a, b) => compareKeepers(a, b, ctx).d);
        const [keeper, runnerUp] = sorted;
        const reason = compareKeepers(keeper, runnerUp, ctx).reason;
        const size = identities.get(keeper.file).size;
        const movable = (rec) => !twinned.has(rec.file) && systemOk(rec) && (!only.length || only.some((d) => isUnder(rec.file, d)));
        const surplus = sorted.slice(1).filter(movable);
        if (!surplus.length) continue;
        const groupMoves = surplus.map((rec) => ({
            file: rec.file, keeper: keeper.file, reason, size: identities.get(rec.file).size, refs: rec.refs, systems: rec.systems,
        }));
        planned.push({ keeper: keeper.file, label: keeper.refs[0].label, systems: keeper.systems, reason, size, moves: groupMoves });
        moves.push(...groupMoves);
    }
    planned.sort((a, b) => a.systems.join().localeCompare(b.systems.join()) || a.label.localeCompare(b.label));
    for (const list of Object.values(problems)) list.sort();
    return { groups: planned, moves, folders: folderSummary(files, moves), problems };
}

// Per folder that loses copies: how many of its playlist ROM files go (`all` → none of them stays).
function folderSummary(files, moves) {
    const total = new Map();
    for (const rec of files.values()) total.set(rec.dir, (total.get(rec.dir) || 0) + 1);
    const out = new Map();
    for (const mv of moves) {
        const dir = path.dirname(mv.file);
        const f = out.get(dir) || { dir, moving: 0, bytes: 0, files: total.get(dir) || 0 };
        f.moving++;
        f.bytes += mv.size;
        out.set(dir, f);
    }
    return [...out.values()]
        .map((f) => ({ ...f, all: f.moving === f.files }))
        .sort((a, b) => Number(b.all) - Number(a.all) || b.moving - a.moving || a.dir.localeCompare(b.dir));
}

module.exports = { collectRomFiles, planDedupe, KEEPER_RULES, SHEET_EXTS, TRACK_EXTS };
