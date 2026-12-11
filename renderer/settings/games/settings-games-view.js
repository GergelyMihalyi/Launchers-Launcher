// Settings → Games → "Grid or list": the Games panel display per source — ALL + every launcher source
// (Steam/GOG/Epic/Amazon/Lutris/RetroArch + every EMULATOR_SOURCES emulator) INDEPENDENTLY of each other. The `★ FAVORITE` filter and the
// RetroArch root summary cannot be switched. The rows are FIXED lists (the view of a launcher not installed yet can be preset too). ✕ =
// toggle (persists immediately, does not close).

import { filterChipLabel } from '../../games-panel/games-panel-chips.js';
import { effectiveViewMode } from '../../games-panel/games-panel-nav.js';
import { EMULATOR_SOURCES, GAME_SOURCES } from '../../games-panel/games-panel-sources.js';
import { currentTag, tr } from '../../i18n/i18n.js';
import { safeHtml, rawHtml } from '../../util.js';
import { createListSubview } from '../settings-list-subview.js';
import { SETTINGS_VIEWS } from '../settings.js';

// The fixed-order id list built from the source tables of games-panel.js — 'all' + the Steam/GOG/Epic/Amazon/Lutris chips + 'retro' (the
// RetroArch system ROM drill-down) + every EMULATOR_SOURCES emulator.
const GAMES_VIEW_ROW_IDS = [
    'all', ...GAME_SOURCES.map((s) => s.id), 'retro', ...EMULATOR_SOURCES.map((s) => s.id),
];

// data: `{ map }` — the stored `gamesViewMode` { <source id>: 'grid' | 'list' } (a missing / broken value = every default).
const gamesViewView = createListSubview({
    id: 'games-view',
    hint: 'hint.switch',
    load: async () => {
        const res = await window.launcher.getPref('gamesViewMode').catch(() => ({}));
        return { map: (res && typeof res === 'object' && !Array.isArray(res)) ? res : {} };
    },
    rows: () => GAMES_VIEW_ROW_IDS,
    rowHtml: (id, _i, _rows, data) => {
        const badge = effectiveViewMode(data.map, id) === 'grid' ? tr('sv.gamesViewGrid') : tr('sv.gamesViewList');
        return safeHtml`<span class="bt-name">${filterChipLabel(id)}</span> ${rawHtml(currentTag(badge))}`;
    },
    // ✕ = toggle (persists immediately, does not close)
    onSelect: (id, ctx) => {
        if (!id) return;
        const next = effectiveViewMode(ctx.data.map, id) === 'grid' ? 'list' : 'grid';
        ctx.data.map = { ...ctx.data.map, [id]: next };
        window.launcher.setPref('gamesViewMode', { id, mode: next });
        ctx.render();
    },
});

SETTINGS_VIEWS['games-view'] = { open: gamesViewView.open, handle: gamesViewView.handle };
