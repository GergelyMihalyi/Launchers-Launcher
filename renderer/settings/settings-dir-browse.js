// Controller-driven folder browser for the Settings subviews — a SHARED factory (melonDS ROM folders, backup target folder, manual launcher
// folder). The `browse-dir` IPC (lib/dir-browse.js) lists the host filesystem from home. Rows: "✓ choose this folder" / ".. up" /
// subfolders / "⌨ Manual entry..." (on-screen keyboard). Draws into the calling subview's `#settingsContent`, with its own edge state; on
// close the caller's `onClose(gp)` syncs. A listing (a sleeping NAS waits for the probe's timeout) is one request: the browser counts as
// open while it is out (only ○ acts — it cancels), and an answer superseded by a newer listing / `reset()` / `close()` is dropped.
// Background: docs/dev/renderer/settings.md#directory-browser-and-manual-launcher-path

import { edge, edgePressed, navList, stepIndex, syncEdge } from '../controller/controller-edge.js';
import { feedback } from '../feedback.js';
import { currentTag, tr } from '../i18n/i18n.js';
import { openKeyboard } from '../keyboard/keyboard.js';
import { showStatus } from '../toast.js';
import { $, emptyState, ignoreError, loadingBlock, safeHtml, rawHtml } from '../util.js';
import { scrollSettingsFocusIntoView, subviewHint } from './settings-subview-kit.js';
import { settingsView } from './settings.js';

/**
 * @param {Object} o
 * @param {string} o.viewId the calling subview's id (to drop a stale async response)
 * @param {(path: string) => boolean} [o.isPicked] is the folder already chosen (badge)
 * @param {string} [o.pickedTagKey] i18n key of the badge (default: "(ADDED)")
 * @param {(path: string) => void} o.onPick the choice (the caller decides whether to close: `close()`)
 * @param {(gp: any) => void} o.onClose the browser closed (○/PS or `close()`)
 * @param {{ content: string, title: string, hint: string }} [o.ui] DOM ids for drawing (default: the Settings panel — the wizard
 *   passes its own `#setup*` elements)
 * @param {() => boolean} [o.isActive] is the calling view still open (default: `settingsView === viewId`)
 * @param {() => void} [o.scroll] scrolls the focused row into view (default: `scrollSettingsFocusIntoView`)
 */
export function createDirBrowser({
    viewId, isPicked = () => false, pickedTagKey = 'sv.tagAdded', onPick, onClose,
    ui = { content: 'settingsContent', title: 'settingsPanelTitle', hint: 'settingsPanelHint' },
    isActive = () => settingsView === viewId,
    scroll = () => scrollSettingsFocusIntoView(),
}) {
    /** @type {null | { path: string, parent: string|null, dirs: Array<{name: string, path: string}>, focus: number, buttonStates: Object }} */
    let st = null;
    let loadSeq = 0; // bumped by every listing, reset() and close(): an answer with an older number is dropped
    /** @type {null | Record<string, boolean>} the edge state of the listing still out (then that of its rows) */
    let pending = null;

    function rows() {
        const out = [{ type: 'select' }];
        if (st.parent) out.push({ type: 'up' });
        for (const d of st.dirs) out.push({ type: 'dir', name: d.name, path: d.path });
        out.push({ type: 'manual' });
        return out;
    }

    // Fire-and-forget at every call site: a throw while drawing is swallowed here, never the fatal overlay.
    /** @param {string|null} targetPath */
    function open(targetPath) {
        load(targetPath).catch(ignoreError);
    }

    /** @param {string|null} targetPath */
    async function load(targetPath) {
        const seq = ++loadSeq;
        // The ✕ that opened it, or the ○ that came back to it from a caller's list, may still be held.
        const buttonStates = { cross: true, cancel: true };
        pending = buttonStates;
        $(ui.title).textContent = tr('sv.browseDirTitle');
        $(ui.hint).innerHTML = subviewHint('hint.select');
        $(ui.content).innerHTML = loadingBlock();
        const res = await window.launcher.browseDir(targetPath || null).catch(() => null);
        if (seq !== loadSeq) return; // a newer listing / reset / close meanwhile
        pending = null;
        if (!isActive()) return; // left the subview meanwhile
        st = (!res || !res.ok)
            ? { path: (res && res.path) || targetPath || '', parent: null, dirs: [], focus: 0, buttonStates }
            : { path: res.path, parent: res.parent, dirs: res.dirs, focus: 0, buttonStates };
        render();
    }

    function render() {
        if (!st || pending) return; // a listing out keeps its loader
        const list = rows();
        if (st.focus >= list.length) st.focus = list.length - 1;
        $(ui.title).textContent = st.path || tr('sv.browseDirTitle');
        const picked = isPicked(st.path);
        let html = list.map((row, i) => {
            const focused = i === st.focus ? ' focused' : '';
            if (row.type === 'select') {
                const tag = picked ? ` ${currentTag(tr(pickedTagKey))}` : '';
                return safeHtml`<div class="settings-item${focused}"><span class="bt-name">✓ ${tr('sv.browseSelectHere')}</span>${rawHtml(tag)}</div>`;
            }
            if (row.type === 'up') {
                return safeHtml`<div class="settings-item${focused}"><span class="bt-name">.. (${tr('sv.browseUp')})</span></div>`;
            }
            if (row.type === 'manual') {
                return safeHtml`<div class="settings-item${focused}"><span class="bt-name">⌨ ${tr('sv.browseManualEntry')}</span></div>`;
            }
            return safeHtml`<div class="settings-item${focused}"><span class="bt-name">📁 ${row.name}</span></div>`;
        }).join('');
        if (!st.dirs.length) html += emptyState(tr('sv.browseNoSubdirs'));
        $(ui.content).innerHTML = html;
        scroll();
    }

    function forget() {
        loadSeq++;
        pending = null;
        st = null;
    }

    function close(gp) {
        if (!st && !pending) return;
        forget();
        onClose(gp);
    }

    function manualEntry() {
        openKeyboard({
            title: tr('sv.browseManualTitle'),
            initial: st.path,
            maxLength: 300,
            ownerStates: st.buttonStates,
            onCancel: () => { },
            onConfirm: async (txt) => {
                const p = String(txt).trim();
                if (!p || !st) return;
                const res = await window.launcher.browseDir(p).catch(() => null);
                if (!isActive() || !st) return;
                if (!res || !res.ok) { showStatus(tr('sv.romDirInvalid'), true); render(); return; }
                onPick(res.path);
                render();
            },
        });
    }

    function select() {
        const row = rows()[st.focus];
        if (!row) return;
        if (row.type === 'select') { if (st.path) onPick(st.path); render(); return; }
        if (row.type === 'up') { open(st.parent); return; }
        if (row.type === 'manual') { manualEntry(); return; }
        open(row.path);
    }

    function handle(gp) {
        if (pending) {
            // the listing has not arrived yet (it comes from a process with a timeout — a sleeping NAS waits): ○ cancels the browser
            const states = pending;
            syncEdge(states, gp, ['cross', 'up', 'down']);
            edge(states, 'cancel', edgePressed(gp, 'cancel'), () => { close(gp); feedback('back'); });
            return;
        }
        if (!st) return;
        const count = rows().length;
        navList(gp, st.buttonStates, {
            count,
            move: (d, repeated) => { st.focus = stepIndex(st.focus, d, count, repeated); render(); },
            onSelect: () => select(),
            onBack: () => close(gp),
        });
    }

    // `reset()` = a silent close (when the subview is reopened), without `onClose`.
    return { open, render, handle, close, reset: forget, isOpen: () => !!st || !!pending };
}
