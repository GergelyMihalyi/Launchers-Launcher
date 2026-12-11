// The game details view's input (`handleGameDetailsInput`): the rows' navigation + what each row does (launch, versions, pin, game
// collections, launch options with the on-screen keyboard, cover, hide, the per-game feature rows), held □ = favorite; an open sub-list
// (cover picker, Proton, collections, versions) takes the input first. The view's state, rows and render: games-panel-details.js.
// Background: docs/dev/games-panel.md#details-view

import { BTN, edgeHold, navList, stepIndex } from '../controller/controller-edge.js';
import { btnGlyph } from '../controller/controller-labels.js';
import { feedback } from '../feedback.js';
import { tr } from '../i18n/i18n.js';
import { openKeyboard } from '../keyboard/keyboard.js';
import { showStatus } from '../toast.js';
import { ignoreError } from '../util.js';
import { collectionsListOpen, handleCollectionsListInput, openCollectionsList } from './games-panel-collections.js';
import { clearHeroFromDetails, coverPickerOpen, handleCoverPickerInput, openCoverPicker } from './games-panel-cover-picker.js';
import {
    closeGameDetails, gameDetailsActions, gameDetailsDocked, gameDetailsEntry, gameDetailsFocus, gameDetailsOptions, gamesDetails, renderGameDetails,
    setGameDetailsFocus, setGameDetailsOptions, showGameDetailsEntry,
} from './games-panel-details.js';
import { toggleFavoriteEntry } from './games-panel-favorites.js';
import { gameFeatureSelect } from './games-panel-feature-rows.js';
import { gamesShowHidden, toggleGameHidden } from './games-panel-filter.js';
import { frameGenLaunchNotice } from './games-panel-frame-gen.js';
import { gameOptionsKey } from './games-panel-game-features.js';
import { startGameLaunch } from './games-panel-launch.js';
import { handleProtonListInput, protonListOpen } from './games-panel-proton.js';
import { handleVariantsListInput, openVariantsList, variantsListOpen } from './games-panel-variants.js';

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
        showStatus(tr('games.hiddenToast', { name: e.name || '', menu: btnGlyph('menu') }), false, { ms: 3500 });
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
                setGameDetailsOptions(res.text || '');
                showStatus(tr(gameDetailsOptions ? 'toast.launchOptionsSaved' : 'toast.launchOptionsCleared'));
                if (gamesDetails.isOpen()) renderGameDetails();
            }).catch(ignoreError);
        },
        onCancel: () => {},
    });
}

// ✕ on a details row, by its `id` (`gameDetailsActions()`): `(rerender, gp) => void`.
const DETAILS_ACTIONS = {
    launch: (_rerender, gp) => {
        const e = gameDetailsEntry;
        const notice = frameGenLaunchNotice(); // read before the view closes
        closeGameDetails(gp);
        startGameLaunch({ kind: e.kind, params: e.params || {}, name: e.name, cover: e.cover, fromPanel: true });
        if (notice) showStatus(notice, true, { ms: 6000 });
    },
    variants: () => { openVariantsList(gameDetailsEntry); renderGameDetails(); },
    pin: () => toggleGameDetailsFavorite(),
    collections: () => { openCollectionsList(); renderGameDetails(); },
    cover: () => openCoverPicker(),
    'hero-clear': () => clearHeroFromDetails(),
    options: () => editGameLaunchOptions(),
    hide: (_rerender, gp) => hideGameFromDetails(gp),
};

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
        move: (d, repeated) => {
            // docked under the game page: ▲ on the first row = back up to the page (a held repeat stops there)
            if (gameDetailsDocked && d < 0 && gameDetailsFocus === 0) { if (!repeated) closeGameDetails(gp); return; }
            setGameDetailsFocus(stepIndex(gameDetailsFocus, d, actions.length, repeated));
            renderGameDetails();
        },
        onSelect: () => {
            const a = actions[gameDetailsFocus];
            if (!a) return;
            // a per-game feature row (games-panel-feature-rows.js), then the table; an unknown row (back) closes the view
            const run = gameFeatureSelect(a.id) || (Object.hasOwn(DETAILS_ACTIONS, a.id) ? DETAILS_ACTIONS[a.id] : (_r, g) => closeGameDetails(g));
            run(rerender, gp);
        },
        onBack: () => closeGameDetails(gp),
    });
    // held □ = favorite on/off, like in the list (a short □ does nothing here).
    edgeHold(gamesDetails.states, 'square', gp.buttons[BTN.square]?.pressed, { onHold: () => toggleGameDetailsFavorite() });
}
