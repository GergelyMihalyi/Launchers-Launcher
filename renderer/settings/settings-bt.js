// Settings → Sound → "Bluetooth audio devices" + Controllers → "Bluetooth controllers" subviews. A generic quartet
// (open/render/toggle/handle) by `kind` ('headset' | 'controller'), the per-kind state in the `btState` object. □ renames a paired device
// (`set-bt-device-name`, the name is main-side, so every list shows it); in the Controllers view PS + □ jumps to the pressing pad's row
// (`focusBtDeviceRow`).

import { BTN, edge, navList, stepIndex } from '../controller/controller-edge.js';
import { CONTROLLER_ICONS } from '../controller/controller-icons.js';
import { btnIcon } from '../controller/controller-labels.js';
import { renderControllerStatus, setCtrlBtItems } from '../controller/controller-status.js';
import { feedback } from '../feedback.js';
import { tr } from '../i18n/i18n.js';
import { openKeyboard } from '../keyboard.js';
import { showStatus } from '../toast.js';
import { $, esc, loadingBlock } from '../util.js';
import { btPairPromptHtml, handleBtPairInput } from './settings-bt-pair.js';
import { renderSubviewError, scrollSettingsFocusIntoView, setSubviewFrame } from './settings-subview-kit.js';
import { SETTINGS_VIEWS, backToSettingsMenu, settingsView, viewFor } from './settings.js';

// Controller type icons: `CONTROLLER_ICONS` (renderer/controller/controller-icons.js, shared with the home-screen controller badge). Type:
// `classifyController()` (controller-id.js).

const BT_BRAND_LABEL = { dualsense: 'PS', dualshock: 'PS', xbox: 'Xbox', generic: '' };

// Shared BT device subview (headphones + controller), separate state per `kind`. `busyMac`: MAC of the device currently being
// connected/disconnected/paired - while non-null, that subview's input is disabled (bluetoothctl connect may take 1-5+ s). `scanning`: is
// device discovery running; `found`: the found, not yet paired devices (`bt-scan` / `bt-pair` IPC); `prompt`: the pairing agent's
// question / code on screen (settings-bt-pair.js).
export const btState = {
    headset: { list: [], focusIndex: 0, busyMac: null, buttonStates: {}, scanning: false, found: [], prompt: null },
    controller: { list: [], focusIndex: 0, busyMac: null, buttonStates: {}, scanning: false, found: [], prompt: null },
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

async function openBtDeviceView(kind) {
    const isController = kind === 'controller';
    setSubviewFrame({ title: tr(isController ? 'menu.bt-controller' : 'menu.bt-headset'), hint: 'hint.connectToggle', skeleton: true });
    $('settingsPanelHint').innerHTML += `<span>${btnIcon('alt')} ${esc(tr('sv.btRenameHint'))}</span>`
        + (isController ? `<span>${btnIcon('home')}+${btnIcon('alt')} ${esc(tr('sv.btIdentifyHint'))}</span>` : '');
    const st = btState[kind];
    // — the user may still hold the entering X, it must not count as an immediate selection of row 0 (disconnect/connect/start search).
    st.buttonStates = { cross: true };
    st.busyMac = null;
    st.scanning = false;
    st.found = [];
    st.prompt = null;
    const res = await window.launcher.listBtDevices(kind);
    if (settingsView !== viewFor(kind)) return; // left the subview meanwhile
    if (!res.ok) { renderSubviewError(tr('sv.btFailed')); return; }
    st.list = res.items;
    sortBtList(st.list);
    st.focusIndex = Math.max(0, st.list.findIndex((d) => d.connected));
    renderBtDeviceList(kind);
}

// Gamepad API label: the technical part in parentheses cut off ("... (STANDARD GAMEPAD ...)").
function gamepadLabel(pad) {
    return ((pad.id || '').replace(/\s*\(.*$/, '').trim()) || tr('sv.controllerFallback');
}

// USB/wired pads: the Gamepad API entries beyond the number of `connected` BT devices - the surplus is taken as wired (without a MAC they
// cannot be matched exactly; this heuristic is accurate in practice with 1-2 active pads).
function usbOnlyControllers(btList) {
    const pads = Array.from(navigator.getGamepads()).filter(Boolean);
    const connectedBt = btList.filter((d) => d.connected).length;
    const surplus = Math.max(0, pads.length - connectedBt);
    if (!surplus) return [];
    return pads.slice(pads.length - surplus).map((p) => ({
        name: gamepadLabel(p),
        type: classifyController(p.id),
    }));
}

export function renderBtDeviceList(kind) {
    const st = btState[kind];
    const isController = kind === 'controller';
    const listEl = $('settingsContent');
    const rows = btNavRows(kind);

    const nameCounts = {};
    st.list.forEach((d) => { nameCounts[d.name] = (nameCounts[d.name] || 0) + 1; });

    let html = '';
    if (!st.list.length && !st.scanning && !(st.found || []).length) {
        // The paired list is empty, but the "search" row is still needed — not a full emptyState.
        html += `<div class="settings-item settings-item-readonly"><span class="bt-name">${esc(tr(isController ? 'sv.noPairedController' : 'sv.noPairedHeadset'))}</span></div>`;
    }

    rows.forEach((row, i) => {
        // a pairing question on screen holds the input — no list row looks selectable meanwhile
        const focused = i === st.focusIndex && !st.prompt ? 'focused' : '';
        if (row.type === 'device') {
            const d = row.device;
            const icon = isController
                ? `<span class="bt-icon">${CONTROLLER_ICONS[d.type] || CONTROLLER_ICONS.generic}</span>`
                : '';
            let disamb = d.customName && d.btName ? ` <span class="bt-disamb">· ${esc(d.btName)}</span>` : '';
            if (nameCounts[d.name] > 1) {
                const brand = BT_BRAND_LABEL[d.type] || '';
                disamb += ` <span class="bt-disamb">· ${esc(brand ? brand + ' · ' : '')}${esc(d.mac.slice(-5))}</span>`;
            }
            let tag = '';
            if (st.busyMac === d.mac) {
                tag = ' <span class="audio-current-tag">...</span>';
            } else if (d.connected) {
                const bat = (d.battery != null) ? ` ${d.battery}%` : '';
                tag = ` <span class="audio-current-tag">${esc(tr('sv.active'))}${bat}</span>`;
            }
            html += `<div class="settings-item ${focused}">${icon}<span class="bt-name">${esc(d.name)}</span>${disamb}${tag}</div>`;
        } else if (row.type === 'scan') {
            html += `<div class="settings-subhead">${esc(tr('sv.btNewDevice'))}</div>`;
            html += `<div class="settings-item ${focused}"><span class="bt-name">${esc(tr('sv.btScan'))}</span></div>`;
        } else if (row.type === 'found') {
            // a header before the first found row
            const firstFound = rows.findIndex((r) => r.type === 'found');
            if (i === firstFound) html += `<div class="settings-subhead">${esc(tr('sv.btFoundHead'))}</div>`;
            const f = row.found;
            const ficon = isController ? `<span class="bt-icon">${CONTROLLER_ICONS[classifyController(f.name)] || CONTROLLER_ICONS.generic}</span>` : '';
            const tag = st.busyMac === f.mac ? ' <span class="audio-current-tag">...</span>' : '';
            html += `<div class="settings-item ${focused}">${ficon}<span class="bt-name">${esc(f.name)}</span> <span class="bt-disamb">· ${esc(f.mac.slice(-5))}</span>${tag}</div>`;
        }
    });

    html += btPairPromptHtml(kind);

    if (st.scanning) {
        html += `<div class="settings-subhead">${esc(tr('sv.btNewDevice'))}</div>`;
        html += `<div class="settings-item-readonly">${esc(tr('sv.btScanning'))}</div>`;
        html += loadingBlock('sm', { immediate: true });
    }

    if (isController) {
        const usb = usbOnlyControllers(st.list);
        if (usb.length) {
            html += `<div class="settings-subhead">${esc(tr('sv.usbWired'))}</div>`;
            html += usb.map((u) => `
                <div class="settings-item settings-item-readonly">
                    <span class="bt-icon">${CONTROLLER_ICONS[u.type] || CONTROLLER_ICONS.generic}</span><span class="bt-name">${esc(u.name)}</span>
                    <span class="audio-current-tag">USB</span>
                </div>
            `).join('');
        }
    }

    listEl.innerHTML = html;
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
    window.launcher.btScan(kind); // a bt-scan-result push oldja fel (renderer/ipc.js)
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
    if (handleBtPairInput(gp, kind)) return; // a code-comparison question owns ✕ / ○
    edge(st.buttonStates, 'square', gp.buttons[BTN.square]?.pressed, () => {
        if (focusedRow && focusedRow.type === 'device') { feedback('nav'); renameBtDevice(kind); }
    });
    // During busyMac / a scan ▲▼ + X are disabled (count 0). ○/PS: back to the menu (the connect/pair running in the background continues, the
    // push handler guards with a settingsView check).
    navList(gp, st.buttonStates, {
        count: (st.busyMac || st.scanning) ? 0 : rows.length,
        move: (d, repeated) => {
            st.focusIndex = stepIndex(st.focusIndex, d, rows.length, repeated);
            renderBtDeviceList(kind);
        },
        onSelect: () => {
            const row = rows[st.focusIndex];
            if (!row) return;
            if (row.type === 'device') toggleBtDevice(kind);
            else if (row.type === 'scan') startBtScan(kind);
            else if (row.type === 'found') pairBtFound(kind, row.found);
        },
        onBack: () => backToSettingsMenu(rawGp),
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
