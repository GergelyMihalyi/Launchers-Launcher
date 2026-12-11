// The launcher menu's rows (card-menu.js, the 'actions' and the settings page): which rows the opened launcher gets — a missing launcher's
// fix rows first on 'actions'; the settings page is the ONE list of every per-launcher setting (a new one = a row in `cardMenuRootRows`
// + its entry in `CARD_MENU_ACTIONS`) — and what choosing a row does (the "Remove" row arms first). The menu itself (state, lifecycle,
// render, input): card-menu.js. Background: docs/dev/renderer/home.md#launcher-menu

import { feedback } from '../feedback.js';
import { LAUNCHER_ID_TO_GAMES_SOURCE, customGameLauncherIds, openGamesPanelForLauncher } from '../games-panel/games-panel-sources.js';
import { tr } from '../i18n/i18n.js';
import { openLauncherInstall } from '../launcher-install.js';
import { launchLauncher } from '../launching.js';
import { EMU_SETUP_LAUNCHER_IDS } from '../settings/games/settings-emu-setup.js';
import { openFrameGenWizardFor } from '../settings/games/settings-frame-gen.js';
import { launcherCanHaveRomSource, openLauncherRowAction } from '../settings/launchers/settings-launcher-row-menu.js';
import { launcherHasRomDirs } from '../settings/launchers/settings-melonds-rom-dirs.js';
import { openSettingsView } from '../settings/settings.js';
import { HOME_EDGE_KEYS, buttonStates, launchers } from '../state.js';
import { showStatus } from '../toast.js';
import { createArm } from '../controller/armed-action-list.js';
import { ignoreError } from '../util.js';
import { openRetroCoversPage } from './card-menu-covers.js';
import { launcherCategoryLabel, openCardAccentPage, openCardCategoryPage } from './card-menu-pick-pages.js';
import { cardMenuStayOpenRow, toggleCardMenuStayOpen } from './card-menu-stay-open.js';
import {
    RETROARCH_LAUNCHER_ID, cardMenu, cardMenuCatalog, cardMenuFrameGen, cardMenuLauncher, cardMenuLauncherId, cardMenuPage,
    cardMenuRetroOneVariant, closeCardMenu, renderCardMenu, setCardMenuFocus, setCardMenuFromActions, setCardMenuPage,
    setSuppressLaunchersToast,
} from './card-menu.js';
import { CARD_REMOVE_ARM_MS, removeLauncherWithUndo } from './launcher-remove-undo.js';

// Remove = confirmation + undo (renderer/home/launcher-remove-undo.js): the first ✕ on the "Remove" row only ARMS it (`createArm`,
// resets by itself after `CARD_REMOVE_ARM_MS`), the second executes. Created on first use: `CARD_REMOVE_ARM_MS` is another module's
// `const` inside an import cycle — read at the top level it can be in its TDZ.
let cardRemoveArmObj = null;
const cardMenuRemoveArm = () => (cardRemoveArmObj ||= createArm({ ms: CARD_REMOVE_ARM_MS, onExpire: () => { if (cardMenu.isOpen()) renderCardMenu(); } }));
export function cardMenuRemoveArmed() { return cardMenuRemoveArm().isArmed('remove'); }
export function clearCardMenuArm() { cardMenuRemoveArm().clear(); }

// Is the launcher id known in the Games panel's source model (renderer/games-panel/games-panel-sources.js LAUNCHER_ID_TO_GAMES_SOURCE) — the
// "Open games" row only appears for such a launcher (a custom/unknown launcher has no "game list").
function launcherHasGamesEntry(id) {
    return id === 'heroic' || !!LAUNCHER_ID_TO_GAMES_SOURCE[id] || customGameLauncherIds.has(id);
}

// The catalog entry (static fields) of the opened launcher, once fetched.
function cardMenuCatalogEntry() {
    const l = cardMenuLauncher();
    return cardMenuCatalog && l ? cardMenuCatalog.find((e) => e.id === l.id) || null : null;
}

// A launcher whose program is gone (`missing`, lib/launcher-list/launcher-install-state.js): its fix rows come FIRST, "Launch" stays under
// them in case the detection is wrong (user decision 2026-12-08). Install = the catalog's Flathub id (not a pending one); the manual path =
// a dual-variant entry (its native / AppImage program). A custom launcher outside the catalog has none.
function cardMenuFixRows() {
    const l = cardMenuLauncher();
    const cat = l && l.missing ? cardMenuCatalogEntry() : null;
    if (!cat) return [];
    const rows = [];
    if (cat.flathubId && !cat.flathubPending) rows.push({ id: 'installFlathub', label: tr('card.menuInstallFlathub') });
    if (cat.dual) rows.push({ id: 'setPath', label: tr('card.menuSetPath') });
    return rows;
}

// The launcher popup's rows: (a missing launcher's fix rows,) launch, its games (if it has a game list), the settings.
export function cardMenuActionRows() {
    const l = cardMenuLauncher();
    const rows = [...cardMenuFixRows(), { id: 'launch', label: tr('card.menuLaunch') }];
    if (l && launcherHasGamesEntry(l.id)) rows.push({ id: 'games', label: tr('card.menuItsGames') });
    rows.push({ id: 'settings', label: tr('card.menuSettings') });
    return rows;
}

// The launcher's settings — every per-launcher setting in one list. The variant / manual-folder / ROM-folder rows start their flow in
// Settings → Launchers on this launcher (`openLauncherRowAction`, settings-launcher-row-menu.js) — the multi-step pickers live there.
export function cardMenuRootRows() {
    const l = cardMenuLauncher();
    const cat = cardMenuCatalogEntry();
    const rows = [
        { id: 'category', label: tr('card.menuCategory', { category: launcherCategoryLabel(l && l.category) }) },
        { id: 'accent', label: tr('card.menuAccent') },
    ];
    if (cat && cat.dual) {
        rows.push({ id: 'variant', label: tr('card.menuVariant') });
        rows.push({ id: 'setPath', label: tr('card.menuSetPath') });
    }
    if (l && launcherCanHaveRomSource(l.id)) rows.push({ id: 'romSource', label: tr('card.menuRomSource') });
    if (l && launcherHasRomDirs(l.id)) rows.push({ id: 'romDirs', label: tr('card.menuRomDirs') });
    if (l && EMU_SETUP_LAUNCHER_IDS.includes(l.id)) rows.push({ id: 'emuSetup', label: tr('card.menuEmuSetup') });
    if (cardMenuFrameGen) {
        const state = tr(cardMenuFrameGen.ready ? 'card.frameGenReady' : 'card.frameGenTodo');
        rows.push({ id: 'frameGen', label: tr('card.menuFrameGen', { state }) });
    }
    if (l && l.id === RETROARCH_LAUNCHER_ID) {
        const state = tr(cardMenuRetroOneVariant ? 'card.retroOneVariantOn' : 'card.retroOneVariantOff');
        rows.push({ id: 'retroOneVariant', label: tr('card.menuRetroOneVariant', { state }) });
        rows.push({ id: 'retroCovers', label: tr('card.menuRetroCovers') });
    }
    const stayOpen = l && cardMenuStayOpenRow(l.id);
    if (stayOpen) rows.push(stayOpen);
    rows.push({ id: 'toFront', label: tr('card.menuToFront') });
    if (l && l.custom) rows.push({ id: 'remove', label: tr('card.menuRemove') });
    return rows;
}

// The rows of the 'actions' / settings page (the pick pages and the covers page have their own).
export function cardMenuRows() {
    return cardMenuPage === 'actions' ? cardMenuActionRows() : cardMenuRootRows();
}

// Choosing the "Open games" row: the card menu closes in any case (the user lands either in the Games panel or — for an empty source,
// by user decision — in the card view); openGamesPanelForLauncher (renderer/games-panel/games-panel-sources.js) decides asynchronously whether
// there is a source to open.
function openLauncherGamesFromCardMenu(launcherId, gp) {
    const name = (cardMenuLauncher() || {}).name || '';
    closeCardMenu(gp);
    openGamesPanelForLauncher(launcherId).then((opened) => {
        if (!opened) showStatus(tr('toast.cardGamesEmpty', { name }));
    }).catch(ignoreError);
}

// The settings page, opened from the 'actions' page (○ goes back there).
function openCardSettingsPage() {
    setCardMenuPage('root');
    setCardMenuFromActions(true);
    setCardMenuFocus(0);
    feedback('nav');
    renderCardMenu();
}

// A missing launcher's "Install from Flathub": the installer overlay over the home screen — on its close the home screen's edge state is
// synced (HOME_EDGE_KEYS).
function installCardLauncherFromFlathub(gp) {
    const l = cardMenuLauncher();
    const cat = cardMenuCatalogEntry();
    closeCardMenu(gp);
    if (l && cat) openLauncherInstall({ id: l.id, name: l.name, flathubId: cat.flathubId }, buttonStates, HOME_EDGE_KEYS);
}

// The rows whose view lives in the launcher list's row menu (settings-launcher-row-menu.js); a custom ROM source opens for editing.
function openCardRowAction(gp, row) {
    const id = cardMenuLauncherId;
    const item = row.id === 'romSource' && customGameLauncherIds.has(id) ? 'romSourceEdit' : row.id;
    closeCardMenu(gp);
    openLauncherRowAction(id, item);
}

function moveCardLauncherToFront(gp) {
    const ids = [cardMenuLauncherId, ...launchers.filter((l) => l.id !== cardMenuLauncherId).map((l) => l.id)];
    setSuppressLaunchersToast(true);
    window.launcher.setLauncherOrder(ids);
    showStatus(tr('toast.cardToFront'));
    closeCardMenu(gp);
}

// The first ✕ arms "Remove" (it disarms by itself after `CARD_REMOVE_ARM_MS`), the second removes — with undo.
function armOrRemoveCardLauncher(gp) {
    if (!cardMenuRemoveArmed()) {
        cardMenuRemoveArm().arm('remove');
        feedback('nav');
        renderCardMenu();
        return;
    }
    clearCardMenuArm();
    feedback('launch');
    removeLauncherWithUndo(cardMenuLauncherId, (cardMenuLauncher() || {}).name || '');
    closeCardMenu(gp);
}

// What choosing a row does, by its id — a new row = one entry here (only arrows: nothing imported is read at module evaluation).
const CARD_MENU_ACTIONS = {
    launch: (gp) => { const id = cardMenuLauncherId; closeCardMenu(gp); launchLauncher(id); },
    settings: () => openCardSettingsPage(),
    category: () => openCardCategoryPage(),
    installFlathub: (gp) => installCardLauncherFromFlathub(gp),
    variant: (gp, row) => openCardRowAction(gp, row),
    setPath: (gp, row) => openCardRowAction(gp, row),
    romSource: (gp, row) => openCardRowAction(gp, row),
    romDirs: (gp, row) => openCardRowAction(gp, row),
    games: (gp) => openLauncherGamesFromCardMenu(cardMenuLauncherId, gp),
    emuSetup: (gp) => { closeCardMenu(gp); openSettingsView('emu-setup'); },
    frameGen: (gp) => { const id = cardMenuLauncherId; feedback('nav'); closeCardMenu(gp); openFrameGenWizardFor(id); },
    retroCovers: () => { feedback('nav'); openRetroCoversPage(); },
    // the `pref-changed` push redraws (onRetroOneVariantPref)
    retroOneVariant: () => { feedback('nav'); window.launcher.setPref('retroOneVariant', !cardMenuRetroOneVariant); },
    // the `pref-changed` push redraws (onLauncherStayOpenPref)
    stayOpen: () => toggleCardMenuStayOpen(cardMenuLauncherId),
    accent: () => openCardAccentPage(),
    toFront: (gp) => moveCardLauncherToFront(gp),
    remove: (gp) => armOrRemoveCardLauncher(gp),
};

export function selectCardMenuRow(gp, row) {
    const action = row && Object.hasOwn(CARD_MENU_ACTIONS, row.id) ? CARD_MENU_ACTIONS[row.id] : null;
    if (action) action(gp, row);
}
