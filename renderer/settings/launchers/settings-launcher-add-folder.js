// The "Pick a program from a folder" source of the "+ Add launcher" wizard (settings-launcher-add.js): the shared dir browser → the
// programs found in the picked folder (`find-launcher-executables`) → the name on the keyboard → the wizard's preview. Its two steps
// live in its own state: `browse` (the dir browser draws and reads the input) and `exec` (the found programs, drawn by the wizard's
// step view). ○ on the program list goes back to the browser in the same folder; ○ in the browser goes back to the source step.

import { tr } from '../../i18n/i18n.js';
import { openKeyboard } from '../../keyboard/keyboard.js';
import { showStatus } from '../../toast.js';
import { ignoreError } from '../../util.js';
import { createDirBrowser } from '../settings-dir-browse.js';
import { launcherNameGuess } from './settings-launcher-add-rules.js';

/**
 * @param {Object} o
 * @param {{ content: string, title: string, hint: string }} o.ui the subview's element ids
 * @param {() => boolean} o.isActive is the Launchers subview still open
 * @param {() => void} o.scroll scrolls the focused row into view
 * @param {() => Record<string, boolean>} o.states the wizard's edge states (the keyboard's owner)
 * @param {() => void} o.armEntry a fresh step: the ✕ that picked the folder must not select a program at once
 * @param {(state: Record<string, any>) => void} o.draw draws a step view of the wizard
 * @param {(gp: any, state: Record<string, any>, count: number, onSelect: () => void, onBack: () => void) => void} o.listNav
 * @param {(gp: any) => void} o.onBack ○ in the dir browser
 * @param {(draft: Record<string, any>) => void} o.onPicked a program is named → the wizard's preview
 */
export function createLauncherAddFolderSource({ ui, isActive, scroll, states, armEntry, draw, listNav, onBack, onPicked }) {
    /** @type {null | Record<string, any>} */
    let fst = null;

    const browser = createDirBrowser({
        viewId: 'launchers', ui, isActive, scroll,
        onPick: (dir) => { findExecutables(dir).catch(ignoreError); },
        onClose: (gp) => { fst = null; onBack(gp); },
    });

    /** @param {string | null} dir the folder to start in (null = the browser's default) */
    function open(dir) {
        fst = { step: 'browse' };
        browser.open(dir);
    }

    async function findExecutables(dir) {
        const res = await window.launcher.findLauncherExecutables({ dir }).catch(() => null);
        if (!isActive() || !fst || fst.step !== 'browse') return;
        const items = (res && res.ok && Array.isArray(res.items)) ? res.items : [];
        if (!items.length) {
            showStatus(tr('sv.addExecNone'), true);
            return;
        }
        browser.reset();
        armEntry();
        fst = { step: 'exec', dir, items, focus: 0 };
        draw(fst);
    }

    function pickExecutable(it) {
        const guess = launcherNameGuess(it.name);
        const list = { ...fst };
        openKeyboard({
            title: tr('sv.customNameTitle'), initial: guess, maxLength: 60, ownerStates: states(),
            onCancel: () => { if (isActive()) render(); },
            onConfirm: (txt) => {
                const name = String(txt).trim() || guess;
                onPicked({
                    kind: 'custom', name, cmd: it.path, args: [], iconFile: null, useOwnIcon: false, builtinIcon: '', accent: null,
                    back: 'folder', folder: list,
                });
            },
        });
    }

    function render() {
        if (!fst || !isActive()) return;
        if (fst.step === 'browse') browser.render();
        else draw(fst);
    }

    function handle(gp) {
        if (!fst) return;
        if (fst.step === 'browse') { browser.handle(gp); return; }
        const list = fst;
        listNav(gp, list, list.items.length, () => { const it = list.items[list.focus]; if (it) pickExecutable(it); }, () => open(list.dir));
    }

    return {
        open, render, handle,
        /** Back from the preview to the program list the program was picked from. @param {Record<string, any>} list */
        reopen(list) { fst = { ...list }; },
        reset() { fst = null; browser.reset(); },
    };
}
