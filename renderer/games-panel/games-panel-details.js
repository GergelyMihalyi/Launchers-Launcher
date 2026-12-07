// The Games panel's game details view: a LONG ✕ press on a game (a short ✕ launches; □ is the source filter here) opens an info card:
// cover, source, playtime + last played (the launcher's AND the emulator's/client's bookkeeping), ROM file path + size, where the cover and
// the background come from (or why there is no cover). Actions: launch / its other versions (games-panel-variants.js) / pin (△ too) / its
// game collections (games-panel-collections.js) / launch options / pick cover (games-panel-cover-picker.js) / frame generation
// (games-panel-frame-gen.js) / performance overlay (games-panel-mangohud.js) / Proton switches of a Heroic or Steam game
// (games-panel-proton.js) / a Steam game's launch option with the env wrapper (games-panel-steam-env.js) / back. Data from the
// `get-game-details` invoke (lib/games/game-details.js); lifecycle: `createOverlay`. The pure `gameDetailsFacts` is exported
// (test/games-panel/games-panel-details.test.js). Background: docs/dev/games-panel.md#details-view

import { BTN, edgeHold, navList, stepIndex } from '../controller/controller-edge.js';
import { btnIcon } from '../controller/controller-labels.js';
import { feedback } from '../feedback.js';
import { currentTag, tr } from '../i18n/i18n.js';
import { openKeyboard } from '../keyboard.js';
import { HOME_EDGE_KEYS, buttonStates, homeView } from '../state.js';
import { showStatus } from '../toast.js';
import { $, createOverlay, esc, fileUrl, formatBytes, formatDate, formatDuration, ignoreError, loadingBlock, rawHtml, safeHtml, wireCoverFallback } from '../util.js';
import { closeCollectionsList, collectionsDetailsActions, collectionsListOpen, handleCollectionsListInput, openCollectionsList, renderCollectionsList } from './games-panel-collections.js';
import { clearHeroFromDetails, closeCoverPicker, coverPickerOpen, handleCoverPickerInput, heroDetailsActions, openCoverPicker, renderCoverPicker } from './games-panel-cover-picker.js';
import { favoriteBadgeLabel, favoriteKeySet, focusedGameEntry, toggleFavoriteEntry } from './games-panel-favorites.js';
import { GAME_FEATURE_ROWS, gameFeatureSelect } from './games-panel-feature-rows.js';
import { gamesHiddenGames, gamesShowHidden, toggleGameHidden } from './games-panel-filter.js';
import { frameGenLaunchNotice } from './games-panel-frame-gen.js';
import { gameEnvFeaturesSupported, gameOptionsKey, gameOptionsSupported } from './games-panel-game-features.js';
import { handleProtonListInput, protonListOpen, renderProtonList } from './games-panel-proton.js';
import { renderGamesPanel } from './games-panel-render.js';
import { steamEnvDetailsNote } from './games-panel-steam-env.js';
import { closeVariantsList, handleVariantsListInput, openVariantsList, renderVariantsList, variantsDetailsActions, variantsListOpen } from './games-panel-variants.js';
import { gamesPanel, startGameLaunch } from './games-panel.js';

export let gameDetailsEntry = null; // { key, name, cover, kind, params } — the opened game
export let gameDetailsData = null; // the `get-game-details` response, `null` until loaded
/** @param {typeof gameDetailsData} v */
export function setGameDetailsData(v) { gameDetailsData = v; }
export let gameDetailsFocus = 0;
/** @param {typeof gameDetailsFocus} v */
export function setGameDetailsFocus(v) { gameDetailsFocus = v; }
export let gameDetailsSeq = 0; // to drop a stale response (requested for another game)
let gameDetailsOptions = ''; // the game's saved launch options (lib/launch/launch-options.js), empty until loaded

// Which features / key a game takes: games-panel-game-features.js.

export const gamesDetails = createOverlay({
    elementId: 'gamesDetailsOverlay',
    // The opening □ may still be pressed (the sidebar games view opens on the press) — no immediate favorite toggle on its hold.
    enterStates: { cross: true, square: true },
    // The button watching of the parent did not run while the card was open: the Games panel's, or — opened straight from the sidebar
    // layout's games view (△) — the home screen's.
    syncOnClose: () => (gamesPanel.isOpen()
        ? { states: gamesPanel.states, keys: ['cross', 'cancel', 'square', 'triangle'] }
        : { states: buttonStates, keys: HOME_EDGE_KEYS }),
    onOpen: (entry) => showGameDetailsEntry(entry),
    onClose: () => {
        gameDetailsEntry = null;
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
function showGameDetailsEntry(entry, focusId = null) {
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
        `<span>▲▼ ${esc(tr('hint.nav'))}</span>`
        + `<span>${btnIcon('confirm')} ${esc(tr('hint.select'))}</span>`
        + `<span>${btnIcon('alt')} ${esc(tr('games.hintFavoriteHold'))}</span>`
        + `<span>${btnIcon('back')} ${esc(tr('hint.back'))}</span>`;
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

// Opens from the focused item (called by the ✕-hold branch of games-panel.js) — `false` if there is nothing to show (e.g. a RetroArch system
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
            note: !f.exists ? t('games.detailsFileMissing') : (f.isDir ? t('games.detailsFolder') : size),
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

// The rows: the basics first, then the "Advanced" group (the per-game env features — they load late, so below the basics they do not
// shift the focus of a row above), Back last. `group: 'advanced'` → the render puts the group's heading above its first row.
export function gameDetailsActions() {
    const pinned = !!(gameDetailsEntry && favoriteKeySet().has(gameDetailsEntry.key));
    const options = gameDetailsEntry && gameOptionsSupported(gameDetailsEntry.kind) && gameOptionsKey(gameDetailsEntry)
        ? [{ id: 'options', label: `${tr('games.detailsOptions')}: ${gameDetailsOptions || tr('games.detailsOptionsNone')}` }] : [];
    const advanced = GAME_FEATURE_ROWS.flatMap((f) => f.actions()).map((a) => ({ ...a, group: 'advanced' }));
    return [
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

/** One fact's `<dt>` + `<dd>`: the note as a tag, `sub` (a path) on its own line under the value. */
function gameDetailsFactHtml(f) {
    const note = f.note ? rawHtml(` ${currentTag(f.note, { paren: true })}`) : '';
    const sub = f.sub ? rawHtml(safeHtml`<span class="game-details-path game-details-sub">${f.sub}</span>`) : '';
    return safeHtml`
                <dt>${f.label}</dt>
                <dd${rawHtml(f.path ? ' class="game-details-path"' : '')}>${f.value}${note}${sub}</dd>`;
}

export function renderGameDetails() {
    const e = gameDetailsEntry;
    if (!e) return;
    if (coverPickerOpen()) { renderCoverPicker(); return; }
    if (protonListOpen()) { renderProtonList(); return; }
    if (variantsListOpen()) { renderVariantsList(e); return; }
    if (collectionsListOpen()) { renderCollectionsList(e); return; }
    const pinned = favoriteKeySet().has(e.key);
    const cover = e.cover
        ? `<img class="game-details-img" src="${esc(fileUrl(e.cover))}" alt="">`
        : `<div class="game-details-noart">${esc(e.name || '')}</div>`;
    const system = e.kind === 'retroarch' && e.params && e.params.system ? ` · ${esc(e.params.system)}` : '';
    let factsHtml;
    if (!gameDetailsData) factsHtml = loadingBlock('sm');
    else if (gameDetailsData.ok === false) factsHtml = `<div class="game-details-note">${esc(tr('games.detailsFailed'))}</div>`;
    else {
        const facts = gameDetailsFacts(gameDetailsData, tr, favoriteBadgeLabel(e));
        factsHtml = facts.length
            ? `<dl class="game-details-facts">${facts.map(gameDetailsFactHtml).join('')}</dl>`
            : `<div class="game-details-note">${esc(tr('games.detailsNoData'))}</div>`;
    }
    const meta = gameDetailsData && gameDetailsData.ok !== false ? gameDetailsData.metadata : null;
    const descHtml = meta && meta.description ? safeHtml`<div class="game-details-desc">${meta.description}</div>` : '';
    const heroHtml = meta && meta.hero ? safeHtml`<img class="game-details-hero" src="${fileUrl(meta.hero)}" alt="">` : '';
    const actions = gameDetailsActionsHtml(gameDetailsActions());
    $('gamesDetailsContent').innerHTML = `
        ${heroHtml}
        <div class="game-details">
            <div class="game-details-cover">${cover}</div>
            <div class="game-details-info">
                <div class="game-details-source">${currentTag(favoriteBadgeLabel(e))}${system}${pinned ? ` <span class="game-details-pin">★ ${esc(tr('games.detailsPinned'))}</span>` : ''}</div>
                ${factsHtml}
                ${descHtml}
            </div>
        </div>
        <div class="game-details-actions">${actions}</div>`;
    wireCoverFallback($('gamesDetailsContent'), '.game-details-img', () => e.name || '');
    scrollGameDetailsFocus();
}

function toggleGameDetailsFavorite() {
    if (!gameDetailsEntry) return;
    toggleFavoriteEntry(gameDetailsEntry).then(() => {
        if (gamesDetails.isOpen()) renderGameDetails();
    }).catch(ignoreError);
}

// Hide / restore from the details view: after hiding, the view closes (the game dropped out of the list), the toast says where it can be
// restored; on restore (with hidden ones shown) the view stays.
function hideGameFromDetails(gp) {
    const e = gameDetailsEntry;
    if (!e) return;
    const nowHidden = toggleGameHidden(e.key);
    feedback('nav');
    if (nowHidden && !gamesShowHidden) {
        closeGameDetails(gp);
        showStatus(tr('games.hiddenToast', { name: e.name || '' }), false, { ms: 3500 });
    } else {
        showStatus(tr(nowHidden ? 'games.hiddenShort' : 'games.unhiddenToast'));
        renderGameDetails();
    }
}

// Editing the launch options with the on-screen keyboard (DONE = save; empty text deletes). main rejects unparseable / forbidden text (e.g.
// `LD_PRELOAD=…`, an unterminated quote) — the toast says so.
function editGameLaunchOptions() {
    const e = gameDetailsEntry;
    if (!e) return;
    const key = gameOptionsKey(e);
    openKeyboard({
        title: tr('games.optionsTitle'), initial: gameDetailsOptions, maxLength: 300, layout: 'full',
        ownerStates: gamesDetails.states,
        onConfirm: (text) => {
            window.launcher.setGameLaunchOption(key, text).then((res) => {
                if (!res || !res.ok) { showStatus(tr('toast.launchOptionsRejected'), true); return; }
                gameDetailsOptions = res.text || '';
                showStatus(tr(gameDetailsOptions ? 'toast.launchOptionsSaved' : 'toast.launchOptionsCleared'));
                if (gamesDetails.isOpen()) renderGameDetails();
            }).catch(ignoreError);
        },
        onCancel: () => {},
    });
}

export function handleGameDetailsInput(gp) {
    if (coverPickerOpen()) { handleCoverPickerInput(gp); return; }
    const rerender = () => { if (gamesDetails.isOpen()) renderGameDetails(); };
    if (protonListOpen()) { handleProtonListInput(gp, gamesDetails.states, rerender); return; }
    if (collectionsListOpen()) { handleCollectionsListInput(gp, gamesDetails.states, gameDetailsEntry, rerender); return; }
    if (variantsListOpen()) {
        handleVariantsListInput(gp, gamesDetails.states, gameDetailsEntry, rerender, (v) => showGameDetailsEntry(v, 'variants'));
        return;
    }
    const actions = gameDetailsActions();
    navList(gp, gamesDetails.states, {
        count: actions.length,
        move: (d, repeated) => { gameDetailsFocus = stepIndex(gameDetailsFocus, d, actions.length, repeated); renderGameDetails(); },
        onSelect: () => {
            const a = actions[gameDetailsFocus];
            if (!a) return;
            if (a.id === 'launch') {
                const e = gameDetailsEntry;
                const notice = frameGenLaunchNotice(); // read before the view closes
                closeGameDetails(gp);
                startGameLaunch({ kind: e.kind, params: e.params || {}, name: e.name, cover: e.cover, fromPanel: true });
                if (notice) showStatus(notice, true, { ms: 6000 });
            } else if (a.id === 'variants') {
                openVariantsList(gameDetailsEntry);
                renderGameDetails();
            } else if (a.id === 'pin') {
                toggleGameDetailsFavorite();
            } else if (a.id === 'collections') {
                openCollectionsList();
                renderGameDetails();
            } else if (a.id === 'cover') {
                openCoverPicker();
            } else if (a.id === 'hero-clear') {
                clearHeroFromDetails();
            } else if (a.id === 'options') {
                editGameLaunchOptions();
            } else if (gameFeatureSelect(a.id)) {
                gameFeatureSelect(a.id)(rerender, gp); // a per-game feature row (games-panel-feature-rows.js)
            } else if (a.id === 'hide') {
                hideGameFromDetails(gp);
            } else {
                closeGameDetails(gp);
            }
        },
        onBack: () => closeGameDetails(gp),
    });
    // held □ = favorite on/off, like in the list (a short □ does nothing here).
    edgeHold(gamesDetails.states, 'square', gp.buttons[BTN.square]?.pressed, () => {}, () => toggleGameDetailsFavorite());
}
