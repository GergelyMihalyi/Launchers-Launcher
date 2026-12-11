// Settings → Power and network → "Wi-Fi": main calls `nmcli` (lib/network/wifi.js). Rows: [Turn on Wi-Fi] → networks (active first, by
// signal strength) → "Rescan networks". ✕ on a network: active → only a notice; WPA-Enterprise → "not supported"; open or SAVED → connect
// immediately; password-protected not saved (or a wrong saved password) → on-screen keyboard (masked) — the connecting itself:
// settings-wifi-connect.js. Background: docs/dev/devices.md#wi-fi-nmcli

import { createArm } from '../../controller/armed-action-list.js';
import { BTN, edge, navList, stepIndex } from '../../controller/controller-edge.js';
import { btnGlyph, btnIcon } from '../../controller/controller-labels.js';
import { feedback } from '../../feedback.js';
import { tr } from '../../i18n/i18n.js';
import { showStatus } from '../../toast.js';
import { $, emptyState, ignoreError, loadingBlock, safeHtml, rawHtml } from '../../util.js';
import { renderSubviewError, scrollSettingsFocusIntoView, setSubviewFrame } from '../settings-subview-kit.js';
import { WIFI_ERROR_KEYS, askHiddenWifi, askWifiPassword, connectWifiNetwork } from './settings-wifi-connect.js';
import { SETTINGS_VIEWS, backToSettingsMenu, settingsView } from '../settings.js';

export const wifiState = {
    device: true, radio: true, items: [], focusIndex: 0, buttonStates: {},
    busySsid: null, // connecting to this one right now (input disabled)
    scanning: false, // a blocking (re)scan is running: only the indicator, no navigation
    refreshing: false, // the background refresh after the instant cached list: indicator, navigation allowed
    loadSeq: 0, // only the latest list request is applied (a slow background refresh must not overwrite a newer list)
    rowError: null, // { ssid, key }: the last failed connect, shown on the network's row (settings-wifi-connect.js)
    rowErrorTimer: null,
    loaded: false,
};
// the saved network whose forget the 1st △ armed (a second △ executes it)
const wifiForgetArm = createArm({ onExpire: () => { if (settingsView === 'wifi') renderWifiList(); } });

// Signal strength (0–100) → a 4-step bar: the full bars normal, the rest dimmed (`.wifi-bars-dim`).
function wifiSignalBars(signal) {
    const n = signal >= 75 ? 4 : signal >= 50 ? 3 : signal >= 25 ? 2 : 1;
    const bars = '▂▄▆█';
    return safeHtml`${rawHtml(bars.slice(0, n))}<span class="wifi-bars-dim">${rawHtml(bars.slice(n))}</span>`;
}

/** @returns {{ type: 'radio' | 'net' | 'rescan' | 'hidden', net?: any }[]} */
export function wifiNavRows() {
    const st = wifiState;
    if (!st.device) return [];
    if (!st.radio) return [{ type: 'radio' }];
    /** @type {{ type: 'radio' | 'net' | 'rescan' | 'hidden', net?: any }[]} */
    const rows = st.items.map((net) => ({ type: 'net', net }));
    if (!st.scanning) rows.push({ type: 'hidden' });
    if (!st.scanning && !st.refreshing) rows.push({ type: 'rescan' });
    return rows;
}

// A row's identity across reloads: the list is re-sorted (the active network first), so the focus follows the NETWORK, not the index —
// otherwise after a switch the focus stayed on the old (now "saved") network and the next ✕ switched back.
export function wifiRowKey(row) {
    if (!row) return null;
    return row.type === 'net' ? `net:${row.net.ssid}` : row.type;
}

// Pure: the focus index in `rows` for the row `key`; missing → `fallback` clamped into the list.
export function wifiFocusIndex(rows, key, fallback) {
    const i = key == null ? -1 : rows.findIndex((r) => wifiRowKey(r) === key);
    if (i >= 0) return i;
    return Math.max(0, Math.min(fallback, rows.length - 1));
}

// `mode`: 'cached' = NetworkManager's last scan result (instant), 'rescan' = a fresh scan, otherwise auto (a fresh scan if the last
// one is old — ~6 s). `opts.focusSsid` = focus this network after loading (the freshly connected one).
export async function loadWifiList(mode, opts = {}) {
    const st = wifiState;
    const seq = ++st.loadSeq;
    const req = mode === 'rescan' ? { rescan: true } : mode === 'cached' ? { cached: true } : {};
    const res = await window.launcher.listWifi(req).catch(() => null);
    if (settingsView !== 'wifi' || seq !== st.loadSeq) return;
    // Before the first list the only row is "＋ Hidden network…" — following it would leave the focus there instead of on the first network.
    const focusKey = opts.focusSsid ? `net:${opts.focusSsid}` : st.loaded ? wifiRowKey(wifiNavRows()[st.focusIndex]) : null;
    if (!res || !res.ok) {
        if (mode === 'cached') return; // the background refresh follows, the indicator stays
        st.scanning = false;
        st.refreshing = false;
        st.loaded = false;
        renderSubviewError(tr('sv.wifiFailed'));
        return;
    }
    st.scanning = false;
    if (mode !== 'cached') st.refreshing = false;
    st.device = res.device !== false;
    st.radio = res.radio !== false;
    st.items = Array.isArray(res.items) ? res.items : [];
    st.loaded = true;
    st.focusIndex = wifiFocusIndex(wifiNavRows(), focusKey, st.focusIndex);
    renderWifiList();
}

// Opening: the "Searching for networks..." indicator immediately, then the cached list (~40 ms), then a refresh in the background —
// the first `nmcli … --rescan auto` alone takes ~6 s, the subview looked empty meanwhile.
function openWifiView() {
    const st = wifiState;
    setSubviewFrame({ title: tr('menu.wifi'), hint: 'hint.connect' });
    $('settingsPanelHint').innerHTML += safeHtml`<span>${rawHtml(btnIcon('menu'))} ${tr('sv.wifiForgetHint')}</span>`;
    st.buttonStates = { cross: true }; // entered from the menu with ✕
    st.focusIndex = 0;
    wifiForgetArm.clear();
    // `busySsid` stays: a connect of an earlier visit still runs (○ leaves it in the background) — a second one beside it would make the
    // first one's failure cleanup restore the old network over the new choice; its answer releases the list.
    st.device = true;
    st.radio = true;
    st.items = [];
    st.scanning = false;
    st.refreshing = true;
    st.loaded = false;
    clearTimeout(st.rowErrorTimer);
    st.rowError = null;
    renderWifiList();
    loadWifiList('cached')
        .then(() => { if (settingsView === 'wifi' && st.refreshing) return loadWifiList(); })
        .catch(ignoreError);
}

export function renderWifiList() {
    const st = wifiState;
    if (!st.device) { $('settingsContent').innerHTML = emptyState(tr('sv.wifiNoDevice')); return; }
    const rows = wifiNavRows();
    const searching = st.scanning || st.refreshing;
    let html = '';
    if (st.radio && !st.items.length && !searching) html += emptyState(tr('sv.wifiNone'));
    // The search indicator goes right after the network rows (before "＋ Hidden network…"); a big one while there is no list yet.
    const indicator = searching && st.radio
        ? safeHtml`<div class="settings-item-readonly">${tr('sv.wifiScanning')}</div>${rawHtml(loadingBlock(st.items.length ? 'sm' : 'md', { immediate: true }))}`
        : '';
    let indicatorPlaced = false;
    rows.forEach((row, i) => {
        if (row.type !== 'net' && !indicatorPlaced) { html += indicator; indicatorPlaced = true; }
        const focused = i === st.focusIndex ? ' focused' : '';
        if (row.type === 'radio') {
            html += safeHtml`<div class="settings-subhead">${tr('sv.wifiRadioOff')}</div>`;
            html += safeHtml`<div class="settings-item${focused}"><span class="bt-name">${tr('sv.wifiRadioOn')}</span></div>`;
        } else if (row.type === 'rescan') {
            html += safeHtml`<div class="settings-item${focused}"><span class="bt-name">${tr('sv.wifiRescan')}</span></div>`;
        } else if (row.type === 'hidden') {
            html += safeHtml`<div class="settings-item${focused}"><span class="bt-name">＋ ${tr('sv.wifiHidden')}</span></div>`;
        } else {
            const n = row.net;
            let tag = '';
            if (st.busySsid === n.ssid) tag = ' <span class="audio-current-tag">...</span>';
            else if (st.rowError && st.rowError.ssid === n.ssid && !n.active) {
                tag = safeHtml` <span class="wifi-error-tag">· ${tr(WIFI_ERROR_KEYS[st.rowError.key] || WIFI_ERROR_KEYS.failed)}</span>`;
            } else if (n.active) tag = safeHtml` <span class="audio-current-tag">${tr('sv.active')}</span>`;
            else if (n.enterprise) tag = safeHtml` <span class="bt-disamb">· ${tr('sv.wifiEnterprise')}</span>`;
            else if (n.saved && wifiForgetArm.isArmed(n.ssid)) tag = safeHtml` <span class="audio-current-tag">${tr('sv.wifiForgetConfirm', { btn: btnGlyph('menu') })}</span>`;
            else if (n.saved) tag = safeHtml` <span class="bt-disamb">· ${tr('sv.wifiSaved')}</span>`;
            const lock = n.secured ? ' 🔒' : '';
            const aria = `${n.ssid}, ${n.signal}%${n.secured ? ', ' + tr('sv.wifiSecured') : ''}`;
            const bars = safeHtml`<span class="wifi-bars">${rawHtml(wifiSignalBars(n.signal))}</span>`;
            html += safeHtml`<div class="settings-item${focused}" aria-label="${aria}">${rawHtml(bars)}<span class="bt-name">${n.ssid}${lock}</span>${rawHtml(tag)}</div>`;
        }
    });
    if (!indicatorPlaced) html += indicator;
    $('settingsContent').innerHTML = html;
    scrollSettingsFocusIntoView();
}

// △ on a SAVED network: the first arms (3 s), the second forgets it (deletes the saved profiles).
function forgetWifiRow(row) {
    if (!row || row.type !== 'net' || !row.net.saved) return;
    const ssid = row.net.ssid;
    if (!wifiForgetArm.isArmed(ssid)) {
        wifiForgetArm.arm(ssid);
        feedback('nav');
        renderWifiList();
        return;
    }
    wifiForgetArm.clear();
    feedback('launch');
    window.launcher.forgetWifi(ssid).then((res) => {
        showStatus(res && res.ok ? tr('sv.wifiForgotten', { ssid }) : tr('sv.wifiErrFailed'), !(res && res.ok));
        if (settingsView === 'wifi') return loadWifiList();
    }).catch(ignoreError);
}

function selectWifiRow(row) {
    const st = wifiState;
    if (row.type === 'hidden') { askHiddenWifi(); return; }
    if (row.type === 'rescan') {
        st.scanning = true;
        renderWifiList();
        loadWifiList('rescan').catch(ignoreError);
        return;
    }
    if (row.type === 'radio') {
        st.scanning = true;
        renderWifiList();
        window.launcher.setWifiRadio(true).then((res) => {
            if (!res || !res.ok) showStatus(tr('sv.wifiErrFailed'), true);
            // After turning it on, the scan takes a few s — a freshly rescanned list.
            if (settingsView === 'wifi') return loadWifiList('rescan');
        }).catch(ignoreError);
        return;
    }
    const net = row.net;
    if (net.active) { showStatus(tr('sv.wifiAlready', { ssid: net.ssid })); return; }
    if (net.enterprise) { showStatus(tr('sv.wifiErrUnsupported'), true); return; }
    if (net.secured && !net.saved) { askWifiPassword(net); return; }
    connectWifiNetwork(net, null).catch(ignoreError);
}

function handleWifiInput(gp) {
    const st = wifiState;
    const rows = wifiNavRows();
    // While connecting / scanning ▲▼ + ✕ are disabled; ○ back to the menu (the connection running in the background continues, the result
    // arrives as a toast).
    navList(gp, st.buttonStates, {
        count: (st.busySsid || st.scanning || !st.loaded) ? 0 : rows.length,
        move: (d, repeated) => {
            st.focusIndex = stepIndex(st.focusIndex, d, rows.length, repeated);
            wifiForgetArm.clear(); // ▲▼ drops an armed △ (like every armed list)
            renderWifiList();
        },
        onSelect: () => {
            const row = rows[st.focusIndex];
            if (row) selectWifiRow(row);
        },
        onBack: () => { wifiForgetArm.clear(); backToSettingsMenu(gp); },
    });
    edge(st.buttonStates, 'forget', gp.buttons[BTN.triangle]?.pressed, () => {
        if (!(st.busySsid || st.scanning || !st.loaded)) forgetWifiRow(rows[st.focusIndex]);
    });
}

SETTINGS_VIEWS['wifi'] = { open: openWifiView, handle: handleWifiInput };
