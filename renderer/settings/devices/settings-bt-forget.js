// Settings → the Bluetooth subviews: forgetting a paired device — △ arms it for 3 s, a second △ sends `bt-forget` (main runs
// `bluetoothctl remove`), with the last-pad guard before and the main-controller reset after. Background: docs/dev/devices.md#forgetting-a-device

import { createArm } from '../../controller/armed-action-list.js';
import { getPads } from '../../controller/controller-read.js';
import { feedback } from '../../feedback.js';
import { tr } from '../../i18n/i18n.js';
import { showStatus } from '../../toast.js';
import { ignoreError } from '../../util.js';
import { btState, renderBtDeviceList } from './settings-bt.js';
import { settingsView, viewFor } from '../settings.js';

// The MAC whose forget the 1st △ armed (one BT subview is open at a time); the timer disarms it and redraws the open subview.
const btForgetArm = createArm({
    onExpire: () => {
        const kind = Object.keys(btState).find((k) => settingsView === viewFor(k));
        if (kind) renderBtDeviceList(kind);
    },
});

/** @param {string} mac */
export const isBtForgetArmed = (mac) => btForgetArm.isArmed(mac);
export const clearBtForgetArm = () => btForgetArm.clear();

// A connected controller that is the only pad Chromium sees: forgotten, nothing would be left to navigate with — and pairing another one
// needs input. A disconnected pad, one of several, or a headset may go.
function isLastPad(kind, device) {
    return kind === 'controller' && device.connected && getPads().length <= 1;
}

// △ on a paired device: the 1st arms (the last pad is refused at once), the 2nd forgets it. The row stays busy until main's
// `bt-device-changed` push (`action: 'remove'`, renderer/ipc/bt-pushes.js).
export function forgetBtDevice(kind, device) {
    const st = btState[kind];
    if (!device || st.busyMac || st.scanning) return;
    if (isLastPad(kind, device)) {
        showStatus(tr('toast.btForgetLastPad'), true);
        return;
    }
    if (!btForgetArm.isArmed(device.mac)) {
        btForgetArm.arm(device.mac);
        feedback('nav');
        renderBtDeviceList(kind);
        return;
    }
    btForgetArm.clear();
    feedback('launch');
    st.busyMac = device.mac;
    renderBtDeviceList(kind);
    window.launcher.btForget(kind, device.mac);
}

// After a successful forget: a forgotten main controller → back to "any controller" — the BT trigger starts the launcher only for the main
// controller's MAC, so a pad gone for good would silently end the autostart. Through `set-pref`: the sidecar and the views follow.
export function afterBtForget(kind, mac) {
    if (kind !== 'controller') return;
    window.launcher.getPref('mainController').then((cur) => {
        if (cur && cur.mac && String(cur.mac).toUpperCase() === String(mac).toUpperCase()) window.launcher.setPref('mainController', null);
    }).catch(ignoreError);
}
