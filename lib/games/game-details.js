// @ts-check
'use strict';

// Data of the Games panel's game details view (`get-game-details`). From a recent/favorite-shaped entry (`{ key, kind, params }`)
// three independent sources: `launcher` (playtime launched from the launcher: `usage[key]`; RetroArch's shared counter is not
// per ROM → none there), `native` (the emulator's/client's OWN bookkeeping, per kind from the caller — `nativePlay`), `file` + `cover` +
// `hero` (ROM path + size, path of the manual cover / background override — the background also replaces the metadata's `hero`), and
// `art`: where the shown cover / background comes from (lib/games/art-origin.js). Never throws: an error in one source only leaves that
// field empty.
// Background: docs/dev/games-panel.md#details-view

const path = require('path');
const { splitArchivePath } = require('../launchers/shared/libretro-archive-path.js');
const {
    findCoverOverride, coverOverrideSuggestion, overrideTargetForKey, coverOverrideRoot, heroOverrideRoot,
} = require('../launchers/shared/cover-override.js');
const { describeArt } = require('./art-origin.js');
const { PATH_MAX } = require('../validate.js');
const { parseRetroarchEntryKey } = require('../../shared/game-key.js');
const { romFileInfo } = require('../launch/rom-file-check.js');

// State of a ROM/disc image (or game FOLDER — that is the path for Cemu/RPCS3). No path → `null`. A ROM inside an archive (RetroArch's
// `<archive>.zip#<member>`, no such file on disk) → the archive's state and size. Asked out of process (`romFileInfo`: the game may
// be on a sleeping NAS); no answer in time → `unreachable` (the view says "not responding", not "missing").
async function fileInfo(p, info = romFileInfo) {
    if (typeof p !== 'string' || !p) return null;
    const { file } = splitArchivePath(p);
    let st = await info(p);
    if (st.status === 'missing' && file !== p) st = await info(file);
    if (st.status !== 'ok') return { path: p, exists: false, isDir: false, sizeBytes: null, unreachable: st.status !== 'missing' };
    return { path: p, exists: true, isDir: st.isDir, sizeBytes: st.sizeBytes };
}

// Playtime launched from the launcher, from a `usage` map. No entry → `null`.
function launcherPlay(usageMap, key) {
    if (typeof key !== 'string' || !key || parseRetroarchEntryKey(key)) return null;
    const u = usageMap && usageMap[key];
    if (!u || typeof u !== 'object') return null;
    return {
        count: Number(u.count) || 0,
        totalMs: Number(u.totalMs) || 0,
        lastLaunchedAt: typeof u.lastLaunchedAt === 'string' ? u.lastLaunchedAt : null,
    };
}

// The cover the renderer shows (`entry.cover`): an existing absolute path, else none. Only classified, never read or sent anywhere.
// Out of process too: RPCS3's cover is the game folder's own ICON0.PNG.
async function shownPicture(p, info = romFileInfo) {
    if (typeof p !== 'string' || !p || p.length > PATH_MAX || !path.isAbsolute(p)) return null;
    const st = await info(p);
    return st.status === 'ok' && !st.isDir ? p : null;
}

/**
 * @param {Object} deps
 * @param {{ get: (key: string, fallback?: any) => any }} deps.config
 * @param {Record<string, (params: Record<string, any>) => any>} [deps.nativePlay] kind →
 *   `{ playtimeMs: number|null, lastPlayedAt: number|null, label: string } | null` (may be a Promise)
 * @param {(msg: string) => void} [deps.log]
 * @param {(kind: string, params: Record<string, any>, name?: string) => Promise<any>} [deps.metadata] the metadata (`lib/games/metadata/game-metadata.js`)
 * @param {string} [deps.coversRoot] the launcher's own cover cache (`~/.local/share/launchers-launcher/covers`)
 * @param {() => boolean} [deps.coverDownloadOn] the `coverDownload` switch
 */
function createGameDetails({
    config, nativePlay = {}, log = () => {}, metadata = async () => null, coversRoot = '', coverDownloadOn = () => true,
}) {
    async function getGameDetails(entry) {
        const e = entry && typeof entry === 'object' ? entry : {};
        const params = e.params && typeof e.params === 'object' ? e.params : {};
        const filePending = fileInfo(params.path); // out of process: asked while the other sources load
        const picturePending = shownPicture(e.cover);
        let native = null;
        const fn = Object.prototype.hasOwnProperty.call(nativePlay, e.kind) ? nativePlay[e.kind] : null;
        if (fn) {
            try {
                native = (await fn(params)) || null;
            } catch (err) {
                log(`Game details (${e.kind}) error: ${err.message}`);
            }
        }
        let usageMap = {};
        try {
            usageMap = config.get('usage', {});
        } catch (err) {
            log(`Game details (usage) error: ${err.message}`);
        }
        let meta = null;
        try {
            meta = (await metadata(e.kind, params, typeof e.name === 'string' ? e.name : '')) || null;
        } catch (err) {
            log(`Game details (metadata) error: ${err.message}`);
        }
        const target = overrideTargetForKey(e.key);
        const heroOverride = target ? findCoverOverride(target.source, target.id, heroOverrideRoot()) : null;
        const coverOverride = target ? findCoverOverride(target.source, target.id) : null;
        // the manual background wins over the launcher's own hero (its logo stays on top)
        const metaOut = heroOverride ? { ...(meta || {}), hero: heroOverride } : meta;
        let downloadOn = true;
        try { downloadOn = !!coverDownloadOn(); } catch (err) { /* the default */ }
        return {
            metadata: metaOut,
            launcher: launcherPlay(usageMap, e.key),
            native,
            file: await filePending,
            cover: {
                override: coverOverride,
                suggestion: target ? coverOverrideSuggestion(target.source, target.id) : null,
            },
            hero: { override: heroOverride },
            // a manual cover is applied to every list at the IPC boundary — it is the shown one even if the entry is older
            art: describeArt({
                kind: typeof e.kind === 'string' ? e.kind : '', params,
                cover: coverOverride || await picturePending,
                hero: metaOut && typeof metaOut.hero === 'string' ? metaOut.hero : null,
                downloadOn, coversRoot, manualRoots: [coverOverrideRoot(), heroOverrideRoot()],
            }),
        };
    }
    return { getGameDetails };
}

module.exports = { createGameDetails, fileInfo, launcherPlay };
