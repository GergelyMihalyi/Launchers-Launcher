// melonDS ROM folders (the `melondsRomDirs` key) — a flow of Settings → Launchers, started from the melonDS row's □ menu or from the
// launcher menu (`openLauncherRowAction('melonds', 'romDirs')`, like every per-launcher setting): the chosen folders at the top (✕ =
// remove), "＋ Add folder" below (the controller-driven folder browser, + "Manual entry" with the on-screen keyboard). Choosing does not
// close: several folders can be added.

import { navList, stepIndex, syncEdge } from '../../controller/controller-edge.js';
import { tr } from '../../i18n/i18n.js';
import { showStatus } from '../../toast.js';
import { $, emptyState, safeHtml } from '../../util.js';
import { createDirBrowser } from '../settings-dir-browse.js';
import { setSubviewFrame } from '../settings-subview-kit.js';

const MELONDS_LAUNCHER_ID = 'melonds';

// Does the launcher get the hand-kept ROM-folder list — only melonDS has one (`melondsRomDirs`).
export function launcherHasRomDirs(id) {
    return id === MELONDS_LAUNCHER_ID;
}

/**
 * @param {Object} o
 * @param {() => boolean} o.isActive is the Launchers subview still open
 * @param {() => void} o.scroll scrolls the focused row into view
 * @param {(gp: any) => void} o.onClose the flow closed (○ on the folder list)
 */
export function createRomDirsFlow({ isActive, scroll, onClose }) {
    const ui = { content: 'settingsContent', title: 'settingsPanelTitle', hint: 'settingsPanelHint' };
    /** @type {null | { dirs: string[], loaded: boolean, focus: number }} */
    let st = null;
    let buttonStates = {};

    const frame = (skeleton) => setSubviewFrame({ title: tr('sv.melondsRomDirsTitle'), hint: 'hint.addRemove', skeleton });

    // The browser stays OPEN after a choice (several folders can be added).
    const browser = createDirBrowser({
        viewId: 'launchers', ui, isActive, scroll,
        isPicked: (p) => !!st && st.dirs.includes(p),
        onPick: (p) => {
            if (!st) return;
            if (st.dirs.includes(p)) { showStatus(tr('sv.romDirAlready'), true); return; }
            st.dirs = [...st.dirs, p];
            commit();
            showStatus(tr('sv.romDirAdded'));
        },
        onClose: (gp) => {
            if (!st) return;
            frame(false);
            // The folder list's edge state did not run while we were in the browser — sync the still held ✕/○.
            if (gp) syncEdge(buttonStates, gp, ['cross', 'cancel']);
            render();
        },
    });

    async function open() {
        frame(true);
        browser.reset();
        st = { dirs: [], loaded: false, focus: 0 };
        // Entered with ✕; while it is held, it must not count as an immediate selection.
        buttonStates = { cross: true };
        const res = await window.launcher.getMelondsRomDirs().catch(() => []);
        if (!st || !isActive()) return; // left meanwhile
        st.dirs = Array.isArray(res) ? res : [];
        st.loaded = true;
        render();
    }

    /** @returns {Array<{ type: string, path?: string }>} type: 'dir' | 'add' */
    function rows() {
        return [...st.dirs.map((p) => ({ type: 'dir', path: p })), { type: 'add' }];
    }

    function commit() {
        window.launcher.setMelondsRomDirs(st.dirs);
    }

    function render() {
        if (!st || !st.loaded) return;
        if (browser.isOpen()) { browser.render(); return; }
        const list = rows();
        if (st.focus >= list.length) st.focus = list.length - 1;
        let html = st.dirs.length
            ? safeHtml`<div class="settings-subhead">${tr('sv.subMelondsRomDirs')}</div>`
            : emptyState(tr('sv.melondsNoDirs'));
        list.forEach((row, i) => {
            const focused = i === st.focus ? ' focused' : '';
            const label = row.type === 'add' ? `＋ ${tr('sv.addRomDir')}` : row.path;
            html += safeHtml`<div class="settings-item${focused}"><span class="bt-name">${label}</span></div>`;
        });
        $(ui.content).innerHTML = html;
        scroll();
    }

    function select() {
        const row = rows()[st.focus];
        if (!row) return;
        if (row.type === 'add') { browser.open(null); return; }
        st.dirs = st.dirs.filter((p) => p !== row.path);
        commit();
        render();
    }

    function handle(gp) {
        if (browser.isOpen()) { browser.handle(gp); return; }
        // (While the list is still loading, `render()` draws nothing, but ○ already goes back.)
        const count = rows().length;
        navList(gp, buttonStates, {
            count,
            move: (d, repeated) => { st.focus = stepIndex(st.focus, d, count, repeated); render(); },
            onSelect: () => select(),
            onBack: () => { st = null; onClose(gp); },
        });
    }

    return {
        open, render, handle,
        isOpen: () => !!st,
        reset: () => { st = null; browser.reset(); },
    };
}
