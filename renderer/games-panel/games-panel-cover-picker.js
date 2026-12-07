// The manual cover picker inside the game details view (the "Pick cover" row): the images of the usual folders (`list-cover-images`), ✕
// copies the chosen one as the game's cover override (lib/launchers/shared/cover-override.js) or clears the override; + the "Remove the
// manual background" row (a background set from a screenshot — sidebar-shot-viewer.js). Background: docs/dev/games-panel.md#details-view

import { navList, stepIndex } from '../controller/controller-edge.js';
import { tr } from '../i18n/i18n.js';
import { homeView } from '../state.js';
import { showStatus } from '../toast.js';
import { $, bumpFileUrl, emptyState, esc, formatBytes, ignoreError, loadingBlock } from '../util.js';
import { refreshGamesPanel } from './games-panel-data.js';
import { gameDetailsData, gameDetailsEntry, gameDetailsRequest, gameDetailsSeq, gamesDetails, renderGameDetails, setGameDetailsData } from './games-panel-details.js';

// `null` = not open; otherwise { items, focus, loading }.
let gameDetailsCoverPicker = null;

export function coverPickerOpen() {
    return !!gameDetailsCoverPicker;
}

export function closeCoverPicker() {
    gameDetailsCoverPicker = null;
}

function coverPickerRows() {
    const hasOverride = !!(gameDetailsData && gameDetailsData.cover && gameDetailsData.cover.override);
    const p = gameDetailsCoverPicker;
    return [
        ...(hasOverride ? [{ id: 'clear', label: tr('games.coverClear') }] : []),
        ...((p && p.items) || []).map((it) => ({ id: 'image', path: it.path, label: `${it.name} (${formatBytes(it.bytes)})` })),
    ];
}

export function renderCoverPicker() {
    const p = gameDetailsCoverPicker;
    const rows = coverPickerRows();
    if (p.focus >= rows.length) p.focus = Math.max(0, rows.length - 1);
    let html = `<div class="settings-subhead">${esc(tr('games.coverPickHint'))}</div>`;
    if (p.loading) html += loadingBlock('sm');
    else if (!rows.length) html += emptyState(tr('games.coverPickEmpty'), tr('games.coverPickEmptyHint'));
    else html += rows.map((r, i) => `<div class="settings-item${i === p.focus ? ' focused' : ''}">${esc(r.label)}</div>`).join('');
    $('gamesDetailsContent').innerHTML = html;
    const f = document.querySelector('#gamesDetailsContent .settings-item.focused');
    if (f) f.scrollIntoView({ block: 'nearest' });
}

export function openCoverPicker() {
    gameDetailsCoverPicker = { items: [], focus: 0, loading: true };
    renderCoverPicker();
    const seq = gameDetailsSeq;
    window.launcher.listCoverImages().then((res) => {
        if (!gameDetailsCoverPicker || seq !== gameDetailsSeq) return;
        gameDetailsCoverPicker.items = res && res.ok ? res.items || [] : [];
        gameDetailsCoverPicker.loading = false;
        renderCoverPicker();
    }).catch(ignoreError);
}

function chooseCoverRow() {
    const e = gameDetailsEntry;
    const row = coverPickerRows()[gameDetailsCoverPicker.focus];
    if (!e || !row) return;
    const done = (res, okKey) => {
        if (!showArtResult(res, okKey, 'toast.coverFailed')) return;
        gameDetailsCoverPicker = null;
        afterArtChange(e);
    };
    if (row.id === 'clear') window.launcher.clearCoverOverride(e.key).then((r) => done(r, 'toast.coverCleared')).catch(ignoreError);
    else window.launcher.setCoverOverride(e.key, row.path).then((r) => done(r, 'toast.coverSet')).catch(ignoreError);
}

/** The toast of a cover / background change; true on success (a rewritten file gets a fresh URL — `bumpFileUrl`). */
function showArtResult(res, okKey, failKey) {
    const ok = !!(res && res.ok);
    showStatus(tr(ok ? okKey : failKey), !ok);
    if (ok && res.dest) bumpFileUrl(res.dest);
    return ok;
}

/** After a cover / background change: the details refetched, the panel's lists + the sidebar strips re-queried. */
function afterArtChange(e) {
    if (gamesDetails.isOpen()) {
        window.launcher.getGameDetails(gameDetailsRequest(e))
            .then((d) => { if (gamesDetails.isOpen()) { setGameDetailsData(d && d.ok ? d : gameDetailsData); renderGameDetails(); } })
            .catch(ignoreError);
        renderGameDetails();
    }
    refreshGamesPanel().catch(ignoreError); // the new cover should show in the lists too
    homeView.refreshContinue(); // … and on the home screen's strips (the background: the selected game's backdrop)
}

/** The details row removing the manual background — only when the game has one. */
export function heroDetailsActions() {
    const h = gameDetailsData && gameDetailsData.hero;
    return h && h.override ? [{ id: 'hero-clear', label: tr('games.detailsHeroClear') }] : [];
}

export function clearHeroFromDetails() {
    const e = gameDetailsEntry;
    if (!e) return;
    window.launcher.clearHeroOverride(e.key)
        .then((res) => { if (showArtResult(res, 'toast.heroCleared', 'toast.heroFailed')) afterArtChange(e); })
        .catch(ignoreError);
}

export function handleCoverPickerInput(gp) {
    const rows = coverPickerRows();
    navList(gp, gamesDetails.states, {
        count: rows.length,
        move: (dd, repeated) => { gameDetailsCoverPicker.focus = stepIndex(gameDetailsCoverPicker.focus, dd, rows.length, repeated); renderCoverPicker(); },
        onSelect: () => { if (!gameDetailsCoverPicker.loading) chooseCoverRow(); },
        onBack: () => { gameDetailsCoverPicker = null; renderGameDetails(); },
    });
}
