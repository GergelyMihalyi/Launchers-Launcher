// Settings → System → "Clear cache" subview: the launcher's own rebuildable caches (cover cache + the worker scans' meta cache,
// lib/games/games-cache.js) — their size at the top, below a "Clear now" row with a 2-step confirmation (the list subview's armed rows,
// like "Settings backups"). After clearing, main rescans in the background (covers come back with the scans / downloads). Does NOT touch
// the manual cover overrides, the config or the log.

import { formatBytes } from '../../format.js';
import { tr } from '../../i18n/i18n.js';
import { showStatus } from '../../toast.js';
import { ignoreError, safeHtml } from '../../util.js';
import { createListSubview } from '../settings-list-subview.js';
import { SETTINGS_VIEWS, settingsView } from '../settings.js';

let gamesCacheBusy = false;

const GAMES_CACHE_LABEL_KEYS = { covers: 'sv.cacheCovers', scan: 'sv.cacheScan' };

// data: `get-games-cache-info` { ok, items: [{ id, bytes, files }] } — the sizes above the one "Clear now" row.
const gamesCacheView = createListSubview({
    id: 'games-cache',
    onOpen: () => { gamesCacheBusy = false; },
    load: () => window.launcher.getGamesCacheInfo(),
    rows: () => [{ id: 'clear', labelKey: 'sv.cacheClearNow' }],
    head: (info) => safeHtml`<div class="settings-subhead">${tr('sv.cacheHint')}</div>`
        + info.items.map((d) => safeHtml`<div class="settings-item">${tr(GAMES_CACHE_LABEL_KEYS[d.id] || d.id)} — ${formatBytes(d.bytes)}</div>`).join(''),
    busy: () => gamesCacheBusy,
    busyHtml: () => safeHtml`<div class="settings-item focused"><span class="bt-name">${tr('sv.cacheClearing')}</span></div>`,
    armed: { onConfirm: () => { clearGamesCacheNow().catch(ignoreError); } },
});

async function clearGamesCacheNow() {
    gamesCacheBusy = true;
    gamesCacheView.render();
    const res = await window.launcher.clearGamesCache().catch(() => ({ ok: false, freedBytes: 0 }));
    gamesCacheBusy = false;
    showStatus(res && res.ok ? tr('toast.cacheCleared', { size: formatBytes(res.freedBytes || 0) }) : tr('toast.cacheClearFailed'), !(res && res.ok));
    if (settingsView === 'games-cache') await gamesCacheView.reload();
}

SETTINGS_VIEWS['games-cache'] = { open: gamesCacheView.open, handle: gamesCacheView.handle };
