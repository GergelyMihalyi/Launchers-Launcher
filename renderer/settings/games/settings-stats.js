// Settings → Games → "Playtime" subview (read-only). Splits the `get-usage-stats` IPC payload (the resolved rows of the `usage` config key)
// into two sections: "Launchers" (the `launch-app` launches of the static cards) and "Games" (the `<source>-game-*` entries + the shared
// `retroarch-game`; the names are resolved in main, lib/recent/usage.js `buildUsageStats`). Both descending by `totalMs`; the Games top 15.
// X = refresh, ○/PS = back. No reset.

import { formatDuration } from '../../format.js';
import { currentTag, tr } from '../../i18n/i18n.js';
import { safeHtml, rawHtml } from '../../util.js';
import { createListSubview } from '../settings-list-subview.js';
import { SETTINGS_VIEWS } from '../settings.js';

const STATS_GAMES_TOP_N = 15;

function statsRowLabel(row) {
    return row.kind === 'retroarch' ? tr('sv.statsRetroarchAll') : (row.name || row.key);
}

/** @param {any[]} statsRows the `get-usage-stats` rows */
function buildStatsSections(statsRows) {
    const byTime = (a, b) => (b.totalMs - a.totalMs) || (b.count - a.count);
    const launcherRows = statsRows.filter((r) => r.kind === 'launcher').sort(byTime);
    const gameRows = statsRows.filter((r) => r.kind !== 'launcher').sort(byTime).slice(0, STATS_GAMES_TOP_N);
    const sections = [];
    if (launcherRows.length) sections.push({ title: tr('sv.statsLaunchers'), items: launcherRows });
    if (gameRows.length) sections.push({ title: tr('sv.statsGames'), items: gameRows, note: tr('sv.statsSteamNote') });
    return sections;
}

function renderStatsItem(row) {
    const stat = tr('sv.statsCount', { n: row.count || 0, t: formatDuration(row.totalMs) });
    return safeHtml`<span class="bt-name">${statsRowLabel(row)}</span> ${rawHtml(currentTag(stat, { paren: true }))}`;
}

// data: `{ rows }`. ✕ = refresh (the focus stays, clamped).
export const statsView = createListSubview({
    id: 'stats',
    hint: 'hint.refresh',
    load: async () => {
        const rows = await window.launcher.getUsageStats();
        return { rows: Array.isArray(rows) ? rows : [] };
    },
    sections: (data) => buildStatsSections(data.rows),
    rowHtml: renderStatsItem,
    empty: 'sv.statsEmpty',
    onSelect: (_row, ctx) => { ctx.reload(); },
});

SETTINGS_VIEWS['stats'] = { open: statsView.open, handle: statsView.handle };
