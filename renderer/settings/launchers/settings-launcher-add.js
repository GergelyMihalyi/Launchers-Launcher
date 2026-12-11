// The "+ Add launcher" wizard — ONE step-by-step flow for adding OUTSIDE the catalog:
//   source ─┬─ Installed application (flatpak + native .desktop, with icon; △ = filter) ─┐
//           ├─ Type a custom command (name → command → arguments) ───────────────────────┤
//           └─ Pick a program from a folder (dir browser → executable → name) ────────────┴─ preview
// Name, icon and accent color can be set on the preview. Adding is the `add-launcher` IPC — main's `checkLauncherPayload` gate decides, main
// copies the program's own icon (`iconFile`) into the launcher's icon folder. Its step views (title / hint / HTML per step):
// settings-launcher-add-views.js; its pure rules (id, filter, payload, step tables): settings-launcher-add-rules.js; the typed-command
// source: settings-launcher-add-typed.js; the folder source (dir browser → program): settings-launcher-add-folder.js.

import { BTN, edge, edgeRepeat, navList, stepIndex, syncEdge } from '../../controller/controller-edge.js';
import { CARD_ACCENT_PALETTE } from '../../home/card-menu-pick-pages.js';
import { tr } from '../../i18n/i18n.js';
import { openKeyboard } from '../../keyboard/keyboard.js';
import { LAUNCHER_CATEGORIES, customSections, launchers } from '../../state.js';
import { showStatus } from '../../toast.js';
import { $, FALLBACK_ICON, ignoreError } from '../../util.js';
import { moveFocusedRow } from '../settings-subview-kit.js';
import { createLauncherAddFolderSource } from './settings-launcher-add-folder.js';
import {
    LAUNCHER_ADD_PREVIEW_ROWS, LAUNCHER_ADD_SOURCES, cycleChoice, filterInstalledApps, launcherAddCategoryChoices, launcherAddIconRows,
    launcherAddPayload,
} from './settings-launcher-add-rules.js';
import { askTypedLauncher } from './settings-launcher-add-typed.js';
import { LAUNCHER_ADD_STEP_VIEWS } from './settings-launcher-add-views.js';

/**
 * @param {Object} o
 * @param {() => boolean} o.isActive is the Launchers subview still open
 * @param {() => void} o.scroll scrolls the focused row into view
 * @param {(gp: any) => void} o.onClose the wizard closed (○ on the source step / successful add)
 */
export function createLauncherAddFlow({ isActive, scroll, onClose }) {
    const ui = { content: 'settingsContent', title: 'settingsPanelTitle', hint: 'settingsPanelHint' };
    /** @type {null | Record<string, any>} */
    let st = null;
    let buttonStates = {};
    let presetCategory = null; // the sidebar "＋" tile's section (open({ category }))

    const folder = createLauncherAddFolderSource({
        ui, isActive, scroll, states: () => buttonStates, armEntry: () => { buttonStates = { cross: true }; },
        draw: drawStep, listNav, onBack: (gp) => toSource(gp), onPicked: toPreview,
    });

    function open(opts) {
        presetCategory = (opts && opts.category) || null;
        buttonStates = { cross: true };
        st = { step: 'source', focus: 0 };
        render();
    }

    function close(gp) {
        st = null;
        folder.reset();
        onClose(gp);
    }

    function toSource(gp) {
        st = { step: 'source', focus: st && st.step === 'source' ? st.focus : 0 };
        if (gp) syncEdge(buttonStates, gp, ['cross', 'cancel']);
        render();
    }

    // --- steps ---

    async function openApps() {
        st = { step: 'apps', apps: null, filter: '', focus: 0 };
        render();
        const res = await window.launcher.listInstalledApps().catch(() => null);
        if (!isActive() || !st || st.step !== 'apps') return;
        st.apps = (res && res.ok && Array.isArray(res.items)) ? res.items : [];
        st.failed = !(res && res.ok);
        render();
    }

    function shownApps() {
        return st && st.apps ? filterInstalledApps(st.apps, st.filter) : [];
    }

    function openFilter() {
        const prev = st;
        const before = prev.filter;
        openKeyboard({
            title: tr('sv.addFilterTitle'), initial: prev.filter, maxLength: 60, ownerStates: buttonStates,
            layout: 'compact', dock: 'bottom', live: true,
            onChange: (txt) => { if (st === prev) { st.filter = txt; st.focus = 0; render(); } },
            // ○ = undo the live filtering (the filter from before opening the keyboard stays)
            onCancel: () => { if (st === prev) { st.filter = before; st.focus = 0; render(); } },
            onConfirm: (txt) => { if (st === prev) { st.filter = String(txt); st.focus = 0; render(); } },
        });
    }

    function pickApp(app) {
        toPreview({
            kind: app.kind, appId: app.appId || null, name: app.name, cmd: app.cmd, args: app.args || [],
            iconFile: app.icon || null, useOwnIcon: !!app.icon, builtinIcon: '', accent: null,
            back: 'apps', apps: st.apps, filter: st.filter, appsFocus: st.focus,
        });
    }

    function askTyped() {
        askTypedLauncher({ states: () => buttonStates, onCancel: () => { if (isActive()) toSource(null); }, onDone: toPreview });
    }

    function openFolder() {
        st = { step: 'folder' };
        folder.open(null);
    }

    function toPreview(draft) {
        if (draft.category === undefined) draft.category = presetCategory;
        buttonStates = { ...buttonStates, cross: true };
        st = { step: 'preview', draft, focus: 0 };
        render();
    }

    function backFromPreview(gp) {
        const d = st.draft;
        if (d.back === 'apps') st = { step: 'apps', apps: d.apps, filter: d.filter, focus: d.appsFocus };
        else if (d.back === 'folder') { st = { step: 'folder' }; folder.reopen(d.folder); }
        else { toSource(gp); return; }
        if (gp) syncEdge(buttonStates, gp, ['cross', 'cancel']);
        render();
    }

    async function openIconPick() {
        const icons = await window.launcher.listIcons().catch(() => []);
        if (!isActive() || !st || st.step !== 'preview') return;
        const d = st.draft;
        const { rows, focus } = launcherAddIconRows(d, icons);
        st = { step: 'icon', draft: d, rows, focus };
        render();
    }

    function pickIcon(row) {
        const d = st.draft;
        d.builtinIcon = row.type === 'builtin' ? row.path : '';
        d.useOwnIcon = row.type === 'own';
        toPreview(d);
    }

    function renameDraft() {
        const d = st.draft;
        openKeyboard({
            title: tr('sv.customNameTitle'), initial: d.name, maxLength: 60, ownerStates: buttonStates,
            onCancel: () => { if (isActive()) render(); },
            onConfirm: (txt) => { const name = String(txt).trim(); if (name) d.name = name; if (isActive()) render(); },
        });
    }

    function cycleCategory(dir) {
        st.draft.category = cycleChoice(launcherAddCategoryChoices(LAUNCHER_CATEGORIES, customSections), st.draft.category || null, dir);
        render();
    }

    function cycleAccent(dir) {
        st.draft.accent = cycleChoice(CARD_ACCENT_PALETTE.map((c) => c.hex || null), st.draft.accent || null, dir);
        render();
    }

    function commit(gp) {
        const d = st.draft;
        const payload = launcherAddPayload(d, launchers);
        window.launcher.addLauncher(payload);
        showStatus(tr('sv.customAdded', { name: d.name.toUpperCase() }));
        close(gp);
    }

    // --- drawing (the step views: settings-launcher-add-views.js) ---

    function render() {
        if (!st || !isActive()) return;
        if (st.step === 'folder') folder.render();
        else drawStep(st);
    }

    /** @param {Record<string, any>} state a step's state (the wizard's own, or the folder source's program list) */
    function drawStep(state) {
        const view = LAUNCHER_ADD_STEP_VIEWS[state.step];
        if (!view || !isActive()) return;
        const out = view(state, { shownApps });
        $(ui.title).textContent = out.title;
        $(ui.hint).innerHTML = out.hint;
        const content = $(ui.content);
        content.innerHTML = out.html;
        // A broken / missing icon file → the shared `FALLBACK_ICON` (no broken-image sign).
        content.querySelectorAll('img[data-icon-fallback]').forEach((el) => {
            const img = /** @type {HTMLImageElement} */ (el);
            img.addEventListener('error', () => { img.src = FALLBACK_ICON; }, { once: true });
        });
        scroll();
    }

    // --- input ---

    // ▲▼ only moves the `.focused` class (a step view depends on the focus through it alone) — the Apps step's ~200 icon rows were rebuilt
    // on every step.
    function listNav(gp, state, count, onSelect, onBack) {
        navList(gp, buttonStates, {
            count,
            move: (d, repeated) => {
                const prev = state.focus;
                state.focus = stepIndex(state.focus, d, count, repeated);
                if (state.focus !== prev && !moveFocusedRow(prev, state.focus, count, ui.content)) render();
            },
            onSelect, onBack,
        });
    }

    function handle(gp) {
        if (!st) return;
        const step = st.step;
        if (step === 'folder') { folder.handle(gp); return; }
        if (step === 'source') {
            listNav(gp, st, LAUNCHER_ADD_SOURCES.length, () => {
                const src = LAUNCHER_ADD_SOURCES[st.focus];
                if (src === 'apps') openApps().catch(ignoreError);
                else if (src === 'typed') askTyped();
                else openFolder();
            }, () => close(gp));
        } else if (step === 'apps') {
            const list = shownApps();
            listNav(gp, st, list.length, () => { const a = list[st.focus]; if (a) pickApp(a); }, () => {
                if (st.filter) { st.filter = ''; st.focus = 0; render(); return; }
                toSource(gp);
            });
            if (st && st.step === 'apps' && st.apps) edge(buttonStates, 'triangle', gp.buttons[BTN.triangle]?.pressed, () => openFilter());
        } else if (step === 'icon') {
            listNav(gp, st, st.rows.length, () => pickIcon(st.rows[st.focus]), () => toPreview(st.draft));
        } else if (step === 'preview') {
            listNav(gp, st, LAUNCHER_ADD_PREVIEW_ROWS.length, () => {
                const r = LAUNCHER_ADD_PREVIEW_ROWS[st.focus];
                if (r === 'add') commit(gp);
                else if (r === 'name') renameDraft();
                else if (r === 'icon') openIconPick().catch(ignoreError);
                else if (r === 'category') cycleCategory(1);
                else cycleAccent(1);
            }, () => backFromPreview(gp));
            const cur = st && st.step === 'preview' ? LAUNCHER_ADD_PREVIEW_ROWS[st.focus] : null;
            if (cur === 'accent' || cur === 'category') {
                const cycle = cur === 'accent' ? cycleAccent : cycleCategory;
                edgeRepeat(buttonStates, 'left', gp.buttons[BTN.left]?.pressed, () => cycle(-1));
                edgeRepeat(buttonStates, 'right', gp.buttons[BTN.right]?.pressed, () => cycle(1));
            }
        }
    }

    return {
        open, handle, render,
        isOpen: () => !!st,
        reset: () => { st = null; folder.reset(); },
        // Only for the renderer-smoke test: draws one step directly (without IPC).
        _show: (state) => { st = state; render(); },
    };
}
