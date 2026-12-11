// Settings → Sound → "Bluetooth audio devices" + Controllers → "Bluetooth controllers" subviews. A generic quartet
// (open/render/toggle/handle) by `kind` ('headset' | 'controller'), the per-kind state in the `btState` object. □ renames a paired device
// (`set-bt-device-name`, the name is main-side, so every list shows it), △ forgets one (settings-bt-forget.js); in the Controllers view
// PS + □ jumps to the pressing pad's row (`focusBtDeviceRow`).

import { BTN, edge, navList, stepIndex } from '../../controller/controller-edge.js';
import { btnIcon } from '../../controller/controller-labels.js';
import { renderControllerStatus, setCtrlBtItems } from '../../controller/controller-status.js';
import { feedback } from '../../feedback.js';
import { tr } from '../../i18n/i18n.js';
import { openKeyboard } from '../../keyboard/keyboard.js';
import { showStatus } from '../../toast.js';
import { $, safeHtml, rawHtml } from '../../util.js';
import { handleBtPairInput } from './settings-bt-pair.js';
import { clearBtForgetArm, forgetBtDevice } from './settings-bt-forget.js';
import { btListHtml } from './settings-bt-list-html.js';
import { renderSubviewError, scrollSettingsFocusIntoView, setSubviewFrame } from '../settings-subview-kit.js';
import { SETTINGS_VIEWS, backToSettingsMenu, settingsView, viewFor } from '../settings.js';

// Shared BT device subview (headphones + controller), separate state per `kind`. `busyMac`: MAC of the device currently being
// connected/disconnected/paired - while non-null, that subview's input is disabled (bluetoothctl connect may take 1-5+ s). `scanning`: is
// device discovery running; `found`: the found, not yet paired devices (`bt-scan` / `bt-pair` IPC); `prompt`: the pairing agent's
// question / code on screen (settings-bt-pair.js).
export const btState = {
    headset: { list: [], focusIndex: 0, busyMac: null, buttonStates: {}, scanning: false, found: [], prompt: null, loading: false },
    controller: { list: [], focusIndex: 0, busyMac: null, buttonStates: {}, scanning: false, found: [], prompt: null, loading: false },
};

export function sortBtList(list) {
    list.sort((a, b) => (Number(b.connected) - Number(a.connected)) || a.name.localeCompare(b.name));
}

// Model of the navigable rows: paired devices → the "Search for a new device" row (unless a scan runs) → found devices. The USB block is
// readonly, NOT a row (the nav skips it).
function btNavRows(kind) {
    const st = btState[kind];
    const rows = st.list.map((d) => ({ type: 'device', device: d }));
    if (!st.scanning) rows.push({ type: 'scan' });
    (st.found || []).forEach((f) => rows.push({ type: 'found', found: f }));
    return rows;
}

// The row of `mac` after a push (a paired device, else a found one — a failed pairing leaves it there); no such row → the current
// focus clamped to the rows. NOT the paired list alone: the "Search" + found rows follow it, and ✕ there would hit a paired device.
export function btRowIndexFor(kind, mac) {
    const rows = btNavRows(kind);
    const idx = rows.findIndex((r) => (r.type === 'device' ? r.device.mac : r.type === 'found' ? r.found.mac : null) === mac);
    return idx !== -1 ? idx : Math.min(btState[kind].focusIndex, Math.max(0, rows.length - 1));
}

async function openBtDeviceView(kind) {
    const isController = kind === 'controller';
    setSubviewFrame({ title: tr(isController ? 'menu.bt-controller' : 'menu.bt-headset'), hint: 'hint.connectToggle', skeleton: true });
    $('settingsPanelHint').innerHTML += safeHtml`<span>${rawHtml(btnIcon('alt'))} ${tr('sv.btRenameHint')}</span>`
        + safeHtml`<span>${rawHtml(btnIcon('menu'))} ${tr('sv.btForgetHint')}</span>`
        + (isController ? safeHtml`<span>${rawHtml(btnIcon('home'))}+${rawHtml(btnIcon('alt'))} ${tr('sv.btIdentifyHint')}</span>` : '');
    const st = btState[kind];
    // — the user may still hold the entering X, it must not count as an immediate selection of row 0 (disconnect/connect/start search).
    st.buttonStates = { cross: true };
    clearBtForgetArm();
    // A connect / pairing of an earlier visit still running (○ leaves it in the background) keeps its row busy, its found row and its
    // shown code: main takes one pairing at a time — its `bt-device-changed` push releases the list.
    st.scanning = false;
    if (!st.busyMac) {
        st.found = [];
        st.prompt = null;
    }
    // until the list arrives only ○ works — the previous visit's list must not be drawn / (dis)connected
    st.list = [];
    st.focusIndex = 0;
    st.loading = true;
    const res = await window.launcher.listBtDevices(kind);
    if (settingsView !== viewFor(kind)) return; // left the subview meanwhile
    st.loading = false;
    if (!res.ok) { renderSubviewError(tr('sv.btFailed')); return; }
    st.list = res.items;
    sortBtList(st.list);
    st.focusIndex = Math.max(0, st.list.findIndex((d) => d.connected));
    renderBtDeviceList(kind);
}

export function renderBtDeviceList(kind) {
    $('settingsContent').innerHTML = btListHtml(kind, btState[kind], btNavRows(kind));
    scrollSettingsFocusIntoView();
}

function toggleBtDevice(kind) {
    const st = btState[kind];
    if (st.busyMac) return; // a connect/disconnect is already in progress
    const device = st.list[st.focusIndex];
    if (!device) return;
    st.busyMac = device.mac;
    renderBtDeviceList(kind);
    if (device.connected) {
        window.launcher.btDisconnect(kind, device.mac);
    } else {
        window.launcher.btConnect(kind, device.mac);
    }
}

function startBtScan(kind) {
    const st = btState[kind];
    if (st.busyMac || st.scanning) return;
    st.scanning = true;
    st.found = [];
    renderBtDeviceList(kind);
    window.launcher.btScan(kind); // released by the bt-scan-result push (renderer/ipc/bt-pushes.js)
}

function pairBtFound(kind, found) {
    const st = btState[kind];
    if (st.busyMac || st.scanning) return;
    st.busyMac = found.mac;
    renderBtDeviceList(kind);
    window.launcher.btPair(kind, found.mac); // resolved by bt-device-changed (action: 'pair')
}

// Applies a fresh device list (the answer of a rename) with the focus kept on `mac`; the controller badge gets the new name too.
function applyBtList(kind, items, mac) {
    const st = btState[kind];
    st.list = items;
    sortBtList(st.list);
    const idx = st.list.findIndex((d) => d.mac === mac);
    if (idx !== -1) st.focusIndex = idx;
    if (kind === 'controller') {
        setCtrlBtItems(st.list);
        renderControllerStatus();
    }
    if (settingsView === viewFor(kind)) renderBtDeviceList(kind);
}

// □ on a paired device: the on-screen keyboard with the current name; an empty name gives back the device's own Bluetooth name.
function renameBtDevice(kind) {
    const st = btState[kind];
    const device = st.list[st.focusIndex];
    if (!device || st.busyMac || st.scanning) return;
    openKeyboard({
        title: tr('sv.btRenameTitle', { name: device.btName || device.name }),
        initial: device.name,
        maxLength: 40,
        ownerStates: st.buttonStates,
        onCancel: () => { },
        onConfirm: (txt) => {
            window.launcher.setBtDeviceName(kind, device.mac, String(txt)).then((res) => {
                if (!res || !res.ok) { showStatus(tr('toast.btRenameFailed'), true); return; }
                applyBtList(kind, res.items, device.mac);
                const now = res.items.find((d) => d.mac === device.mac);
                showStatus(tr(now && now.customName ? 'toast.btRenamed' : 'toast.btRenameReset', { name: now ? now.name : device.name }));
            }).catch(() => showStatus(tr('toast.btRenameFailed'), true));
        },
    });
}

// PS + □ (identify, renderer/gamepad.js) in the Controllers view: the focus jumps onto the pressing pad's row — this is how you tell which
// physical pad a row is before renaming it. Only on an exact evdev MAC match (`mac` null → nothing, the badge chip still flashes).
export function focusBtDeviceRow(mac) {
    if (settingsView !== viewFor('controller') || !mac) return;
    const st = btState.controller;
    if (st.busyMac || st.scanning) return;
    const idx = st.list.findIndex((d) => d.mac.toUpperCase() === String(mac).toUpperCase());
    if (idx === -1) return;
    st.focusIndex = idx;
    renderBtDeviceList('controller');
}

// Controllers view: a standalone PS is NOT "back" here (○ still is) — PS is held for the PS + □ identify combo, and its press would
// otherwise leave the view before □ arrives. The masked copy keeps `axes` explicitly (Gamepad getters, see maskChordButtons).
function withoutPsButton(gp) {
    return { buttons: gp.buttons.map((b, i) => (i === BTN.ps ? { pressed: false, value: 0 } : b)), axes: gp.axes };
}

export function handleBtDeviceInput(rawGp, kind) {
    const st = btState[kind];
    const rows = btNavRows(kind);
    const gp = kind === 'controller' ? withoutPsButton(rawGp) : rawGp;
    const focusedRow = rows[st.focusIndex];
    if (st.loading) {
        navList(gp, st.buttonStates, { count: 0, move: () => {}, onSelect: () => {}, onBack: () => backToSettingsMenu(rawGp) });
        return;
    }
    if (handleBtPairInput(gp, kind)) return; // a code-comparison question owns ✕ / ○
    edge(st.buttonStates, 'square', gp.buttons[BTN.square]?.pressed, () => {
        if (focusedRow && focusedRow.type === 'device') { feedback('nav'); clearBtForgetArm(); renameBtDevice(kind); }
    });
    edge(st.buttonStates, 'forget', gp.buttons[BTN.triangle]?.pressed, () => {
        if (focusedRow && focusedRow.type === 'device') forgetBtDevice(kind, focusedRow.device);
    });
    // During busyMac / a scan ▲▼ + X are disabled (count 0). ○/PS: back to the menu (the connect/pair running in the background continues, the
    // push handler guards with a settingsView check).
    navList(gp, st.buttonStates, {
        count: (st.busyMac || st.scanning) ? 0 : rows.length,
        move: (d, repeated) => {
            st.focusIndex = stepIndex(st.focusIndex, d, rows.length, repeated);
            clearBtForgetArm(); // ▲▼ drops an armed △ (like every armed list)
            renderBtDeviceList(kind);
        },
        onSelect: () => {
            const row = rows[st.focusIndex];
            if (!row) return;
            clearBtForgetArm();
            if (row.type === 'device') toggleBtDevice(kind);
            else if (row.type === 'scan') startBtScan(kind);
            else if (row.type === 'found') pairBtFound(kind, row.found);
        },
        onBack: () => { clearBtForgetArm(); backToSettingsMenu(rawGp); },
    });
}

SETTINGS_VIEWS['bt-headset'] = {
    open: () => openBtDeviceView('headset'),
    handle: (gp) => handleBtDeviceInput(gp, 'headset'),
};
SETTINGS_VIEWS['bt-controller'] = {
    open: () => openBtDeviceView('controller'),
    handle: (gp) => handleBtDeviceInput(gp, 'controller'),
};
