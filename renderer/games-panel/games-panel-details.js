// The Games panel's game details view: a short □ on a game (held □ = favorite) — also from the sidebar's strips — opens an info card:
// cover, source, playtime + last played (the launcher's AND the emulator's/client's bookkeeping), ROM file path + size, where the cover and
// the background come from (or why there is no cover). Actions: launch / its other versions (games-panel-variants.js) / pin / its
// game collections (games-panel-collections.js) / launch options / pick cover (games-panel-cover-picker.js) / frame generation
// (games-panel-frame-gen.js) / performance overlay (games-panel-mangohud.js) / Proton switches of a Heroic or Steam game
// (games-panel-proton.js) / a Steam game's launch option with the env wrapper (games-panel-steam-env.js) / back. This file: the view's state,
// lifecycle (`createOverlay`), its rows (`gameDetailsActions`) and render; the fact rows are games-panel-details-facts.js, the input +
// the rows' actions games-panel-details-input.js. Data from the `get-game-details` invoke (lib/games/game-details.js). `open(entry, { docked:
// true })` = the lower half of the home screen's game page (renderer/sidebar/sidebar-game-page.js): the same view in the content area, under
// the page (styles/sidebar/08-sidebar-game-page.css), without the Launch / Back rows (the page has the button, ▲ on the first row / ○ go
// back up). Background: docs/dev/games-panel.md#details-view

import { parseGameKey, parseRetroarchEntryKey } from '../../shared/game-key.js';
import { btnIcon } from '../controller/controller-labels.js';
import { createOverlay } from '../controller/overlay-lifecycle.js';
import { feedback } from '../feedback.js';
import { currentTag, tr } from '../i18n/i18n.js';
import { HOME_EDGE_KEYS, buttonStates, homeView } from '../state.js';
import { $, fileUrl, ignoreError, loadingBlock, safeHtml, wireCoverFallback, rawHtml } from '../util.js';
import { closeCollectionsList, collectionsDetailsActions, collectionsListOpen, renderCollectionsList } from './games-panel-collections.js';
import { closeCoverPicker, coverPickerOpen, heroDetailsActions, renderCoverPicker } from './games-panel-cover-picker.js';
import { gameDetailsFactHtml, gameDetailsFacts } from './games-panel-details-facts.js';
import { favoriteBadgeLabel, favoriteKeySet, focusedGameEntry } from './games-panel-favorites.js';
import { GAME_FEATURE_ROWS } from './games-panel-feature-rows.js';
import { gamesHiddenGames } from './games-panel-filter.js';
import { gameEnvFeaturesSupported, gameOptionsKey, gameOptionsSupported } from './games-panel-game-features.js';
import { protonListOpen, renderProtonList } from './games-panel-proton.js';
import { renderGamesPanel } from './games-panel-render.js';
import { steamEnvDetailsNote } from './games-panel-steam-env.js';
import { closeVariantsList, renderVariantsList, variantsDetailsActions, variantsListOpen } from './games-panel-variants.js';
import { gamesPanel } from './games-panel.js';

export let gameDetailsEntry = null; // { key, name, cover, kind, params } — the opened game
export let gameDetailsData = null; // the `get-game-details` response, `null` until loaded
/** @param {typeof gameDetailsData} v */
export function setGameDetailsData(v) { gameDetailsData = v; }
export let gameDetailsFocus = 0;
/** @param {typeof gameDetailsFocus} v */
export function setGameDetailsFocus(v) { gameDetailsFocus = v; }
export let gameDetailsSeq = 0; // to drop a stale response (requested for another game)
export let gameDetailsOptions = ''; // the game's saved launch options (lib/launch/launch-options.js), empty until loaded
/** @param {typeof gameDetailsOptions} v */
export function setGameDetailsOptions(v) { gameDetailsOptions = v; }
export let gameDetailsDocked = false; // opened as the game page's lower half (`open(entry, { docked: true })`)

// Which features / key a game takes: games-panel-game-features.js.

export const gamesDetails = createOverlay({
    elementId: 'gamesDetailsOverlay',
    // The opening □ may still be pressed (the sidebar games view opens on the press) — no immediate favorite toggle on its hold; docked, the
    // opening ▼ is held (it must not step to the second row).
    enterStates: (_entry, opts) => ({ cross: true, square: true, ...(opts && opts.docked ? { down: true } : {}) }),
    // The button watching of the parent did not run while the card was open: the Games panel's, or — opened straight from the sidebar
    // layout's games view (△) — the home screen's.
    syncOnClose: () => (gamesPanel.isOpen()
        ? { states: gamesPanel.states, keys: ['cross', 'cancel', 'square', 'triangle'] }
        : { states: buttonStates, keys: HOME_EDGE_KEYS }),
    onOpen: (entry, opts) => {
        gameDetailsDocked = !!(opts && opts.docked);
        // The class stays after a close (the docked view slides back down); a change is flushed before `.visible`, so the other look's
        // entry transition starts from its own hidden state.
        const el = $('gamesDetailsOverlay');
        if (el && el.classList.contains('docked') !== gameDetailsDocked) { el.classList.toggle('docked', gameDetailsDocked); void el.offsetWidth; }
        showGameDetailsEntry(entry);
    },
    onClose: () => {
        gameDetailsEntry = null;
        gameDetailsDocked = false;
        closeCollectionsList();
        closeVariantsList();
        clearGameDetailsRows();
        gameDetailsData = null;
        if (gamesPanel.isOpen()) renderGamesPanel();
        else homeView.render(); // a pin / hide made from the home screen shows there
    },
});

// The per-game rows of the advanced group (each loads asynchronously for the shown entry).
function clearGameDetailsRows() {
    for (const f of GAME_FEATURE_ROWS) f.clear();
}

// Fills the opened card with an entry (on open, and when the "Versions" list switches to another version — `focusId` keeps the focus on
// that row): the facts and the per-game rows load asynchronously, a response for an earlier entry is dropped (`gameDetailsSeq`).
export function showGameDetailsEntry(entry, focusId = null) {
    gameDetailsEntry = entry;
    gameDetailsData = null;
    gameDetailsOptions = '';
    clearGameDetailsRows(); // a switched-to version loads its own
    closeCoverPicker();
    closeCollectionsList();
    closeVariantsList();
    gameDetailsFocus = Math.max(0, gameDetailsActions().findIndex((a) => a.id === focusId));
    const seq = ++gameDetailsSeq;
    $('gamesDetailsTitle').textContent = entry.name || '';
    $('gamesDetailsHint').innerHTML =
        safeHtml`<span>▲▼ ${tr('hint.nav')}</span>`
        + safeHtml`<span>${rawHtml(btnIcon('confirm'))} ${tr('hint.select')}</span>`
        + safeHtml`<span>${rawHtml(btnIcon('alt'))} ${tr('games.hintFavoriteHold')}</span>`
        + safeHtml`<span>${rawHtml(btnIcon('back'))} ${tr('hint.back')}</span>`;
    renderGameDetails();
    const isCurrent = () => seq === gameDetailsSeq && gamesDetails.isOpen();
    const optionsKey = gameEnvFeaturesSupported(entry.kind) ? gameOptionsKey(entry) : '';
    for (const f of GAME_FEATURE_ROWS) f.load(entry, optionsKey, isCurrent, renderGameDetails);
    if (gameOptionsSupported(entry.kind) && gameOptionsKey(entry)) {
        window.launcher.getGameLaunchOption(gameOptionsKey(entry)).then((res) => {
            if (seq !== gameDetailsSeq || !gamesDetails.isOpen()) return;
            gameDetailsOptions = res && res.ok && typeof res.text === 'string' ? res.text : '';
            renderGameDetails();
        }).catch(ignoreError);
    }
    window.launcher.getGameDetails(gameDetailsRequest(entry))
        .then((res) => {
            if (seq !== gameDetailsSeq || !gamesDetails.isOpen()) return;
            gameDetailsData = res && res.ok ? res : { ok: false };
            renderGameDetails();
        })
        .catch(ignoreError);
}

// Opens from the focused item (called by the □ branch of games-panel-input.js) — `false` if there is nothing to show (e.g. a RetroArch system
// row); the press then runs as a short ✕ (on release).
export function openGameDetailsForFocused() {
    const entry = focusedGameEntry();
    if (!entry || !entry.key || !entry.kind) return false;
    feedback('nav');
    gamesDetails.open(entry);
    return true;
}

export function closeGameDetails(gp) { gamesDetails.close(gp); }

/** The `get-game-details` payload of an entry — with the shown cover, whose origin the response tells. */
export function gameDetailsRequest(entry) {
    return { key: entry.key, kind: entry.kind, params: entry.params || {}, name: entry.name || '', cover: entry.cover || null };
}

// The rows: the basics first, then the "Advanced" group (the per-game env features — they load late, so below the basics they do not
// shift the focus of a row above), Back last. `group: 'advanced'` → the render puts the group's heading above its first row.
export function gameDetailsActions() {
    const pinned = !!(gameDetailsEntry && favoriteKeySet().has(gameDetailsEntry.key));
    const options = gameDetailsEntry && gameOptionsSupported(gameDetailsEntry.kind) && gameOptionsKey(gameDetailsEntry)
        ? [{ id: 'options', label: `${tr('games.detailsOptions')}: ${gameDetailsOptions || tr('games.detailsOptionsNone')}` }] : [];
    const advanced = GAME_FEATURE_ROWS.flatMap((f) => f.actions()).map((a) => ({ ...a, group: 'advanced' }));
    const rows = [
        { id: 'launch', label: tr('games.detailsLaunch') },
        ...variantsDetailsActions(gameDetailsEntry),
        { id: 'pin', label: pinned ? tr('games.detailsUnpin') : tr('games.detailsPin') },
        ...collectionsDetailsActions(gameDetailsEntry),
        ...options,
        ...(gameDetailsEntry && overrideKeyOk(gameDetailsEntry.key) ? [{ id: 'cover', label: tr('games.detailsCoverPick') }] : []),
        ...heroDetailsActions(),
        { id: 'hide', label: gameDetailsEntry && gamesHiddenGames.has(gameDetailsEntry.key) ? tr('games.detailsUnhide') : tr('games.detailsHide') },
        ...advanced,
        { id: 'back', label: tr('hint.back') },
    ];
    return gameDetailsDocked ? rows.filter((a) => a.id !== 'launch' && a.id !== 'back') : rows;
}

/** The rows' HTML: the group heading above the first advanced row, the Steam row's note right under it. */
function gameDetailsActionsHtml(actions) {
    let grouped = false;
    return actions.map((a, i) => {
        const head = a.group === 'advanced' && !grouped
            ? safeHtml`<div class="settings-subhead game-details-group">${tr('games.detailsAdvanced')}</div>` : '';
        if (a.group === 'advanced') grouped = true;
        // the Steam row's note (the handed-out launch option) right under it — after the list it would sit below the fold
        return head + safeHtml`<div class="settings-item${i === gameDetailsFocus ? ' focused' : ''}">${a.label}</div>`
            + (a.id === 'steam-env' ? steamEnvDetailsNote() : '');
    }).join('');
}

/** Keeps the focused row in view: only the rows scroll, the cover + facts above stay (styles/06-games-panel.css); the first row goes
 *  back to the top, a group's first row brings its heading. */
function scrollGameDetailsFocus() {
    const box = $('gamesDetailsContent');
    const rows = box.querySelector('.game-details-actions');
    if (!rows) return;
    if (gameDetailsFocus === 0) rows.scrollTop = 0;
    else {
        const f = rows.querySelector('.settings-item.focused');
        const prev = f && f.previousElementSibling;
        if (prev && prev.classList.contains('game-details-group')) prev.scrollIntoView({ block: 'nearest' });
        if (f) f.scrollIntoView({ block: 'nearest' });
    }
    box.scrollTop = 0; // scrollIntoView may also move the (overflow: hidden) outer box — it stays put
}

// The manual cover override only makes sense for a game with a `<source>-game-<id>` / `retroarch:<system>:<title>` key (mirror of
// `overrideTargetForKey` in lib/launchers/shared/cover-override.js).
export function overrideKeyOk(key) {
    return !!(parseRetroarchEntryKey(key) || parseGameKey(key));
}

export function renderGameDetails() {
    const e = gameDetailsEntry;
    if (!e) return;
    if (coverPickerOpen()) { renderCoverPicker(); return; }
    if (protonListOpen()) { renderProtonList(); return; }
    if (variantsListOpen()) { renderVariantsList(e); return; }
    if (collectionsListOpen()) { renderCollectionsList(e); return; }
    const pinned = favoriteKeySet().has(e.key);
    // a manual cover chosen here is the shown one at once (the entry's picture is the list row's, from before)
    const override = gameDetailsData && gameDetailsData.ok !== false && gameDetailsData.cover ? gameDetailsData.cover.override : null;
    const shown = override || e.cover;
    const cover = shown
        ? safeHtml`<img class="game-details-img" src="${fileUrl(shown)}" alt="">`
        : safeHtml`<div class="game-details-noart">${e.name || ''}</div>`;
    const system = e.kind === 'retroarch' && e.params && e.params.system ? safeHtml` · ${e.params.system}` : '';
    let factsHtml;
    if (!gameDetailsData) factsHtml = loadingBlock('sm');
    else if (gameDetailsData.ok === false) factsHtml = safeHtml`<div class="game-details-note">${tr('games.detailsFailed')}</div>`;
    else {
        const facts = gameDetailsFacts(gameDetailsData, tr, favoriteBadgeLabel(e));
        factsHtml = facts.length
            ? safeHtml`<dl class="game-details-facts">${rawHtml(facts.map(gameDetailsFactHtml).join(''))}</dl>`
            : safeHtml`<div class="game-details-note">${tr('games.detailsNoData')}</div>`;
    }
    const meta = gameDetailsData && gameDetailsData.ok !== false ? gameDetailsData.metadata : null;
    const descHtml = meta && meta.description ? safeHtml`<div class="game-details-desc">${meta.description}</div>` : '';
    const heroHtml = meta && meta.hero ? safeHtml`<img class="game-details-hero" src="${fileUrl(meta.hero)}" alt="">` : '';
    const actions = gameDetailsActionsHtml(gameDetailsActions());
    const pinHtml = pinned ? safeHtml` <span class="game-details-pin">★ ${tr('games.detailsPinned')}</span>` : '';
    $('gamesDetailsContent').innerHTML = safeHtml`
        ${rawHtml(heroHtml)}
        <div class="game-details">
            <div class="game-details-cover">${rawHtml(cover)}</div>
            <div class="game-details-info">
                <div class="game-details-source">${rawHtml(currentTag(favoriteBadgeLabel(e)))}${rawHtml(system)}${rawHtml(pinHtml)}</div>
                ${rawHtml(factsHtml)}
                ${rawHtml(descHtml)}
            </div>
        </div>
        <div class="game-details-actions">${rawHtml(actions)}</div>`;
    wireCoverFallback($('gamesDetailsContent'), '.game-details-img', () => e.name || '');
    scrollGameDetailsFocus();
}
