// The shared lifecycle of the controller-driven popups (overlays): `createOverlay` gives each one its open flag, its own fresh edge state
// and the `.visible` class, and syncs the parent's edge state on close. Which open popup gets the input is renderer/overlay-stack.js.
// No top-level DOM access. Background: docs/dev/renderer/overview.md#overlays-createoverlay-and-overlay_stack

import { syncEdge } from './controller-edge.js';

// Three rules of every controller-driven popup (against "double exit" bugs): (1) on open, the OWN edge state (`ov.states`) is fresh (the
// opening button may still be held); (2) `.visible` on the overlay element; (3) on close, `syncEdge` of the PARENT edge state to the
// physical buttons. cfg: { elementId, enterStates (an object OR a function computing from the open() arguments), syncOnClose: () => ({
// states, keys }) (`states: null` → skipped; only for close() called with `gp`), onOpen(...args) (AFTER the flag + `ov.states`, BEFORE
// `.visible`), onClose(gp) (AFTER removing `.visible` + the sync) }.
// Returns: { states, isOpen(), open(...args) → bool, close(gp) → bool, reset() } — `reset()` closes without callbacks.
/**
 * @param {Object} cfg
 * @param {string} cfg.elementId
 * @param {Object<string, boolean>|((...args: any[]) => Object<string, boolean>)} [cfg.enterStates]
 * @param {() => ({ states: Object|null, keys: string[] })} [cfg.syncOnClose]
 * @param {(...args: any[]) => any} [cfg.onOpen]
 * @param {(gp?: any) => void} [cfg.onClose]
 */
export function createOverlay({ elementId, enterStates = {}, syncOnClose = null, onOpen = null, onClose = null }) {
    let openFlag = false;
    const setVisible = (on) => {
        const el = typeof document !== 'undefined' ? document.getElementById(elementId) : null;
        if (el) el.classList.toggle('visible', on);
    };
    const ov = {
        /** @type {Object<string, boolean>} */
        states: {},
        isOpen: () => openFlag,
        open(...args) {
            if (openFlag) return false;
            openFlag = true;
            ov.states = { ...(typeof enterStates === 'function' ? enterStates(...args) : enterStates) };
            if (onOpen) onOpen(...args);
            setVisible(true);
            return true;
        },
        close(gp) {
            if (!openFlag) return false;
            openFlag = false;
            setVisible(false);
            if (gp && syncOnClose) {
                const target = syncOnClose();
                if (target && target.states) syncEdge(target.states, gp, target.keys);
            }
            if (onClose) onClose(gp);
            return true;
        },
        reset() {
            openFlag = false;
            setVisible(false);
        },
    };
    return ov;
}
