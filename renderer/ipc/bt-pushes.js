// Main → renderer Bluetooth pushes: a device connected / disconnected / paired, the pairing agent's question, a scan's result — the
// shared BT sub-view and the home screen's controller badge follow them.

import { renderControllerStatus, scheduleControllerSettlePolls, setCtrlBtItems } from '../controller/controller-status.js';
import { tr } from '../i18n/i18n.js';
import { afterBtForget } from '../settings/devices/settings-bt-forget.js';
import { clearBtPairPrompt, onBtPairRequest } from '../settings/devices/settings-bt-pair.js';
import { btRowIndexFor, btState, renderBtDeviceList, sortBtList } from '../settings/devices/settings-bt.js';
import { settingsView, viewFor } from '../settings/settings.js';
import { showStatus } from '../toast.js';

// Subscribes the Bluetooth pushes (called once by renderer/ipc.js).
export function wireBtPushes() {
    window.launcher.onBtDeviceChanged(({ kind, success, action, mac, name, devices, canceled, busy }) => {
        const st = btState[kind];
        // `busy`: main dropped this pairing (another one runs — its prompt stays)
        if (!busy || st.busyMac === mac) st.busyMac = null;
        if (action === 'pair' && !busy) clearBtPairPrompt(kind); // the pairing ended — its question / shown code goes
        const knownName = (st.list.find((d) => d.mac === mac) || {}).name; // a forgotten device is gone from the fresh list
        if (devices) {
            st.list = devices;
            sortBtList(st.list);
        }
        if (settingsView === viewFor(kind)) {
            st.focusIndex = btRowIndexFor(kind, mac);
            renderBtDeviceList(kind);
        }
        if (kind === 'controller') {
            // the fresh controller list for the home-screen badge too (type + battery)
            setCtrlBtItems(st.list);
            renderControllerStatus();
            scheduleControllerSettlePolls(); // the kernel / Chromium follow BlueZ a moment later
        }
        const okKey = { connect: 'toast.btConnected', disconnect: 'toast.btDisconnected', pair: 'toast.btPaired', remove: 'toast.btForgotten' }[action]
            || 'toast.btConnected';
        const failKey = busy ? 'toast.btPairBusy' : canceled ? 'toast.btPairCanceled'
            : { connect: 'toast.btConnectFailed', disconnect: 'toast.btDisconnectFailed', pair: 'toast.btPairFailed', remove: 'toast.btForgetFailed' }[action]
            || 'toast.btConnectFailed';
        const label = (name !== mac && name) || knownName || ((st.found || []).find((f) => f.mac === mac) || {}).name || mac;
        if (action === 'remove' && success) afterBtForget(kind, mac);
        showStatus(tr('toast.bt', { name: label, status: tr(success ? okKey : failKey) }), !success);
        if (action === 'pair' && success && settingsView === viewFor(kind)) {
            // after a successful pairing the item of the found list is already among the paired ones
            st.found = (st.found || []).filter((f) => f.mac !== mac);
            renderBtDeviceList(kind);
        }
    });

    // The pairing agent's question (PIN / passkey / code) — settings-bt-pair.js.
    window.launcher.onBtPairRequest((req) => onBtPairRequest(req));

    window.launcher.onBtScanResult(({ kind, ok, found }) => {
        const st = btState[kind];
        st.scanning = false;
        st.found = ok ? (found || []) : [];
        if (settingsView === viewFor(kind)) {
            if (!ok) showStatus(tr('toast.btScanFailed'), true);
            else if (!st.found.length) showStatus(tr('toast.btScanEmpty'));
            renderBtDeviceList(kind);
        }
    });
}
