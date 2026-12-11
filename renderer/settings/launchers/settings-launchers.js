// Settings → Launchers subview (there is NO fixed built-in launcher). The active launchers at the top (ALL removable: the 1st X arms, the
// 2nd removes, △ undoes while the toast is up), below the catalog entries not active yet (X = add). A choice does NOT close the panel; the
// `launchers-changed` feedback (renderer/ipc/home-pushes.js) redraws it. The □ row menu + its flows: settings-launcher-row-menu.js; the native / flatpak
// variant picker: settings-launcher-variant-pick.js.

import { createArm } from '../../controller/armed-action-list.js';
import { BTN, edge, navList, stepIndex, syncEdge } from '../../controller/controller-edge.js';
import { btnIcon } from '../../controller/controller-labels.js';
import { feedback } from '../../feedback.js';
import { CARD_REMOVE_ARM_MS, launcherUndoPending, removeLauncherWithUndo, undoLauncherRemoval } from '../../home/launcher-remove-undo.js';
import { tr } from '../../i18n/i18n.js';
import { openLauncherInstall } from '../../launcher-install.js';
import { launchers } from '../../state.js';
import { showStatus } from '../../toast.js';
import { $, safeHtml, rawHtml } from '../../util.js';
import { createLauncherAddFlow } from './settings-launcher-add.js';
import { launchersListHtml } from './settings-launchers-list.js';
import {
    getLauncherPathFlow, handleLauncherRowMenuInput, launcherPathFlow, launcherRomDirsFlow, launcherRomsFlow, launcherRowHasMenu,
    launcherRowMenu, openLauncherRowMenu, renderLauncherRowMenu, runPendingLauncherRowAction, setLauncherRowMenu,
} from './settings-launcher-row-menu.js';
import { handleVariantPickInput, nativeLauncherEntry, openVariantPick, renderVariantPick, variantPick } from './settings-launcher-variant-pick.js';
import { renderSubviewError, scrollSettingsFocusIntoView, setSubviewFrame, subviewHint } from '../settings-subview-kit.js';
import { SETTINGS_VIEWS, backToSettingsMenu, settingsView } from '../settings.js';

export let launchersCatalog = [];
export let launchersViewRows = [];
export let launchersViewFocusIndex = 0;
/** @param {typeof launchersViewFocusIndex} v */
export function setLaunchersViewFocusIndex(v) { launchersViewFocusIndex = v; }
export let launchersViewButtonStates = {};

// "+ Add launcher" wizard (settings-launcher-add.js) for adding a program outside the catalog; created lazily on first use.
export let launcherAddFlow = null;
// The active launcher whose removal the 1st ✕ armed (the card menu's pattern, `CARD_REMOVE_ARM_MS`).
// Created on first use: `CARD_REMOVE_ARM_MS` is another module's `const` inside an import cycle (TDZ at the top level).
let launcherRemoveArmObj = null;
const launcherRemoveArm = () => (launcherRemoveArmObj ||= createArm({
    ms: CARD_REMOVE_ARM_MS, onExpire: () => { if (settingsView === 'launchers') renderLaunchersList(); },
}));
const clearLauncherRemoveArm = () => launcherRemoveArm().clear();

export function getLauncherAddFlow() {
    if (!launcherAddFlow) {
        launcherAddFlow = createLauncherAddFlow({
            isActive: () => settingsView === 'launchers',
            scroll: () => scrollSettingsFocusIntoView(),
            onClose: (gp) => backToLaunchersList(gp),
        });
    }
    return launcherAddFlow;
}

// The catalog order of Settings → Launchers AND the setup wizard: the `common` ones (steam/heroic/retroarch) first, then the installed
// ones, then by name. `installed` is `false` or the installed variant(s) — 'native' / 'flatpak' / 'both' (lib/launcher-list/launcher-variants.js
// `combineInstallState`), never `true`: an `=== true` test never matched. Pure, a new array.
export function sortLauncherCatalog(catalog) {
    return (Array.isArray(catalog) ? catalog : []).slice().sort((a, b) =>
        (Number(!!b.common) - Number(!!a.common))
        || (Number(!!b.installed) - Number(!!a.installed))
        || String(a.name).localeCompare(String(b.name)));
}

/** The sorted catalog, or null when the query failed (`{ ok: false }` / a rejection). */
async function loadLaunchersCatalog() {
    const res = await window.launcher.listLauncherCatalog().catch(() => null);
    return res && res.ok ? sortLauncherCatalog(res.items) : null;
}

// Reruns the install detection (after setting / clearing a manual folder) + redraws the list.
export async function reloadLaunchersCatalog() {
    const catalog = await loadLaunchersCatalog();
    if (settingsView !== 'launchers' || !catalog) return; // a failed refresh keeps the list shown
    launchersCatalog = catalog;
    // The ✕ that triggered the save may still be held — the main list must not take it as a new selection.
    launchersViewButtonStates.cross = true;
    backToLaunchersList(null);
}

// Back to the main list from a sub-flow (menu / folder browser); syncs the still held buttons so the frame after the return does not take
// them as fresh presses.
export function backToLaunchersList(gp) {
    setLauncherRowMenu(null);
    $('settingsPanelTitle').textContent = tr('menu.launchers');
    if (gp) syncEdge(launchersViewButtonStates, gp, ['cross', 'cancel', 'square']);
    refreshLaunchersRows();
}

async function openLaunchersView() {
    setSubviewFrame({ title: tr('menu.launchers'), hint: 'hint.addRemove', skeleton: true });
    setLauncherRowMenu(null);
    clearLauncherRemoveArm();
    if (launcherPathFlow) launcherPathFlow.reset();
    if (launcherAddFlow) launcherAddFlow.reset();
    if (launcherRomsFlow) launcherRomsFlow.reset();
    if (launcherRomDirsFlow) launcherRomDirsFlow.reset();
    // Entered from the menu with X; while it is held, it must not count as an immediate selection — set BEFORE the wait (the install
    // detection takes a while): meanwhile the input runs on this view, and with the previous visit's rows a held ✕ acted on one of them.
    launchersViewButtonStates = { cross: true };
    launchersViewRows = [];
    launchersViewFocusIndex = 0;
    const catalog = await loadLaunchersCatalog();
    if (settingsView !== 'launchers') return; // left the subview meanwhile
    if (!catalog) { renderSubviewError(tr('err.launcherCatalog')); return; }
    launchersCatalog = catalog;
    refreshLaunchersRows();
    runPendingLauncherRowAction();
}

// Rows of the shared list: the ACTIVE launchers (`launchers`, ALL removable) → the catalog entries not active yet → "＋ Add another
// program…" (the wizard).
export function buildLaunchersRows() {
    /** @type {Array<{ type: string, id: string, name: string, installed?: any, variant?: string|null, switchable?: boolean, hasMenu?: boolean,
     *   missing?: boolean }>} */
    const rows = launchers.map((l) => {
        const variant = activeLauncherVariant(l);
        const entry = launchersCatalog.find((c) => c.id === l.id);
        return {
            type: 'active', id: l.id, name: l.name, variant, missing: !!l.missing,
            switchable: !!(variant && entry && entry.installed === 'both'),
            hasMenu: launcherRowHasMenu(l.id, entry),
        };
    });
    const activeIds = new Set(launchers.map((l) => l.id));
    for (const e of launchersCatalog) {
        if (activeIds.has(e.id)) continue;
        rows.push({ type: 'catalog', id: e.id, name: e.name, installed: e.installed, hasMenu: !!e.nativeCmd });
    }
    rows.push({ type: 'add-wizard', id: '__add_wizard__', name: tr('sv.addLauncherWizard') });
    return rows;
}

// The variant of an added launcher relative to the catalog's dual-variant (`nativeCmd`) entry: 'native' | 'flatpak' | null (not dual /
// hand-edited). A simplified mirror of the main-side `launcherVariantOf` (lib/launcher-list/launcher-list.js) — for display only.
function activeLauncherVariant(l) {
    const entry = launchersCatalog.find((c) => c.id === l.id);
    if (!entry || !entry.nativeCmd) return null;
    const natives = Array.isArray(entry.nativeCmds) ? entry.nativeCmds : [entry.nativeCmd];
    if (natives.includes(l.cmd)) return 'native';
    if (l.cmd === 'flatpak') return 'flatpak';
    return null;
}

// The list's bottom help line: □ for the focused, switchable (both variants installed) active launcher.
function launchersListHint() {
    const row = launchersViewRows[launchersViewFocusIndex];
    const alt = row && row.hasMenu ? safeHtml`<span>${rawHtml(btnIcon('alt'))} ${tr('sv.hintLauncherMore')}</span>` : '';
    return subviewHint('hint.addRemove') + alt;
}

// Rebuilds the rows (after add/remove or entry), restores the focus onto the same id if possible, otherwise clamps it.
export function refreshLaunchersRows() {
    const prevRow = launchersViewRows[launchersViewFocusIndex];
    const prevId = prevRow ? prevRow.id : null;
    launchersViewRows = buildLaunchersRows();
    let idx = prevId ? launchersViewRows.findIndex((r) => r.id === prevId) : -1;
    if (idx < 0) idx = Math.min(launchersViewFocusIndex, launchersViewRows.length - 1);
    launchersViewFocusIndex = Math.max(0, idx);
    renderLaunchersList();
}

// The sub-flows over the main list, the topmost first — ONE table for drawing AND input (two if-chains once disagreed: a
// `launchers-changed` push drew the list over the open folder browser while the input still went to it).
const flowOpen = (f) => !!(f && f.isOpen());
const LAUNCHERS_SUBFLOWS = [
    { isOpen: () => flowOpen(launcherPathFlow), render: () => launcherPathFlow.render(), handle: (gp) => launcherPathFlow.handle(gp) },
    { isOpen: () => !!launcherRowMenu, render: () => renderLauncherRowMenu(), handle: (gp) => handleLauncherRowMenuInput(gp) },
    { isOpen: () => flowOpen(launcherAddFlow), render: () => launcherAddFlow.render(), handle: (gp) => launcherAddFlow.handle(gp) },
    { isOpen: () => flowOpen(launcherRomsFlow), render: () => launcherRomsFlow.render(), handle: (gp) => launcherRomsFlow.handle(gp) },
    { isOpen: () => flowOpen(launcherRomDirsFlow), render: () => launcherRomDirsFlow.render(), handle: (gp) => launcherRomDirsFlow.handle(gp) },
    { isOpen: () => !!variantPick, render: () => renderVariantPick(), handle: (gp) => handleVariantPickInput(gp) },
];

export function renderLaunchersList() {
    const flow = LAUNCHERS_SUBFLOWS.find((f) => f.isOpen());
    if (flow) { flow.render(); return; }
    $('settingsContent').innerHTML = launchersListHtml(launchersViewRows, {
        focus: launchersViewFocusIndex, catalog: launchersCatalog, isArmed: (id) => launcherRemoveArm().isArmed(id),
    });
    $('settingsPanelHint').innerHTML = launchersListHint();
    scrollSettingsFocusIntoView();
}

function selectLaunchersRow(gp) {
    const row = launchersViewRows[launchersViewFocusIndex];
    if (!row) return;
    if (row.type === 'add-wizard') {
        getLauncherAddFlow().open();
        return;
    }
    if (row.type === 'active') {
        // Armed removal (a single stray ✕ once silently removed three launchers): the 1st ✕ arms, the 2nd removes with the △-undo toast.
        if (!launcherRemoveArm().isArmed(row.id)) {
            launcherRemoveArm().arm(row.id);
            feedback('nav');
            renderLaunchersList();
            return;
        }
        clearLauncherRemoveArm();
        feedback('launch');
        removeLauncherWithUndo(row.id, row.name);
        return;
    }
    // catalog: not installed + has a Flathub id → in-app installer panel (`flathubPending`, no Flathub build yet → the manual-path flow: pick the
    // AppImage); dual-variant entry with `nativeCmd`: only native present → add it natively right away; both present → the user chooses
    // (variantPick); otherwise (installed flatpak / no flathubId) a simple add from the catalog id (main takes over the catalog's cmd/args).
    const entry = launchersCatalog.find((c) => c.id === row.id);
    if (row.installed === 'both' && entry) {
        openVariantPick(entry);
        return;
    }
    if (row.installed === 'native' && entry) {
        window.launcher.addLauncher(nativeLauncherEntry(entry));
        showStatus(tr('sv.customAdded', { name: entry.name.toUpperCase() }));
        return;
    }
    if (row.installed === false && entry && entry.flathubId) {
        if (entry.flathubPending) getLauncherPathFlow().open(entry); else openLauncherInstall(entry, launchersViewButtonStates);
        return;
    }
    if (row.installed === false) {
        showStatus(tr('launchers.notInstalled', { name: row.name.toUpperCase() }), true);
    }
    window.launcher.addLauncher(row.id);
}

export function handleLaunchersInput(gp) {
    const flow = LAUNCHERS_SUBFLOWS.find((f) => f.isOpen());
    if (flow) { flow.handle(gp); return; }
    const count = launchersViewRows.length;
    navList(gp, launchersViewButtonStates, {
        count,
        move: (d, repeated) => {
            launchersViewFocusIndex = stepIndex(launchersViewFocusIndex, d, count, repeated);
            clearLauncherRemoveArm();
            renderLaunchersList();
        },
        onSelect: () => selectLaunchersRow(gp),
        onBack: () => { clearLauncherRemoveArm(); backToSettingsMenu(gp); },
    });
    edge(launchersViewButtonStates, 'square', gp.buttons[BTN.square]?.pressed, () => { clearLauncherRemoveArm(); openLauncherRowMenu(); });
    // △ = undo the last removal while its toast is up (`removeLauncherWithUndo`, renderer/home/card-menu.js).
    edge(launchersViewButtonStates, 'triangle', gp.buttons[BTN.triangle]?.pressed, () => {
        if (!launcherUndoPending()) return;
        feedback('nav');
        undoLauncherRemoval();
    });
}

SETTINGS_VIEWS['launchers'] = { open: openLaunchersView, handle: handleLaunchersInput };
