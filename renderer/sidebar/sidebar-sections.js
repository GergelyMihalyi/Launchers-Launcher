// The sidebar layout's user-made menu rows ("＋ Custom section" + □ on such a row): one popup (#sbSectionOverlay, index.html) with a small
// form — Name (on-screen keyboard), for a new one Content (Programs = a launcher section / Games = a game collection), Icon ▸ (a grid of
// SB_SECTION_ICONS), Create / Save, and for an existing one Delete (armed: the first ✕ arms, the second deletes; a section's launchers go
// back to their default category — main side; a collection only drops its list). A section is saved over `save-custom-section` /
// `remove-custom-section` (the `custom-sections-changed` push redraws the menu), a collection over `save-game-collection` /
// `remove-game-collection` (games-panel-collections.js `applyGameCollections`). Programs are put into a section with the launcher
// settings' "Category ▸" row (card-menu.js), games into a collection in their details (□ → Collections). Background: docs/dev/renderer/sidebar.md

import { SB_SECTION_ICONS, sbState } from './sidebar-menu.js';
import { renderSidebar } from './sidebar-render.js';
import { BTN, edge, edgePressed, edgeRepeat, navList, stepIndex } from '../controller/controller-edge.js';
import { btnGlyph, btnIcon } from '../controller/controller-labels.js';
import { feedback } from '../feedback.js';
import { applyGameCollections, gameCollectionById, isGameCollectionId } from '../games-panel/games-panel-collections.js';
import { tr } from '../i18n/i18n.js';
import { openKeyboard } from '../keyboard.js';
import { subviewHint } from '../settings/settings-subview-kit.js';
import { HOME_EDGE_KEYS, buttonStates, customSections, setCustomSections } from '../state.js';
import { showStatus } from '../toast.js';
import { $, createOverlay, esc, ignoreError, rawHtml, safeHtml } from '../util.js';

const SB_ICON_GRID_COLS = 5;
const SB_SECTION_DELETE_ARM_MS = 3000;
// null | { id (null = new), kind: 'section' | 'collection', name, icon, page: 'form' | 'icon', focus, iconFocus, armed }
export let secPopup = null;
let secArmTimer = null;

export const sectionPopup = createOverlay({
    elementId: 'sbSectionOverlay',
    // The opening ✕ / □ may still be held.
    enterStates: { cross: true, square: true },
    syncOnClose: () => ({ states: buttonStates, keys: HOME_EDGE_KEYS }),
    onOpen: (state) => { secPopup = state; renderSectionPopup(); },
    onClose: () => { clearSectionArm(); secPopup = null; },
});

function clearSectionArm() {
    if (secArmTimer) { clearTimeout(secArmTimer); secArmTimer = null; }
    if (secPopup) secPopup.armed = false;
}

// The default icon of a new one per content kind (a collection's = main's DEFAULT_COLLECTION_ICON).
const SB_KIND_ICONS = { section: 'star', collection: 'folder' };

// "＋ Custom section": a new, empty form — the keyboard opens right away for the name.
export function startSectionCreate() {
    sectionPopup.open({ id: null, kind: 'section', name: '', icon: SB_KIND_ICONS.section, page: 'form', focus: 0, iconFocus: 0, armed: false });
    editSectionName();
}

// □ on a user-made row: a section or a game collection.
export function openSectionManage(id) {
    const kind = isGameCollectionId(id) ? 'collection' : 'section';
    const item = kind === 'collection' ? gameCollectionById(id) : customSections.find((x) => x.id === id);
    if (!item) return;
    sectionPopup.open({ id, kind, name: item.name, icon: item.icon, page: 'form', focus: 0, iconFocus: 0, armed: false });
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
    const p = secPopup;
    $('sbSectionTitle').textContent = p.id ? tr('sidebar.sectionEditTitle') : tr('sidebar.sectionNewTitle');
    if (p.page === 'icon') {
        const ids = Object.keys(SB_SECTION_ICONS);
        $('sbSectionContent').innerHTML = `<div class="sb-icon-grid">${ids.map((id, i) =>
            `<div class="sb-icon-cell${i === p.iconFocus ? ' focused' : ''}${id === p.icon ? ' chosen' : ''}">${SB_SECTION_ICONS[id]}</div>`,
        ).join('')}</div>`;
        $('sbSectionHint').innerHTML = `<span>▲▼◀▶ ${esc(tr('hint.nav'))}</span><span>${btnIcon('confirm')} ${esc(tr('hint.select'))}</span>`
            + `<span>${btnIcon('back')} ${esc(tr('hint.back'))}</span>`;
        return;
    }
    const labels = {
        name: safeHtml`<span class="bt-name">${tr('sidebar.sectionName')}</span> <span class="bt-disamb">${p.name || '—'}</span>`,
        kind: safeHtml`<span class="bt-name">${tr('sidebar.sectionKind')}</span> <span class="bt-disamb">${tr(p.kind === 'collection' ? 'sidebar.sectionKindGames' : 'sidebar.sectionKindPrograms')}</span>`,
        icon: safeHtml`<span class="bt-name">${tr('sidebar.sectionIcon')}</span> <span class="sb-section-icon-preview">${rawHtml(SB_SECTION_ICONS[p.icon] || SB_SECTION_ICONS.star)}</span>`,
        save: safeHtml`<span class="bt-name">${tr(p.id ? 'sidebar.sectionSave' : 'sidebar.sectionCreate')}</span>`,
        delete: safeHtml`<span class="bt-name">${p.armed ? tr('sv.powerConfirm', { confirm: btnGlyph('confirm') }) : tr('sidebar.sectionDelete')}</span>`,
    };
    $('sbSectionContent').innerHTML = sectionFormRows().map((r, i) => {
        const cls = ['settings-item'];
        if (i === p.focus) cls.push('focused');
        if (r === 'delete' && p.armed) cls.push('armed');
        return `<div class="${cls.join(' ')}">${labels[r]}</div>`;
    }).join('');
    $('sbSectionHint').innerHTML = subviewHint('hint.select');
}

function editSectionName() {
    openKeyboard({
        title: tr('sidebar.sectionName'), initial: secPopup ? secPopup.name : '', maxLength: 40, ownerStates: sectionPopup.states,
        onCancel: () => {
            // Cancelling the name of a brand-new, still nameless section drops the whole form.
            if (secPopup && !secPopup.id && !secPopup.name) { sectionPopup.close(null); return; }
            renderSectionPopup();
        },
        onConfirm: (txt) => {
            if (!secPopup) return;
            const name = String(txt).trim();
            if (name) secPopup.name = name;
            if (!secPopup.name && !secPopup.id) { sectionPopup.close(null); return; }
            secPopup.focus = sectionFormRows().indexOf(secPopup.id ? 'save' : 'kind');
            renderSectionPopup();
        },
    });
}

function saveSectionPopup(gp) {
    const p = secPopup;
    if (!p.name) { editSectionName(); return; }
    const payload = { id: p.id || undefined, name: p.name, icon: p.icon };
    const collection = p.kind === 'collection';
    (collection ? window.launcher.saveGameCollection(payload) : window.launcher.saveCustomSection(payload)).then((res) => {
        if (!res || !res.ok) { showStatus(tr('toast.sectionSaveFailed'), true); return; }
        if (collection) applyGameCollections(res.collections);
        else setCustomSections(res.sections);
        if (!p.id && res.id) { sbState.section = res.id; sbState.menuOpen = false; }
        showStatus(tr(p.id ? 'toast.sectionSaved' : 'toast.sectionCreated', { name: p.name.toUpperCase() }));
        renderSidebar();
    }).catch(ignoreError);
    feedback('launch');
    sectionPopup.close(gp);
}

function deleteSectionPopup(gp) {
    const p = secPopup;
    if (!p.armed) {
        p.armed = true;
        feedback('nav');
        renderSectionPopup();
        secArmTimer = setTimeout(() => { secArmTimer = null; if (secPopup) { secPopup.armed = false; renderSectionPopup(); } }, SB_SECTION_DELETE_ARM_MS);
        return;
    }
    const { id, name } = p;
    const collection = p.kind === 'collection';
    (collection ? window.launcher.removeGameCollection(id) : window.launcher.removeCustomSection(id)).then((res) => {
        if (!res || !res.ok) { showStatus(tr('toast.sectionSaveFailed'), true); return; }
        if (collection) applyGameCollections(res.collections);
        else setCustomSections(res.sections);
        showStatus(tr('toast.sectionDeleted', { name: name.toUpperCase() }));
        renderSidebar();
    }).catch(ignoreError);
    feedback('launch');
    sectionPopup.close(gp);
}

export function handleSectionPopupInput(gp) {
    const p = secPopup;
    if (!p) return;
    const st = sectionPopup.states;
    if (p.page === 'icon') {
        const n = Object.keys(SB_SECTION_ICONS).length;
        const step = (d) => { p.iconFocus = Math.max(0, Math.min(n - 1, p.iconFocus + d)); feedback('nav'); renderSectionPopup(); };
        edgeRepeat(st, 'left', gp.buttons[BTN.left]?.pressed, () => step(-1));
        edgeRepeat(st, 'right', gp.buttons[BTN.right]?.pressed, () => step(1));
        edgeRepeat(st, 'up', gp.buttons[BTN.up]?.pressed, () => step(-SB_ICON_GRID_COLS));
        edgeRepeat(st, 'down', gp.buttons[BTN.down]?.pressed, () => step(SB_ICON_GRID_COLS));
        edge(st, 'cross', gp.buttons[BTN.cross]?.pressed, () => {
            p.icon = Object.keys(SB_SECTION_ICONS)[p.iconFocus] || SB_KIND_ICONS[p.kind];
            p.page = 'form';
            p.focus = sectionFormRows().indexOf('save');
            feedback('nav');
            renderSectionPopup();
        });
        edge(st, 'cancel', edgePressed(gp, 'cancel'), () => { p.page = 'form'; feedback('back'); renderSectionPopup(); });
        return;
    }
    const rows = sectionFormRows();
    navList(gp, st, {
        count: rows.length,
        move: (d, repeated) => { p.focus = stepIndex(p.focus, d, rows.length, repeated); clearSectionArm(); renderSectionPopup(); },
        onSelect: () => {
            const r = rows[p.focus];
            if (r === 'name') editSectionName();
            else if (r === 'kind') toggleSectionKind();
            else if (r === 'icon') {
                p.page = 'icon';
                p.iconFocus = Math.max(0, Object.keys(SB_SECTION_ICONS).indexOf(p.icon));
                renderSectionPopup();
            } else if (r === 'save') saveSectionPopup(gp);
            else if (r === 'delete') deleteSectionPopup(gp);
        },
        onBack: () => sectionPopup.close(gp),
    });
}
