// Settings → Launchers subview (there is NO fixed built-in launcher). The active launchers at the top (ALL removable: the 1st X arms, the
// 2nd removes, △ undoes while the toast is up), below the catalog entries not active yet (X = add). A choice does NOT close the panel; the
// `launchers-changed` feedback (ipc.js) redraws it. The □ row menu + its flows: settings-launcher-row-menu.js.

import { BTN, edge, navList, stepIndex, syncEdge } from '../controller/controller-edge.js';
import { btnGlyph, btnIcon } from '../controller/controller-labels.js';
import { feedback } from '../feedback.js';
import { CARD_REMOVE_ARM_MS, launcherUndoPending, removeLauncherWithUndo, undoLauncherRemoval } from '../home/launcher-remove-undo.js';
import { currentTag, tr } from '../i18n/i18n.js';
import { openLauncherInstall } from '../launcher-install.js';
import { launchers } from '../state.js';
import { showStatus } from '../toast.js';
import { $, emptyState, esc } from '../util.js';
import { createLauncherAddFlow } from './settings-launcher-add.js';
import { getLauncherPathFlow, handleLauncherRowMenuInput, launcherPathFlow, launcherRomDirsFlow, launcherRomsFlow, launcherRowHasMenu, launcherRowMenu, openLauncherRowMenu, renderLauncherRowMenu, runPendingLauncherRowAction, setLauncherRowMenu } from './settings-launcher-row-menu.js';
import { scrollSettingsFocusIntoView, setSubviewFrame, subviewHint } from './settings-subview-kit.js';
import { SETTINGS_VIEWS, backToSettingsMenu, settingsView } from './settings.js';

export let launchersCatalog = [];
export let launchersViewRows = [];
export let launchersViewFocusIndex = 0;
/** @param {typeof launchersViewFocusIndex} v */
export function setLaunchersViewFocusIndex(v) { launchersViewFocusIndex = v; }
export let launchersViewButtonStates = {};

// "+ Add launcher" wizard (settings-launcher-add.js) for adding a program outside the catalog; created lazily on first use.
export let launcherAddFlow = null;
// Native/flatpak variant picker — only opens if BOTH variants of a catalog entry with `nativeCmd` are installed (`installed === 'both'`):
// when adding (`mode: 'add'`), or on □ of an already added launcher (`mode: 'switch'`, switching the variant). Flatpak is the recommended
// one (first). null | { entry, focus, mode, current? }.
export let variantPick = null;
// The active launcher whose removal the 1st ✕ armed (the card menu's pattern, `CARD_REMOVE_ARM_MS`), or null.
let launchersRemoveArmedId = null;
let launchersRemoveArmTimer = null;

function clearLauncherRemoveArm() {
    if (launchersRemoveArmTimer) { clearTimeout(launchersRemoveArmTimer); launchersRemoveArmTimer = null; }
    launchersRemoveArmedId = null;
}

function armLauncherRemove(id) {
    clearLauncherRemoveArm();
    launchersRemoveArmedId = id;
    feedback('nav');
    renderLaunchersList();
    launchersRemoveArmTimer = setTimeout(() => {
        launchersRemoveArmTimer = null;
        launchersRemoveArmedId = null;
        if (settingsView === 'launchers') renderLaunchersList();
    }, CARD_REMOVE_ARM_MS);
}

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

async function fetchLaunchersCatalog() {
    return sortLauncherCatalog(await window.launcher.listLauncherCatalog());
}

// Reruns the install detection (after setting / clearing a manual folder) + redraws the list.
export async function reloadLaunchersCatalog() {
    const catalog = await fetchLaunchersCatalog();
    if (settingsView !== 'launchers') return;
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
    const catalog = await fetchLaunchersCatalog();
    if (settingsView !== 'launchers') return; // left the subview meanwhile
    launchersCatalog = catalog;
    launchersViewFocusIndex = 0;
    // Entered from the menu with X; while it is held, it must not count as an immediate selection.
    launchersViewButtonStates = { cross: true };
    refreshLaunchersRows();
    runPendingLauncherRowAction();
}

// Rows of the shared list: the ACTIVE launchers (`launchers`, ALL removable) → the catalog entries not active yet → "＋ Add another
// program…" (the wizard).
export function buildLaunchersRows() {
    /** @type {Array<{ type: string, id: string, name: string, installed?: any, variant?: string|null, switchable?: boolean, hasMenu?: boolean }>} */
    const rows = launchers.map((l) => {
        const variant = activeLauncherVariant(l);
        const entry = launchersCatalog.find((c) => c.id === l.id);
        return {
            type: 'active', id: l.id, name: l.name, variant,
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
    const alt = row && row.hasMenu ? `<span>${btnIcon('alt')} ${esc(tr('sv.hintLauncherMore'))}</span>` : '';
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

export function renderLaunchersList() {
    if (launcherRowMenu) { renderLauncherRowMenu(); return; }
    if (launcherAddFlow && launcherAddFlow.isOpen()) { launcherAddFlow.render(); return; }
    if (launcherRomsFlow && launcherRomsFlow.isOpen()) { launcherRomsFlow.render(); return; }
    if (launcherRomDirsFlow && launcherRomDirsFlow.isOpen()) { launcherRomDirsFlow.render(); return; }
    if (variantPick) { renderVariantPick(); return; }
    const listEl = $('settingsContent');
    let html = `<div class="settings-subhead">${esc(tr('sv.subActiveLaunchers'))}</div>`;
    const catalogCount = launchersViewRows.filter((r) => r.type === 'catalog').length;
    let availHeadDone = false;
    const availHead = () => {
        if (availHeadDone) return '';
        availHeadDone = true;
        return `<div class="settings-subhead">${esc(tr('sv.subAvailableLaunchers'))}</div>`;
    };
    launchersViewRows.forEach((row, i) => {
        const focused = i === launchersViewFocusIndex ? ' focused' : '';
        if (row.type === 'catalog') {
            html += availHead();
            let tag = '';
            if (row.installed === false) tag = ` <span class="tag-warn">${esc(tr('sv.tagNotInstalled'))}</span>`;
            else if (row.installed === 'native') tag = ` ${currentTag(tr('sv.tagInstalledNative'))}`;
            else if (row.installed === 'both') tag = ` ${currentTag(tr('sv.tagInstalledBoth'))}`;
            else if (row.installed) tag = ` ${currentTag(tr('sv.tagInstalled'))}`;
            // where the native program is: the manual path, or an AppImage found in the usual folders
            const cat = launchersCatalog.find((c) => c.id === row.id);
            const where = cat && (cat.manualPath || cat.foundAppImage);
            const path = where ? ` <span class="bt-disamb">${esc(where)}</span>` : '';
            html += `<div class="settings-item${focused}"><span class="bt-name">${esc(row.name)}</span>${tag}${path}</div>`;
        } else if (row.type === 'add-wizard') {
            html += availHead();
            if (!catalogCount) html += emptyState(tr('sv.allCatalogAdded'));
            html += `<div class="settings-item${focused}"><span class="bt-name">＋ ${esc(row.name)}</span></div>`;
        } else {
            const variant = row.variant
                ? ` <span class="bt-disamb">${esc(tr(row.variant === 'native' ? 'sv.tagVariantNative' : 'sv.tagVariantFlatpak'))}</span>` : '';
            if (row.id === launchersRemoveArmedId) {
                const confirm = esc(tr('sv.powerConfirm', { confirm: btnGlyph('confirm') }));
                html += `<div class="settings-item${focused} armed"><span class="bt-name">${esc(row.name)}</span> <span class="tag-warn">${confirm}</span></div>`;
            } else {
                html += `<div class="settings-item${focused}"><span class="bt-name">${esc(row.name)}</span> ${currentTag(tr('sv.tagAdded'))}${variant}</div>`;
            }
        }
    });
    listEl.innerHTML = html;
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
        if (launchersRemoveArmedId !== row.id) {
            armLauncherRemove(row.id);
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

// --- Native/flatpak variant picker ---

function nativeLauncherEntry(entry) {
    return {
        id: entry.id, name: entry.name, hint: entry.hint || '', icon: entry.icon || '',
        cmd: entry.nativeCmd, args: Array.isArray(entry.nativeArgs) ? entry.nativeArgs.slice() : [],
        ...(isAccentColorLocal(entry.accent) ? { accent: entry.accent } : {}),
    };
}

// `isAccentColor` (hex validation) only lives in `lib/` — the renderer uses a minimal local mirror of it here (not critical data, best effort).
function isAccentColorLocal(v) {
    return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
}

// The order: 0 = flatpak (recommended), 1 = native. When switching, the focus starts on the OTHER variant.
const VARIANT_PICK_ORDER = ['flatpak', 'native'];

export function openVariantPick(entry, mode = 'add', current = null) {
    const focus = mode === 'switch' && current === 'flatpak' ? 1 : 0;
    variantPick = { entry, focus, mode, current };
    setSubviewFrame({ title: tr(mode === 'switch' ? 'sv.variantSwitchTitle' : 'sv.variantPickTitle'), hint: 'hint.select' });
    renderVariantPick();
}

function variantPickRows() {
    return [`${tr('sv.variantFlatpak')} ${tr('sv.variantRecommended')}`, tr('sv.variantNative')];
}

export function renderVariantPick() {
    const rows = variantPickRows();
    $('settingsContent').innerHTML = rows.map((label, i) => {
        const cur = variantPick.current === VARIANT_PICK_ORDER[i] ? ` ${currentTag(tr('sv.tagActive'))}` : '';
        return `<div class="settings-item${i === variantPick.focus ? ' focused' : ''}"><span class="bt-name">${esc(label)}</span>${cur}</div>`;
    }).join('');
    scrollSettingsFocusIntoView();
}

function closeVariantPick() {
    variantPick = null;
    setSubviewFrame({ title: tr('menu.launchers'), hint: 'hint.addRemove' });
    renderLaunchersList();
}

function commitVariantPick() {
    const { entry, focus, mode, current } = variantPick;
    const variant = VARIANT_PICK_ORDER[focus] || 'flatpak';
    if (mode === 'switch') {
        if (variant !== current) {
            window.launcher.setLauncherVariant({ id: entry.id, variant });
            showStatus(tr('sv.variantSwitched', {
                name: entry.name.toUpperCase(),
                variant: tr(variant === 'native' ? 'sv.tagVariantNative' : 'sv.tagVariantFlatpak'),
            }));
        }
    } else if (variant === 'native') {
        window.launcher.addLauncher(nativeLauncherEntry(entry));
        showStatus(tr('sv.customAdded', { name: entry.name.toUpperCase() }));
    } else {
        window.launcher.addLauncher(entry.id);
        showStatus(tr('sv.customAdded', { name: entry.name.toUpperCase() }));
    }
    closeVariantPick();
}

function handleVariantPickInput(gp) {
    const count = variantPickRows().length;
    navList(gp, launchersViewButtonStates, {
        count,
        move: (d, repeated) => { variantPick.focus = stepIndex(variantPick.focus, d, count, repeated); renderVariantPick(); },
        onSelect: () => commitVariantPick(),
        onBack: () => closeVariantPick(),
    });
}

export function handleLaunchersInput(gp) {
    if (launcherPathFlow && launcherPathFlow.isOpen()) { launcherPathFlow.handle(gp); return; }
    if (launcherRowMenu) { handleLauncherRowMenuInput(gp); return; }
    if (launcherAddFlow && launcherAddFlow.isOpen()) { launcherAddFlow.handle(gp); return; }
    if (launcherRomsFlow && launcherRomsFlow.isOpen()) { launcherRomsFlow.handle(gp); return; }
    if (launcherRomDirsFlow && launcherRomDirsFlow.isOpen()) { launcherRomDirsFlow.handle(gp); return; }
    if (variantPick) { handleVariantPickInput(gp); return; }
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
