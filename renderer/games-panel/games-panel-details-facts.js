// The game details view's FACTS: the `get-game-details` response → the label / value rows (`gameDetailsFacts`: playtime, last played,
// metadata, ROM file, where the cover and the background come from — pure, `t` overridable) and one fact's `<dt>` / `<dd>` HTML. The
// view itself: games-panel-details.js. Tested in test/games-panel/games-panel-details-facts.test.js. Background:
// docs/dev/games-panel.md#details-view

import { formatBytes, formatDate, formatDuration } from '../format.js';
import { currentTag, tr } from '../i18n/i18n.js';
import { rawHtml, safeHtml } from '../util.js';

/** One picture's fact text (`art.cover` / `art.hero` of the response — lib/games/art-origin.js): where it comes from, or why none. */
export function artOriginText(a, source, t) {
    const service = (a && a.service) || '';
    switch (a && a.origin) {
    case 'manual': return t('games.artManual');
    case 'downloaded': return t('games.artDownloaded', { service });
    case 'extracted': return t('games.artExtracted');
    case 'cache': return t('games.artCache');
    case 'source': return service ? t('games.artSourceVia', { source, service }) : t('games.artSource', { source });
    default: break;
    }
    switch (a && a.reason) {
    case 'noKey': return t('games.artNoKey');
    case 'downloadOff': return t('games.artDownloadOff');
    case 'notDownloaded': return t('games.artNotDownloaded', { service });
    case 'none': return t('games.artNoArt', { source });
    default: return t('games.artNone');
    }
}

// The card's "fact" rows from the `get-game-details` response: `[{ label, value, note?, path?, sub? }]` (`sub`: a path under the value).
// Pure (`t` is `tr` — overridable for tests); `sourceName`: the source's name if the response has none (a custom ROM source).
// Playtime: the emulator's/client's OWN measurement if there is one (it also sees launches outside the launcher), otherwise the ones launched
// from the launcher; last played is the later of the two.
export function gameDetailsFacts(details, t = tr, sourceName = '') {
    if (!details || details.ok === false) return [];
    const facts = [];
    const nat = details.native || null;
    const la = details.launcher || null;
    if (nat && nat.playtimeMs > 0) {
        facts.push({ label: t('games.detailsPlaytime'), value: formatDuration(nat.playtimeMs), note: t('games.detailsBySource', { source: nat.label }) });
    } else if (la && la.totalMs > 0) {
        facts.push({ label: t('games.detailsPlaytime'), value: formatDuration(la.totalMs), note: t('games.detailsByLauncher') });
    }
    const lastTimes = [nat && nat.lastPlayedAt, la && la.lastLaunchedAt ? Date.parse(la.lastLaunchedAt) : null]
        .filter((x) => Number.isFinite(x) && x > 0);
    if (lastTimes.length) facts.push({ label: t('games.detailsLastPlayed'), value: formatDate(new Date(Math.max(...lastTimes))) });
    if (la && la.count > 0) facts.push({ label: t('games.detailsLaunchCount'), value: `${la.count}×` });
    const meta = details.metadata || null;
    if (meta && meta.achievements && meta.achievements.total > 0) {
        facts.push({ label: t('games.detailsAchievements'), value: `${meta.achievements.achieved} / ${meta.achievements.total}` });
    }
    // the RetroArch database's player count: the most players at once — turns vs. together, co-op vs. versus is not told apart
    if (meta && Number.isInteger(meta.players) && meta.players > 0) facts.unshift({ label: t('games.detailsPlayers'), value: String(meta.players) });
    if (meta && Number.isFinite(meta.year)) facts.unshift({ label: t('games.detailsYear'), value: String(meta.year) });
    if (meta && Array.isArray(meta.genres) && meta.genres.length) facts.unshift({ label: t('games.detailsGenres'), value: meta.genres.join(', ') });
    if (meta && meta.developer) facts.unshift({ label: t('games.detailsDeveloper'), value: meta.developer });
    if (meta && meta.storeUrl) facts.push({ label: t('games.detailsStore'), value: meta.storeUrl, path: true });
    const f = details.file;
    if (f && f.path) {
        const size = f.exists && !f.isDir ? formatBytes(f.sizeBytes) : '';
        facts.push({
            label: t('games.detailsFile'), value: f.path, path: true,
            note: !f.exists ? t(f.unreachable ? 'games.detailsFileUnreachable' : 'games.detailsFileMissing') : (f.isDir ? t('games.detailsFolder') : size),
        });
    }
    const art = details.art || null;
    if (art) {
        const source = art.source || sourceName;
        for (const [label, a] of [[t('games.detailsCover'), art.cover], [t('games.detailsHero'), art.hero]]) {
            facts.push({ label, value: artOriginText(a, source, t), ...(a && a.path ? { sub: a.path } : {}) });
        }
    }
    // where a manual cover would go (an active one is the cover row's path)
    const c = details.cover || {};
    if (!c.override && c.suggestion) facts.push({ label: t('games.detailsCoverOverride'), value: c.suggestion, path: true, note: t('games.detailsCoverHow') });
    return facts;
}


/** One fact's `<dt>` + `<dd>`: the note as a tag, `sub` (a path) on its own line under the value. */
export function gameDetailsFactHtml(f) {
    const note = f.note ? rawHtml(` ${currentTag(f.note, { paren: true })}`) : '';
    const sub = f.sub ? rawHtml(safeHtml`<span class="game-details-path game-details-sub">${f.sub}</span>`) : '';
    return safeHtml`
                <dt>${f.label}</dt>
                <dd${rawHtml(f.path ? ' class="game-details-path"' : '')}>${f.value}${note}${sub}</dd>`;
}
