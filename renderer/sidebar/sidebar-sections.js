// The sidebar layout's user-made menu rows ("＋ Custom section" + □ on such a row): one popup (#sbSectionOverlay, index.html) with a small
// form — Name (on-screen keyboard), for a new one Content (Programs = a launcher section / Games = a game collection), Icon ▸ (a grid of
// SB_SECTION_ICONS), Create / Save, and for an existing one Delete (armed: the first ✕ arms, the second deletes; a section's launchers go
// back to their default category — main side; a collection only drops its list). A section is saved over `save-custom-section` /
// `remove-custom-section` (the `custom-sections-changed` push redraws the menu), a collection over `save-game-collection` /
// `remove-game-collection` (games-panel-collections.js `applyGameCollections`). Programs are put into a section with the launcher
// settings' "Category ▸" row (card-menu.js), games into a collection in their details (□ → Collections). Background: docs/dev/renderer/sidebar.md

import { SB_SECTION_ICONS, sbState } from './sidebar-menu.js';
import { renderSidebar } from './sidebar-render.js';
import { createArm } from '../controller/armed-action-list.js';
import { BTN, edge, edgePressed, edgeRepeat, navList, stepIndex } from '../controller/controller-edge.js';
import { btnGlyph, btnIcon } from '../controller/controller-labels.js';
import { createOverlay } from '../controller/overlay-lifecycle.js';
import { currentPad } from '../controller/controller-read.js';
import { feedback } from '../feedback.js';
import { applyGameCollections, gameCollectionById, isGameCollectionId } from '../games-panel/games-panel-collections.js';
import { setSuppressLaunchersToast } from '../home/card-menu.js';
import { tr } from '../i18n/i18n.js';
import { openKeyboard } from '../keyboard/keyboard.js';
import { subviewHint } from '../settings/settings-subview-kit.js';
import { HOME_EDGE_KEYS, buttonStates, customSections, setCustomSections } from '../state.js';
import { showStatus } from '../toast.js';
import { $, ignoreError, rawHtml, safeHtml } from '../util.js';

const SB_ICON_GRID_COLS = 5;
const SB_SECTION_DELETE_ARM_MS = 3000;
// null | { id (null = new), kind: 'section' | 'collection', name, icon, page: 'form' | 'icon', focus, iconFocus }
export let secPopup = null;
// The armed Delete (`createArm`, made on first use).
let secArmObj = null;
const secArm = () => (secArmObj ||= createArm({ ms: SB_SECTION_DELETE_ARM_MS, onExpire: () => { if (secPopup) renderSectionPopup(); } }));

export const sectionPopup = createOverlay({
    elementId: 'sbSectionOverlay',
    // The opening ✕ / □ may still be held.
    enterStates: { cross: true, square: true },
    syncOnClose: () => ({ states: buttonStates, keys: HOME_EDGE_KEYS }),
    onOpen: (state) => { secPopup = state; renderSectionPopup(); },
    onClose: () => { clearSectionArm(); secPopup = null; },
});

function clearSectionArm() { secArm().clear(); }

// The default icon of a new one per content kind (a collection's = main's DEFAULT_COLLECTION_ICON).
const SB_KIND_ICONS = { section: 'star', collection: 'folder' };

// "＋ Custom section": a new, empty form — the keyboard opens right away for the name.
export function startSectionCreate() {
    sectionPopup.open({ id: null, kind: 'section', name: '', icon: SB_KIND_ICONS.section, page: 'form', focus: 0, iconFocus: 0 });
    editSectionName();
}

// □ on a user-made row: a section or a game collection.
export function openSectionManage(id) {
    const kind = isGameCollectionId(id) ? 'collection' : 'section';
    const item = kind === 'collection' ? gameCollectionById(id) : customSections.find((x) => x.id === id);
    if (!item) return;
    sectionPopup.open({ id, kind, name: item.name, icon: item.icon, page: 'form', focus: 0, iconFocus: 0 });
}

export function sectionFormRows() {
    const isNew = !(secPopup && secPopup.id);
    return ['name', ...(isNew ? ['kind'] : []), 'icon', 'save', ...(isNew ? [] : ['delete'])];
}

// ✕ on Content: Programs ↔ Games; a still untouched default icon follows the kind.
function toggleSectionKind() {
    const p = secPopup;
    const next = p.kind === 'collection' ? 'section' : 'collection';
    if (p.icon === SB_KIND_ICONS[p.kind]) p.icon = SB_KIND_ICONS[next];
    p.kind = next;
    renderSectionPopup();
}

export function renderSectionPopup() {
    if (!secPopup) return;
    const popup = secPopup;
    $('sbSectionTitle').textContent = popup.id ? tr('sidebar.sectionEditTitle') : tr('sidebar.sectionNewTitle');
    if (popup.page === 'icon') {
        const ids = Object.keys(SB_SECTION_ICONS);
        $('sbSectionContent').innerHTML = safeHtml`<div class="sb-icon-grid">${rawHtml(ids.map((id, i) =>
            safeHtml`<div class="sb-icon-cell${i === popup.iconFocus ? ' focused' : ''}${id === popup.icon ? ' chosen' : ''}">${rawHtml(SB_SECTION_ICONS[id])}</div>`,
        ).join(''))}</div>`;
        $('sbSectionHint').innerHTML = safeHtml`<span>▲▼◀▶ ${tr('hint.nav')}</span><span>${rawHtml(btnIcon('confirm'))} ${tr('hint.select')}</span>`
            + safeHtml`<span>${rawHtml(btnIcon('back'))} ${tr('hint.back')}</span>`;
        return;
    }
    const kindKey = popup.kind === 'collection' ? 'sidebar.sectionKindGames' : 'sidebar.sectionKindPrograms';
    const labels = {
        name: safeHtml`<span class="bt-name">${tr('sidebar.sectionName')}</span> <span class="bt-disamb">${popup.name || '—'}</span>`,
        kind: safeHtml`<span class="bt-name">${tr('sidebar.sectionKind')}</span> <span class="bt-disamb">${tr(kindKey)}</span>`,
        icon: safeHtml`<span class="bt-name">${tr('sidebar.sectionIcon')}</span> <span class="sb-section-icon-preview">${rawHtml(SB_SECTION_ICONS[popup.icon] || SB_SECTION_ICONS.star)}</span>`,
        save: safeHtml`<span class="bt-name">${tr(popup.id ? 'sidebar.sectionSave' : 'sidebar.sectionCreate')}</span>`,
        delete: safeHtml`<span class="bt-name">${secArm().isArmed('delete') ? tr('sv.powerConfirm', { confirm: btnGlyph('confirm') }) : tr('sidebar.sectionDelete')}</span>`,
    };
    $('sbSectionContent').innerHTML = sectionFormRows().map((r, i) => {
        const cls = ['settings-item'];
        if (i === popup.focus) cls.push('focused');
        if (r === 'delete' && secArm().isArmed('delete')) cls.push('armed');
        return safeHtml`<div class="${cls.join(' ')}">${rawHtml(labels[r])}</div>`;
    }).join('');
    $('sbSectionHint').innerHTML = subviewHint('hint.select');
}

// The keyboard closing the whole popup (a new section left nameless) hands the pad over: its ○ / Start / ✕ is still held, and without the
// home sync the next frame took it as a fresh press (the menu closed, the power menu opened).
function editSectionName() {
    openKeyboard({
        title: tr('sidebar.sectionName'), initial: secPopup ? secPopup.name : '', maxLength: 40, ownerStates: sectionPopup.states,
        onCancel: () => {
            // Cancelling the name of a brand-new, still nameless section drops the whole form.
            if (secPopup && !secPopup.id && !secPopup.name) { sectionPopup.close(currentPad()); return; }
            renderSectionPopup();
        },
        onConfirm: (txt) => {
            if (!secPopup) return;
            const name = String(txt).trim();
            if (name) secPopup.name = name;
            if (!secPopup.name && !secPopup.id) { sectionPopup.close(currentPad()); return; }
            secPopup.focus = sectionFormRows().indexOf(secPopup.id ? 'save' : 'kind');
            renderSectionPopup();
        },
    });
}

function saveSectionPopup(gp) {
    const popup = secPopup;
    if (!popup.name) { editSectionName(); return; }
    const payload = { id: popup.id || undefined, name: popup.name, icon: popup.icon };
    const collection = popup.kind === 'collection';
    (collection ? window.launcher.saveGameCollection(payload) : window.launcher.saveCustomSection(payload)).then((res) => {
        if (!res || !res.ok) { showStatus(tr('toast.sectionSaveFailed'), true); return; }
        if (collection) applyGameCollections(res.collections);
        else setCustomSections(res.sections);
        if (!popup.id && res.id) { sbState.section = res.id; sbState.menuOpen = false; }
        showStatus(tr(popup.id ? 'toast.sectionSaved' : 'toast.sectionCreated', { name: popup.name.toUpperCase() }));
        renderSidebar();
    }).catch(ignoreError);
    feedback('launch');
    sectionPopup.close(gp);
}

function deleteSectionPopup(gp) {
    const popup = secPopup;
    if (!secArm().isArmed('delete')) {
        secArm().arm('delete');
        feedback('nav');
        renderSectionPopup();
        return;
    }
    clearSectionArm();
    const { id, name } = popup;
    const collection = popup.kind === 'collection';
    // a section's launchers go back to their categories — main's `launchers-changed` push would toast "ORDER SAVED" before ours
    if (!collection) setSuppressLaunchersToast(true);
    (collection ? window.launcher.removeGameCollection(id) : window.launcher.removeCustomSection(id)).then((res) => {
        if (!res || !res.ok) { setSuppressLaunchersToast(false); showStatus(tr('toast.sectionSaveFailed'), true); return; }
        if (collection) applyGameCollections(res.collections);
        else setCustomSections(res.sections);
        showStatus(tr('toast.sectionDeleted', { name: name.toUpperCase() }));
        renderSidebar();
    }).catch(() => setSuppressLaunchersToast(false));
    feedback('launch');
    sectionPopup.close(gp);
}

export function handleSectionPopupInput(gp) {
    const popup = secPopup;
    if (!popup) return;
    const st = sectionPopup.states;
    if (popup.page === 'icon') {
        const n = Object.keys(SB_SECTION_ICONS).length;
        const step = (d) => { popup.iconFocus = Math.max(0, Math.min(n - 1, popup.iconFocus + d)); feedback('nav'); renderSectionPopup(); };
        edgeRepeat(st, 'left', gp.buttons[BTN.left]?.pressed, () => step(-1));
        edgeRepeat(st, 'right', gp.buttons[BTN.right]?.pressed, () => step(1));
        edgeRepeat(st, 'up', gp.buttons[BTN.up]?.pressed, () => step(-SB_ICON_GRID_COLS));
        edgeRepeat(st, 'down', gp.buttons[BTN.down]?.pressed, () => step(SB_ICON_GRID_COLS));
        edge(st, 'cross', gp.buttons[BTN.cross]?.pressed, () => {
            popup.icon = Object.keys(SB_SECTION_ICONS)[popup.iconFocus] || SB_KIND_ICONS[popup.kind];
            popup.page = 'form';
            popup.focus = sectionFormRows().indexOf('save');
            feedback('nav');
            renderSectionPopup();
        });
        edge(st, 'cancel', edgePressed(gp, 'cancel'), () => { popup.page = 'form'; feedback('back'); renderSectionPopup(); });
        return;
    }
    const rows = sectionFormRows();
    navList(gp, st, {
        count: rows.length,
        move: (d, repeated) => { popup.focus = stepIndex(popup.focus, d, rows.length, repeated); clearSectionArm(); renderSectionPopup(); },
        onSelect: () => {
            const r = rows[popup.focus];
            if (r === 'name') editSectionName();
            else if (r === 'kind') toggleSectionKind();
            else if (r === 'icon') {
                popup.page = 'icon';
                popup.iconFocus = Math.max(0, Object.keys(SB_SECTION_ICONS).indexOf(popup.icon));
                renderSectionPopup();
            } else if (r === 'save') saveSectionPopup(gp);
            else if (r === 'delete') deleteSectionPopup(gp);
        },
        onBack: () => sectionPopup.close(gp),
    });
}
