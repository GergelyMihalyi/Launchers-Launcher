// The PS combos (PS + ○ quit / △ disconnect this controller / □ identify it): detected per PHYSICAL pad on the raw pad list, the combo's
// buttons masked out of the merged pad, and the action. Read by `pollGamepad()` (renderer/gamepad.js). Background:
// docs/dev/renderer/input.md

import { feedback } from '../feedback.js';
import { tr } from '../i18n/i18n.js';
import { focusBtDeviceRow } from '../settings/settings-bt.js';
import { showStatus } from '../toast.js';
import { ignoreError } from '../util.js';
import { BTN } from './controller-edge.js';
import { ctrlBtItems, flashControllerChip } from './controller-status.js';

// The merge-all aggregatePad drops WHICH physical pad pressed — the disconnect/flash target needs exactly that, so this layer works on
// the RAW (getPads()) pad list, with per-pad previous-frame state.
let psComboPrev = new Map(); // pad.index -> { circle, triangle, square } previous physical state

// Per pad: while that pad's PS (BTN.ps) is held, returns one { padIndex, padId, combo } for each RISING edge (not pressed -> pressed)
// of Circle/Triangle/Square. The returned `heldIndices` is the set of pad.indexes currently holding PS (for masking).
export function detectPsCombos(pads) {
    const fired = [];
    const heldIndices = new Set();
    const seen = new Set();
    for (const p of pads) {
        seen.add(p.index);
        const prev = psComboPrev.get(p.index) || { circle: false, triangle: false, square: false };
        const cur = {
            circle: !!p.buttons[BTN.circle]?.pressed,
            triangle: !!p.buttons[BTN.triangle]?.pressed,
            square: !!p.buttons[BTN.square]?.pressed,
        };
        if (p.buttons[BTN.ps]?.pressed) {
            heldIndices.add(p.index);
            if (cur.circle && !prev.circle) fired.push({ padIndex: p.index, padId: p.id, combo: 'quit' });
            if (cur.triangle && !prev.triangle) fired.push({ padIndex: p.index, padId: p.id, combo: 'disconnect' });
            if (cur.square && !prev.square) fired.push({ padIndex: p.index, padId: p.id, combo: 'identify' });
        }
        psComboPrev.set(p.index, cur);
    }
    // Drop the state of vanished (disconnected) pads so the Map does not grow forever.
    for (const key of Array.from(psComboPrev.keys())) {
        if (!seen.has(key)) psComboPrev.delete(key);
    }
    return { fired, heldIndices };
}

// For the pads in `heldIndices`, masks Circle/Triangle/Square as "not pressed" BEFORE handing them to aggregatePad() — otherwise a
// PS+Triangle combo would also trigger the standalone Triangle action (Games panel), PS+Square the card quick menu, and PS+Circle would
// start the 5 s TV-exit hold of Circle too. Select is masked as well: PS + Select (held) is the main-side force close of the launched
// app (lib/evdev-pads.js) — with the launcher visible it must not open Settings. The PS button itself is NOT masked — so in open panels the existing "○/PS = back"
// (`syncEdge` 'cancel' pseudo key) stays unchanged for a standalone (non-combo) PS press.
export function maskChordButtons(pads, heldIndices) {
    if (!heldIndices || !heldIndices.size) return pads;
    return pads.map((p) => {
        if (!heldIndices.has(p.index)) return p;
        const buttons = p.buttons.map((b, i) => (
            (i === BTN.circle || i === BTN.triangle || i === BTN.square || i === BTN.select) ? { pressed: false, value: 0 } : b
        ));
        // NOT `{ ...p, buttons }` — the native Gamepad's `axes`/`id`/`index` are GETTERS on Gamepad.prototype, not own enumerable
        // properties; a spread silently drops them (`p.axes` -> undefined -> aggregatePad() fails on `.length`).
        return { index: p.index, id: p.id, buttons, axes: p.axes };
    });
}

// Disconnect target for the PS+Triangle combo — ONLY in an unambiguous case (the Gamepad API gives no MAC; a wrong guess would
// disconnect someone else's controller, so instead of the order estimate used for PS+Square a stricter rule applies here).
export function resolveDisconnectTarget(padType, btItems) {
    const connected = (btItems || []).filter((d) => d.connected);
    if (connected.length === 0) return null; // probably a USB pad — nothing to disconnect
    if (connected.length === 1) return connected[0]; // a single BT controller — unambiguous
    const matches = connected.filter((d) => d.type === padType);
    return matches.length === 1 ? matches[0] : null; // 2+ of the same type -> no guessing
}

// MAC of the controller pressing the PS combo, from main's evdev watcher (lib/evdev-pads.js, `resolve-combo-pad` IPC). The Gamepad API
// gives no MAC; main knows from the kernel `uniq` field which device is holding PS right now.
// Error / no evdev → `{ ok: false }` → the caller falls back to the old (estimating / strict) rule.
function resolveComboPadSafe() {
    if (!window.launcher || typeof window.launcher.resolveComboPad !== 'function') {
        return Promise.resolve({ ok: false, matched: false, mac: null });
    }
    return window.launcher.resolveComboPad().catch(() => ({ ok: false, matched: false, mac: null }));
}

// PS + Triangle decision from the evdev match (`res`) + the BT list:
//   { action: 'disconnect', mac } | { action: 'wired' } | { action: 'fallback' }
// `matched` + the MAC belongs to a connected BT controller → exactly that one; `matched` but no MAC or not in the BT list → a wired
// (USB) pad, nothing to disconnect; otherwise the old `resolveDisconnectTarget` rule.
export function disconnectDecision(res, btItems) {
    if (!res || !res.matched) return { action: 'fallback' };
    const mac = res.mac ? String(res.mac).toUpperCase() : null;
    const hit = mac && (btItems || []).find((d) => d.connected && String(d.mac || '').toUpperCase() === mac);
    return hit ? { action: 'disconnect', mac: hit.mac } : { action: 'wired' };
}

// Rumbles the pressing pad (PS + Square) — the padIndex from the Gamepad API is exact, not an estimate.
function rumblePad(padIndex) {
    try {
        const pad = Array.from(navigator.getGamepads ? navigator.getGamepads() : [])
            .find((p) => p && p.index === padIndex);
        const act = pad && pad.vibrationActuator;
        if (act && typeof act.playEffect === 'function') {
            act.playEffect('dual-rumble', { duration: 350, strongMagnitude: 0.8, weakMagnitude: 0.6 }).catch(ignoreError);
        }
    } catch { /* no rumble support */ }
}

export function handlePsCombo({ padIndex, padId, combo }) {
    if (combo === 'quit') {
        feedback('back');
        window.launcher.quit();
        return;
    }
    if (combo === 'disconnect') {
        feedback('back');
        resolveComboPadSafe().then((res) => {
            const decision = disconnectDecision(res, ctrlBtItems);
            if (decision.action === 'disconnect') {
                window.launcher.btDisconnect('controller', decision.mac);
                return;
            }
            if (decision.action === 'wired') {
                showStatus(tr('toast.controllerDisconnectWired'), true);
                return;
            }
            const target = resolveDisconnectTarget(classifyController(padId || ''), ctrlBtItems);
            if (!target) {
                showStatus(tr('toast.controllerDisconnectAmbiguous'), true);
                return;
            }
            window.launcher.btDisconnect('controller', target.mac);
        });
        return;
    }
    if (combo === 'identify') {
        feedback('nav');
        rumblePad(padIndex);
        resolveComboPadSafe().then((res) => {
            const mac = res && res.matched ? res.mac : null;
            flashControllerChip(padIndex, mac);
            focusBtDeviceRow(mac);
        });
    }
}
