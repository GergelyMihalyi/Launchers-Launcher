// Settings → Launchers: the □ menu of a launcher row (variant, manual folder, custom ROM source, melonDS ROM folders) + the entries into
// the Launchers view from outside (the launcher menu's per-launcher rows, the sidebar's "＋" tiles). The multi-step flows themselves are
// their own files (settings-launcher-path.js, settings-launcher-roms.js, settings-melonds-rom-dirs.js); the list is settings-launchers.js.

import { navList, stepIndex } from '../../controller/controller-edge.js';
import { feedback } from '../../feedback.js';
import { LAUNCHER_ID_TO_GAMES_SOURCE, customGameLauncherIds } from '../../games-panel/games-panel-sources.js';
import { tr } from '../../i18n/i18n.js';
import { $, ignoreError, safeHtml } from '../../util.js';
import { createLauncherPathFlow } from './settings-launcher-path.js';
import { createLauncherRomsFlow } from './settings-launcher-roms.js';
import { openVariantPick } from './settings-launcher-variant-pick.js';
import {
    backToLaunchersList, getLauncherAddFlow, launchersCatalog, launchersViewButtonStates, launchersViewFocusIndex, launchersViewRows,
    reloadLaunchersCatalog, renderLaunchersList, setLaunchersViewFocusIndex,
} from './settings-launchers.js';
import { createRomDirsFlow, launcherHasRomDirs } from './settings-melonds-rom-dirs.js';
import { scrollSettingsFocusIntoView, setSubviewFrame } from '../settings-subview-kit.js';
import { openSettingsView, settingsView } from '../settings.js';

// □ per-row menu: null | { entry, row, items: string[], focus }.
// Items: 'variant' · 'setPath' · 'clearPath' · 'romSource' / 'romSourceEdit' / 'romSourceClear' · 'romDirs'.
export let launcherRowMenu = null;
/** @param {typeof launcherRowMenu} v */
export function setLauncherRowMenu(v) { launcherRowMenu = v; }
// `{ id, item, category? }` — a □-menu flow (or 'add') to start as soon as the Launchers list has loaded (`openLauncherRowAction`).
let pendingLauncherRowAction = null;
// The flows, created lazily on first use.
export let launcherPathFlow = null;
export let launcherRomsFlow = null;
export let launcherRomDirsFlow = null;

export function getLauncherPathFlow() {
    if (!launcherPathFlow) {
        launcherPathFlow = createLauncherPathFlow({
            viewId: 'launchers',
            ui: { content: 'settingsContent', title: 'settingsPanelTitle', hint: 'settingsPanelHint' },
            isActive: () => settingsView === 'launchers',
            scroll: () => scrollSettingsFocusIntoView(),
            apply: true,
            onDone: () => { reloadLaunchersCatalog().catch(ignoreError); },
            onClose: (gp) => backToLaunchersList(gp),
        });
    }
    return launcherPathFlow;
}

export function getLauncherRomsFlow() {
    if (!launcherRomsFlow) {
        launcherRomsFlow = createLauncherRomsFlow({
            isActive: () => settingsView === 'launchers',
            scroll: () => scrollSettingsFocusIntoView(),
            onClose: (gp) => backToLaunchersList(gp),
        });
    }
    return launcherRomsFlow;
}

function getLauncherRomDirsFlow() {
    if (!launcherRomDirsFlow) {
        launcherRomDirsFlow = createRomDirsFlow({
            isActive: () => settingsView === 'launchers',
            scroll: () => scrollSettingsFocusIntoView(),
            onClose: (gp) => backToLaunchersList(gp),
        });
    }
    return launcherRomDirsFlow;
}

// Can it get a custom ROM-folder source: every added launcher that has NO game list of its own (Heroic and the launchers of
// `LAUNCHER_ID_TO_GAMES_SOURCE` — Steam/Lutris/RetroArch/emulators — do).
export function launcherCanHaveRomSource(id) {
    return id !== 'heroic' && !LAUNCHER_ID_TO_GAMES_SOURCE[id];
}

// Does an active launcher row get a □ menu at all (the catalog rows: only a dual-variant entry).
export function launcherRowHasMenu(id, entry) {
    return !!(entry && entry.nativeCmd) || launcherCanHaveRomSource(id) || launcherHasRomDirs(id);
}

// The sidebar's "＋" tiles: Settings → Launchers with the "＋ Add launcher" wizard open, the section preset in its preview step.
export function openLauncherAddFor(category) {
    pendingLauncherRowAction = { id: null, item: 'add', category };
    openSettingsView('launchers');
}

// The launcher menu's variant / manual-folder / ROM-folder rows (renderer/home/card-menu.js): opens Settings → Launchers and starts that
// □-menu flow on the launcher — the multi-step pickers (folder browser, variant choice) live here. If the item is not offered for the
// launcher (e.g. only one variant installed), the launcher's □ menu stays open.
export function openLauncherRowAction(id, item) {
    pendingLauncherRowAction = { id, item };
    openSettingsView('launchers');
}

// Called by `openLaunchersView` once the list has loaded.
export function runPendingLauncherRowAction() {
    const act = pendingLauncherRowAction;
    pendingLauncherRowAction = null;
    if (!act) return;
    if (act.item === 'add') { getLauncherAddFlow().open({ category: act.category }); return; }
    const idx = launchersViewRows.findIndex((r) => r.id === act.id);
    if (idx < 0) return;
    setLaunchersViewFocusIndex(idx);
    renderLaunchersList();
    openLauncherRowMenu();
    if (!launcherRowMenu) return;
    const at = launcherRowMenu.items.indexOf(act.item);
    if (at < 0) return;
    launcherRowMenu.focus = at;
    selectLauncherRowMenu();
}

// □ on a launcher row (added OR catalog): a small menu — switch the variant (both variants installed), set the folder by hand (if the
// automatic search does not find it), clear the manual folder, the custom ROM source, melonDS's ROM folders.
export function openLauncherRowMenu() {
    const row = launchersViewRows[launchersViewFocusIndex];
    if (!row || !row.hasMenu) return;
    const catalogEntry = launchersCatalog.find((c) => c.id === row.id) || null;
    // A launcher outside the catalog (custom) only has the ROM-source items.
    const entry = catalogEntry || { id: row.id, name: row.name };
    const items = [];
    if (row.switchable) items.push('variant');
    if (catalogEntry && catalogEntry.nativeCmd) {
        items.push('setPath');
        if (catalogEntry.manualPath) items.push('clearPath');
    }
    if (row.type === 'active' && launcherCanHaveRomSource(row.id)) {
        const has = customGameLauncherIds.has(row.id);
        items.push(has ? 'romSourceEdit' : 'romSource');
        if (has) items.push('romSourceClear');
    }
    if (row.type === 'active' && launcherHasRomDirs(row.id)) items.push('romDirs');
    if (!items.length) return;
    feedback('nav');
    launcherRowMenu = { entry, row, items, focus: 0 };
    renderLauncherRowMenu();
}

const LAUNCHER_ROW_MENU_LABEL = {
    variant: 'sv.menuVariant', setPath: 'sv.menuSetPath', clearPath: 'sv.menuClearPath',
    romSource: 'sv.menuRomSource', romSourceEdit: 'sv.menuRomSourceEdit', romSourceClear: 'sv.menuRomSourceClear',
    romDirs: 'sv.menuRomDirs',
};

export function renderLauncherRowMenu() {
    const m = launcherRowMenu;
    setSubviewFrame({ title: m.entry.name, hint: 'hint.select' });
    const note = m.entry.manualPath
        ? safeHtml`<div class="changelog-para">${tr('sv.lpCurrent', { path: m.entry.manualPath })}</div>` : '';
    $('settingsContent').innerHTML = note + m.items.map((it, i) =>
        safeHtml`<div class="settings-item${i === m.focus ? ' focused' : ''}"><span class="bt-name">${tr(LAUNCHER_ROW_MENU_LABEL[it])}</span></div>`,
    ).join('');
    scrollSettingsFocusIntoView();
}

function selectLauncherRowMenu() {
    const { entry, row, items, focus } = launcherRowMenu;
    const item = items[focus];
    launcherRowMenu = null;
    if (item === 'variant') { openVariantPick(entry, 'switch', row.variant); return; }
    if (item === 'setPath') { getLauncherPathFlow().open(entry); return; }
    if (item === 'romDirs') { getLauncherRomDirsFlow().open().catch(ignoreError); return; }
    if (item === 'romSource' || item === 'romSourceEdit') {
        const launcher = { id: entry.id, name: entry.name };
        window.launcher.getCustomGameSources().then((res) => {
            if (settingsView !== 'launchers') return;
            const src = (res && res.ok && Array.isArray(res.sources)) ? res.sources.find((x) => x.launcherId === launcher.id) : null;
            getLauncherRomsFlow().open(launcher, src || null);
        }).catch(ignoreError);
        return;
    }
    if (item === 'romSourceClear') {
        getLauncherRomsFlow().clear({ id: entry.id, name: entry.name })
            .then(() => { if (settingsView === 'launchers') backToLaunchersList(null); }).catch(ignoreError);
        return;
    }
    if (item === 'clearPath') {
        getLauncherPathFlow().clear(entry, () => { reloadLaunchersCatalog().catch(ignoreError); }).catch(ignoreError);
    }
}

export function handleLauncherRowMenuInput(gp) {
    const count = launcherRowMenu.items.length;
    navList(gp, launchersViewButtonStates, {
        count,
        move: (d, repeated) => { launcherRowMenu.focus = stepIndex(launcherRowMenu.focus, d, count, repeated); renderLauncherRowMenu(); },
        onSelect: () => selectLauncherRowMenu(),
        onBack: () => backToLaunchersList(gp),
    });
}
