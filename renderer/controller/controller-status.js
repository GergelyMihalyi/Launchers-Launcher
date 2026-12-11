// Home-screen controller badge: EVERY connected controller separately, with a type-specific icon (CONTROLLER_ICONS) + (where available) its
// battery %, below the header clock. Data: (1) BT controllers — the `list-bt-devices` 'controller' IPC poll (`type` + `battery` per
// device); (2) USB/wired — the Gamepad API surplus (padCount − BT-connected), type from `pad.id`, no battery. `controllerChips()` is pure.
// Background: docs/dev/devices.md#controller-identification-and-battery

import { classifyController } from '../../shared/controller-id.js';
import { tr } from '../i18n/i18n.js';
import { openSettingsView } from '../settings/settings.js';
import { gameHoldsScreen } from '../state.js';
import { showStatus } from '../toast.js';
import { $, ignoreError, safeHtml, rawHtml } from '../util.js';
import { CONTROLLER_ICONS } from './controller-icons.js';

const CTRL_STATUS_POLL_MS = 30000; // the battery changes slowly
let ctrlStatusPollTimer = null;
export let ctrlBtItems = []; // the items of the last list-bt-devices 'controller' response
/** @param {typeof ctrlBtItems} v */
export function setCtrlBtItems(v) { ctrlBtItems = v; }

// "No controller" hint: appears after this long without a pad.
const NO_PAD_HINT_DELAY_MS = 3000;
let noPadTimer = null;
let noPadReady = false; // the delay elapsed and there has been no pad since
let noPadDismissed = false; // closed by the user (for this run)

/** Is the hint visible: no pad, the delay elapsed, not closed, the launcher is in use (not hidden, no game in front). */
export function noPadHintVisible(chipCount, ready, dismissed, hidden) {
    return chipCount === 0 && !!ready && !dismissed && !hidden;
}

function updateNoPadHint(chipCount) {
    const el = $('noPadHint');
    if (!el) return;
    if (chipCount > 0) {
        clearTimeout(noPadTimer);
        noPadTimer = null;
        noPadReady = false;
    } else if (!noPadReady && !noPadTimer) {
        noPadTimer = setTimeout(() => {
            noPadTimer = null;
            noPadReady = true;
            renderControllerStatus();
        }, NO_PAD_HINT_DELAY_MS);
    }
    const show = noPadHintVisible(chipCount, noPadReady, noPadDismissed, document.hidden || gameHoldsScreen());
    if (show) {
        $('noPadHintText').textContent = tr('noPad.text');
        $('noPadHintLink').textContent = tr('noPad.link');
    }
    el.hidden = !show;
}

function initNoPadHint() {
    $('noPadHintLink').addEventListener('click', () => {
        noPadDismissed = true;
        updateNoPadHint(0);
        openSettingsView('bt-controller');
    });
    $('noPadHintClose').addEventListener('click', () => {
        noPadDismissed = true;
        updateNoPadHint(0);
    });
}

// Controller battery warning: below LOW we toast once per device, and it only "re-arms" when the `%` climbs back above CLEAR (hysteresis —
// no spamming at the threshold). The `warned` mac->true map lives at the caller; the helper is pure (tested on its own).
const CTRL_BAT_LOW = 15;
const CTRL_BAT_CLEAR = 25;
let ctrlBatWarned = {};

export function pickBatteryWarnings(items, warned, low = CTRL_BAT_LOW, clear = CTRL_BAT_CLEAR) {
    const nextWarned = { ...warned };
    const warn = [];
    for (const d of items || []) {
        if (!d || !d.connected || typeof d.battery !== 'number') continue;
        if (d.battery <= low && !nextWarned[d.mac]) {
            nextWarned[d.mac] = true;
            warn.push({ name: d.name || d.mac, battery: d.battery });
        } else if (d.battery >= clear && nextWarned[d.mac]) {
            delete nextWarned[d.mac];
        }
    }
    return { warn, warned: nextWarned };
}

// btItems: the items of the list-bt-devices 'controller' response; pads: getGamepads()-like (Boolean-filtered, with an { id } string).
// -> the controllers to show on the home screen.
export function controllerChips(btItems, pads) {
    const btConnected = (btItems || []).filter((d) => d.connected);
    const chips = btConnected.map((d) => ({
        type: d.type || 'generic',
        battery: (typeof d.battery === 'number') ? d.battery : null,
        source: 'bt',
        mac: d.mac ? String(d.mac).toUpperCase() : null,
    }));
    const list = (pads || []).filter(Boolean);
    const surplus = Math.max(0, list.length - btConnected.length);
    for (const p of list.slice(list.length - surplus)) {
        chips.push({ type: classifyController((p && p.id) || ''), battery: null, source: 'usb', mac: null });
    }
    return chips; // [] -> the bar is hidden
}

// PS+Square "which controller is which" flash (see renderer/gamepad.js handlePsCombo). If main's evdev watcher told the pressing
// controller's MAC, the BT chip of that MAC flashes (`chipIndexForMac`) — EXACT. Without a MAC (USB pad / no evdev) the old order-based
// ESTIMATE is the fallback (`chipIndexForPad`: looks up the position in the SAME `pads` list used by renderControllerStatus()).
const CTRL_FLASH_MS = 1500;
let ctrlFlashChipIndex = -1;
let ctrlFlashTimer = null;

export function chipIndexForPad(padIndex, pads) {
    return (pads || []).findIndex((p) => p && p.index === padIndex);
}

export function chipIndexForMac(mac, chips) {
    if (!mac) return -1;
    const m = String(mac).toUpperCase();
    return (chips || []).findIndex((c) => c && c.mac === m);
}

export function flashControllerChip(padIndex, mac) {
    const pads = Array.from(navigator.getGamepads ? navigator.getGamepads() : []).filter(Boolean);
    let idx = chipIndexForMac(mac, controllerChips(ctrlBtItems, pads));
    if (idx === -1) idx = chipIndexForPad(padIndex, pads);
    if (idx === -1) return;
    ctrlFlashChipIndex = idx;
    renderControllerStatus();
    clearTimeout(ctrlFlashTimer);
    ctrlFlashTimer = setTimeout(() => {
        ctrlFlashChipIndex = -1;
        renderControllerStatus();
    }, CTRL_FLASH_MS);
}

export function renderControllerStatus() {
    const el = $('controllerStatus');
    if (!el) return;
    const pads = Array.from(navigator.getGamepads ? navigator.getGamepads() : []).filter(Boolean);
    const chips = controllerChips(ctrlBtItems, pads);
    updateNoPadHint(chips.length);
    if (!chips.length) {
        el.innerHTML = '';
        el.hidden = true;
        return;
    }
    el.innerHTML = chips.map((c, i) => {
        const icon = CONTROLLER_ICONS[c.type] || CONTROLLER_ICONS.generic;
        const bat = (c.battery != null)
            ? safeHtml`<span class="ctrl-bat ${c.battery <= 20 ? 'low' : ''}">${c.battery}%</span>`
            : '';
        const flashCls = i === ctrlFlashChipIndex ? ' flash' : '';
        return safeHtml`<span class="ctrl-chip${flashCls}">${rawHtml(icon)}${rawHtml(bat)}</span>`;
    }).join('');
    el.hidden = false;
}

// BT poll (not while a game is in front - the launcher is hidden or behind it then, do not poll bluetoothctl needlessly). Best effort: on
// error the old list stays.
export async function pollControllerStatus() {
    if (document.hidden || gameHoldsScreen()) return;
    try {
        const res = await window.launcher.listBtDevices('controller');
        if (res && res.ok) {
            ctrlBtItems = res.items || [];
            const { warn, warned } = pickBatteryWarnings(ctrlBtItems, ctrlBatWarned);
            ctrlBatWarned = warned;
            for (const w of warn) {
                showStatus(tr('toast.controllerBatteryLow', { name: w.name, pct: w.battery }), true);
            }
        }
    } catch (_) { /* best effort */ }
    renderControllerStatus();
}

// After a change (a pad appearing / going, a BT connect / disconnect) BlueZ, the kernel and Chromium settle a moment apart: a poll in
// between can see a half-gone pad — BlueZ still "connected" with its battery already gone, or Chromium still listing a pad BlueZ dropped
// (a battery-less "wired" chip). Follow-up polls close that window instead of the next 30 s one; a new change restarts them.
const CTRL_SETTLE_POLLS_MS = [1500, 5000];
let ctrlSettleTimers = [];
export function scheduleControllerSettlePolls() {
    for (const t of ctrlSettleTimers) clearTimeout(t);
    ctrlSettleTimers = CTRL_SETTLE_POLLS_MS.map((ms) => setTimeout(() => { pollControllerStatus().catch(ignoreError); }, ms));
}

export function startControllerStatus() {
    initNoPadHint();
    renderControllerStatus();
    pollControllerStatus();
    if (!ctrlStatusPollTimer) {
        ctrlStatusPollTimer = setInterval(pollControllerStatus, CTRL_STATUS_POLL_MS);
    }
}
