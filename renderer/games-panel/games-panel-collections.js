// The user's game collections on the renderer side (`gameCollections` config key — lib/games/game-collections.js, IPC
// lib/ipc/game-collections-ipc.js): the list itself, kept in step with main (`applyGameCollections` is its ONLY writer — the boot load and
// the `game-collections-changed` push from renderer/ipc/home-pushes.js, the answers of the details' toggle and of the section form), the Games panel
// chips (one per non-empty collection after ★ FAVORITES; its rows are the favorites' row shape), and the game details view's "Collections"
// row: ✕ opens a checklist inside the view (✕ = the game in / out, "＋ New collection" = a name on the on-screen keyboard → created with the
// game in it), ○ goes back. The sidebar's menu rows + strips: renderer/sidebar/sidebar-collections.js. Background:
// docs/dev/games-panel.md#game-collections

import { navList, stepIndex } from '../controller/controller-edge.js';
import { tr } from '../i18n/i18n.js';
import { openKeyboard } from '../keyboard/keyboard.js';
import { homeView } from '../state.js';
import { showStatus } from '../toast.js';
import { $, ignoreError, safeHtml } from '../util.js';
import { gamesDetails } from './games-panel-details.js';
import { renderGamesPanel } from './games-panel-render.js';
import { gamesPanel } from './games-panel.js';

// `[{ id, name, icon, games: [{ key, name, cover, kind, params }] }]` — the covers filled by main.
export let gameCollections = [];
let collectionsList = null; // the details view's checklist: null = closed, else { focus }
export const NEW_COLLECTION_ROW = '__new';

/** Is this a game collection's id (a sidebar section / a Games panel chip)? Pure. */
export function isGameCollectionId(id) {
    return typeof id === 'string' && id.startsWith('collection-');
}

/** Takes over main's list; redraws the home screen and the open Games panel only when it really changed (every `running-changed` asks
 *  again — a downloaded cover). */
export function applyGameCollections(list) {
    const next = Array.isArray(list) ? list : [];
    if (JSON.stringify(next) === JSON.stringify(gameCollections)) return;
    gameCollections = next;
    homeView.render();
    if (gamesPanel.isOpen() && !gamesDetails.isOpen()) renderGamesPanel();
}

export function loadGameCollections() {
    return window.launcher.getGameCollections().then(applyGameCollections);
}

export function gameCollectionById(id) {
    return gameCollections.find((c) => c.id === id) || null;
}

/** The Games panel chips: the ids of the collections that hold a game, in their order. Pure. */
export function collectionChipIds(list) {
    return (Array.isArray(list) ? list : []).filter((c) => c && Array.isArray(c.games) && c.games.length).map((c) => c.id);
}

/** The names of the collections holding the game `key`. Pure. */
export function collectionNamesOf(list, key) {
    return (Array.isArray(list) ? list : []).filter((c) => c.games.some((g) => g.key === key)).map((c) => c.name);
}

/** The checklist rows: every collection (`on` = the game is in it) + "＋ New collection". Pure. */
export function collectionsListRows(list, key) {
    return [
        ...(Array.isArray(list) ? list : []).map((c) => ({ id: c.id, name: c.name, on: c.games.some((g) => g.key === key) })),
        { id: NEW_COLLECTION_ROW, name: '', on: false },
    ];
}

/** The details view's row: "Collections: Couch co-op, For the kids" / "Collections: none". `t` = `tr` (overridable for tests). */
export function collectionsDetailsActions(entry, t = tr) {
    if (!entry || !entry.key) return [];
    const names = collectionNamesOf(gameCollections, entry.key);
    return [{ id: 'collections', label: `${t('games.detailsCollections')}: ${names.length ? names.join(', ') : t('games.collectionsNone')}` }];
}

export function collectionsListOpen() {
    return !!collectionsList;
}

export function openCollectionsList() {
    collectionsList = { focus: 0 };
}

export function closeCollectionsList() {
    collectionsList = null;
}

/** Draws the checklist into the details view's content (instead of the card). */
export function renderCollectionsList(entry) {
    const rows = collectionsListRows(gameCollections, entry.key);
    if (collectionsList.focus >= rows.length) collectionsList.focus = rows.length - 1;
    const items = rows.map((r, i) => {
        const cls = i === collectionsList.focus ? ' focused' : '';
        if (r.id === NEW_COLLECTION_ROW) return safeHtml`<div class="settings-item${cls}"><span class="bt-name">＋ ${tr('games.collectionNew')}</span></div>`;
        return safeHtml`<div class="settings-item${cls}">${r.on ? '☑' : '☐'} <span class="bt-name">${r.name}</span></div>`;
    }).join('');
    $('gamesDetailsContent').innerHTML = safeHtml`<div class="settings-subhead">${tr('games.collectionsTitle', { name: entry.name || '' })}</div>`
        + items;
    const f = document.querySelector('#gamesDetailsContent .settings-item.focused');
    if (f) f.scrollIntoView({ block: 'nearest' });
}

/** The toast of a rejected change (`error: 'full' | 'limit'` carry main's `max`). */
function collectionFailedToast(res) {
    if (res && res.error === 'full') showStatus(tr('games.collectionFull', { n: res.max }), true);
    else if (res && res.error === 'limit') showStatus(tr('games.collectionLimit', { n: res.max }), true);
    else showStatus(tr('games.collectionFailed'), true);
}

/** ✕ on a collection row: the game in / out. */
function toggleEntryInCollection(id, entry, rerender) {
    window.launcher.toggleGameInCollection(id, entry).then((res) => {
        if (!res || !res.ok) { collectionFailedToast(res); return; }
        applyGameCollections(res.collections);
        const c = gameCollectionById(id);
        showStatus(tr(res.added ? 'games.collectionAdded' : 'games.collectionRemoved', { name: c ? c.name.toUpperCase() : '' }));
        rerender();
    }).catch(ignoreError);
}

/** ✕ on "＋ New collection": the name on the on-screen keyboard, then main creates it with the game already in it. */
function createCollectionWithEntry(entry, states, rerender) {
    openKeyboard({
        title: tr('games.collectionNewTitle'), initial: '', maxLength: 40, ownerStates: states,
        onCancel: () => rerender(),
        onConfirm: (txt) => {
            const name = String(txt).trim();
            if (!name) { rerender(); return; }
            window.launcher.saveGameCollection({ name, game: entry }).then((res) => {
                if (!res || !res.ok) { collectionFailedToast(res); return; }
                applyGameCollections(res.collections);
                showStatus(tr('games.collectionCreated', { name: name.toUpperCase() }));
                rerender();
            }).catch(ignoreError);
        },
    });
}

/** Input while the checklist is open (`rerender` = the details view's render: it draws this list while `collectionsListOpen()`). */
export function handleCollectionsListInput(gp, states, entry, rerender) {
    const rows = collectionsListRows(gameCollections, entry.key);
    navList(gp, states, {
        count: rows.length,
        move: (d, repeated) => { collectionsList.focus = stepIndex(collectionsList.focus, d, rows.length, repeated); rerender(); },
        onSelect: () => {
            const r = rows[collectionsList.focus];
            if (!r) return;
            if (r.id === NEW_COLLECTION_ROW) createCollectionWithEntry(entry, states, rerender);
            else toggleEntryInCollection(r.id, entry, rerender);
        },
        onBack: () => { closeCollectionsList(); rerender(); },
    });
}
