// The "+ Add launcher" wizard — ONE step-by-step flow for adding OUTSIDE the catalog:
//   source ─┬─ Installed application (flatpak + native .desktop, with icon; △ = filter) ─┐
//           ├─ Type a custom command (name → command → arguments) ───────────────────────┤
//           └─ Pick a program from a folder (dir browser → executable → name) ────────────┴─ preview
// Name, icon and accent color can be set on the preview. Adding is the `add-launcher` IPC — main's `checkLauncherPayload` gate decides, main
// copies the program's own icon (`iconFile`) into the launcher's icon folder. Its step views (title / hint / HTML per step):
// settings-launcher-add-views.js.

import { BTN, edge, edgeRepeat, navList, stepIndex, syncEdge } from '../controller/controller-edge.js';
import { CARD_ACCENT_PALETTE } from '../home/card-menu.js';
import { tr } from '../i18n/i18n.js';
import { openKeyboard } from '../keyboard.js';
import { LAUNCHER_CATEGORIES, customSections, launchers } from '../state.js';
import { showStatus } from '../toast.js';
import { $, FALLBACK_ICON, ignoreError } from '../util.js';
import { createDirBrowser } from './settings-dir-browse.js';
import { LAUNCHER_ADD_STEP_VIEWS } from './settings-launcher-add-views.js';

// A name → id slice (for the "custom-<slug>" / "flatpak-<appid-slug>" launcher ids).
export function customLauncherSlug(name) {
    return String(name).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'app';
}

// A unique `custom-<slug>[-N]` id next to the already added launchers.
export function customLauncherId(name, existing) {
    const taken = new Set((existing || []).map((l) => l.id));
    const base = `custom-${customLauncherSlug(name)}`;
    if (!taken.has(base)) return base;
    let n = 2;
    while (taken.has(`${base}-${n}`)) n++;
    return `${base}-${n}`;
}

// Case- and accent-insensitive filter key (for the △ filter of the installed-app list).
function addFilterKey(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// Filters the installed apps by name / appid / command (every word must match). Pure.
export function filterInstalledApps(apps, query) {
    const words = addFilterKey(query).split(/\s+/).filter(Boolean);
    if (!words.length) return apps;
    return apps.filter((a) => {
        const hay = addFilterKey(`${a.name} ${a.appId || ''} ${a.cmd || ''}`);
        return words.every((w) => hay.includes(w));
    });
}

// The wizard's output → the `add-launcher` payload. `existing` = the added launchers (id clash). Pure (the renderer test checks it).
export function launcherAddPayload(draft, existing) {
    const id = draft.kind === 'flatpak' && draft.appId
        ? `flatpak-${customLauncherSlug(draft.appId)}`
        : customLauncherId(draft.name, existing);
    const payload = {
        id, name: draft.name, hint: '', icon: draft.builtinIcon || '',
        cmd: draft.cmd, args: draft.args.slice(), custom: true,
    };
    if (!draft.builtinIcon && draft.useOwnIcon && draft.iconFile) payload.iconFile = draft.iconFile;
    if (draft.accent) payload.accent = draft.accent;
    if (draft.category) payload.category = draft.category; // null = the main-side default (catalog / `launcher`)
    return payload;
}

// The category choices of the preview step, in ◀▶ order: automatic (null) → the built-in ones → the user-made sections.
export function launcherAddCategoryChoices(builtins, sections) {
    return [null, ...builtins, ...(Array.isArray(sections) ? sections.map((x) => x.id) : [])];
}

export const LAUNCHER_ADD_SOURCES = ['apps', 'typed', 'browse'];
// source → [label, note] i18n keys
export const LAUNCHER_ADD_SOURCE_KEYS = {
    apps: ['sv.addSrcApps', 'sv.addSrcAppsNote'],
    typed: ['sv.addSrcTyped', 'sv.addSrcTypedNote'],
    browse: ['sv.addSrcBrowse', 'sv.addSrcBrowseNote'],
};
export const LAUNCHER_ADD_PREVIEW_ROWS = ['add', 'name', 'icon', 'category', 'accent'];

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

    const browser = createDirBrowser({
        viewId: 'launchers', ui, isActive, scroll,
        onPick: (dir) => { findExecutables(dir).catch(ignoreError); },
        onClose: (gp) => { toSource(gp); },
    });


    function open(opts) {
        presetCategory = (opts && opts.category) || null;
        buttonStates = { cross: true };
        st = { step: 'source', focus: 0 };
        render();
    }

    function close(gp) {
        st = null;
        browser.reset();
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
        const draft = { kind: 'custom', name: '', cmd: '', args: [], iconFile: null, useOwnIcon: false, builtinIcon: '', accent: null, back: 'source' };
        const cancel = () => { if (isActive()) toSource(null); };
        const askArgs = () => openKeyboard({
            title: tr('sv.customArgsTitle'), initial: draft.args.join(' '), maxLength: 400, ownerStates: buttonStates,
            onCancel: cancel,
            onConfirm: (txt) => { draft.args = String(txt).split(/\s+/).filter(Boolean); toPreview(draft); },
        });
        const askCmd = () => openKeyboard({
            title: tr('sv.customCmdTitle'), initial: draft.cmd, maxLength: 200, ownerStates: buttonStates,
            onCancel: cancel,
            onConfirm: (txt) => {
                const cmd = String(txt).trim();
                if (!cmd) { showStatus(tr('sv.customCmdRequired'), true); cancel(); return; }
                draft.cmd = cmd;
                askArgs();
            },
        });
        openKeyboard({
            title: tr('sv.customNameTitle'), initial: '', maxLength: 60, ownerStates: buttonStates,
            onCancel: cancel,
            onConfirm: (txt) => {
                const name = String(txt).trim();
                if (!name) { showStatus(tr('sv.customNameRequired'), true); cancel(); return; }
                draft.name = name;
                askCmd();
            },
        });
    }

    function openBrowse() {
        st = { step: 'browse' };
        browser.open(null);
    }

    async function findExecutables(dir) {
        const res = await window.launcher.findLauncherExecutables({ dir }).catch(() => null);
        if (!isActive() || !st || st.step !== 'browse') return;
        const items = (res && res.ok && Array.isArray(res.items)) ? res.items : [];
        if (!items.length) {
            showStatus(tr('sv.addExecNone'), true);
            return;
        }
        browser.reset();
        buttonStates = { cross: true };
        st = { step: 'exec', dir, items, focus: 0 };
        render();
    }

    function pickExecutable(it) {
        const base = it.name.split('/').pop() || it.name;
        const guess = base.replace(/\.appimage$/i, '').replace(/[-_.]?(x86_64|amd64|linux|v?\d[\w.]*)$/ig, '').replace(/[-_]+/g, ' ').trim() || base;
        const dir = st.dir;
        openKeyboard({
            title: tr('sv.customNameTitle'), initial: guess, maxLength: 60, ownerStates: buttonStates,
            onCancel: () => { if (isActive()) render(); },
            onConfirm: (txt) => {
                const name = String(txt).trim() || guess;
                toPreview({
                    kind: 'custom', name, cmd: it.path, args: [], iconFile: null, useOwnIcon: false,
                    builtinIcon: '', accent: null, back: 'exec', dir, items: st.items, execFocus: st.focus,
                });
            },
        });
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
        else if (d.back === 'exec') st = { step: 'exec', dir: d.dir, items: d.items, focus: d.execFocus };
        else { toSource(gp); return; }
        if (gp) syncEdge(buttonStates, gp, ['cross', 'cancel']);
        render();
    }

    async function openIconPick() {
        const icons = await window.launcher.listIcons().catch(() => []);
        if (!isActive() || !st || st.step !== 'preview') return;
        const d = st.draft;
        /** @type {Array<{ type: string, path?: string }>} */
        const rows = [
            ...(d.iconFile ? [{ type: 'own' }] : []),
            { type: 'none' },
            ...(Array.isArray(icons) ? icons : []).map((p) => ({ type: 'builtin', path: p })),
        ];
        const cur = d.builtinIcon
            ? rows.findIndex((r) => r.path === d.builtinIcon)
            : rows.findIndex((r) => r.type === (d.useOwnIcon ? 'own' : 'none'));
        st = { step: 'icon', draft: d, rows, focus: Math.max(0, cur) };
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
        const list = launcherAddCategoryChoices(LAUNCHER_CATEGORIES, customSections);
        const d = st.draft;
        const idx = Math.max(0, list.indexOf(d.category || null));
        d.category = list[(idx + dir + list.length) % list.length];
        render();
    }

    function categoryLabel(id) {
        if (!id) return tr('sv.addCategoryAuto');
        if (LAUNCHER_CATEGORIES.includes(id)) return tr(`category.${id}`);
        const sec = customSections.find((x) => x.id === id);
        return sec ? sec.name : tr('sv.addCategoryAuto');
    }

    function cycleAccent(dir) {
        const pal = CARD_ACCENT_PALETTE;
        const d = st.draft;
        const idx = Math.max(0, pal.findIndex((c) => (c.hex || null) === (d.accent || null)));
        d.accent = pal[(idx + dir + pal.length) % pal.length].hex || null;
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
        if (st.step === 'browse') { browser.render(); return; }
        const view = LAUNCHER_ADD_STEP_VIEWS[st.step];
        if (!view) return;
        const out = view(st, { shownApps, categoryLabel });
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

    function listNav(gp, count, onSelect, onBack) {
        navList(gp, buttonStates, {
            count,
            move: (d, repeated) => { st.focus = stepIndex(st.focus, d, count, repeated); render(); },
            onSelect, onBack,
        });
    }

    function handle(gp) {
        if (!st) return;
        const step = st.step;
        if (step === 'browse') { browser.handle(gp); return; }
        if (step === 'source') {
            listNav(gp, LAUNCHER_ADD_SOURCES.length, () => {
                const src = LAUNCHER_ADD_SOURCES[st.focus];
                if (src === 'apps') openApps().catch(ignoreError);
                else if (src === 'typed') askTyped();
                else openBrowse();
            }, () => close(gp));
        } else if (step === 'apps') {
            const list = shownApps();
            listNav(gp, list.length, () => { const a = list[st.focus]; if (a) pickApp(a); }, () => {
                if (st.filter) { st.filter = ''; st.focus = 0; render(); return; }
                toSource(gp);
            });
            if (st && st.step === 'apps' && st.apps) edge(buttonStates, 'triangle', gp.buttons[BTN.triangle]?.pressed, () => openFilter());
        } else if (step === 'exec') {
            listNav(gp, st.items.length, () => { const it = st.items[st.focus]; if (it) pickExecutable(it); }, () => {
                const dir = st.dir;
                st = { step: 'browse' };
                browser.open(dir);
            });
        } else if (step === 'icon') {
            listNav(gp, st.rows.length, () => pickIcon(st.rows[st.focus]), () => toPreview(st.draft));
        } else if (step === 'preview') {
            listNav(gp, LAUNCHER_ADD_PREVIEW_ROWS.length, () => {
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
        reset: () => { st = null; browser.reset(); },
        // Only for the renderer-smoke test: draws one step directly (without IPC).
        _show: (state) => { st = state; render(); },
    };
}
