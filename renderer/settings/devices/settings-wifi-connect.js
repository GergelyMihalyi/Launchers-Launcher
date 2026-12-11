// Settings → Power and network → "Wi-Fi": connecting to a network — open or saved at once; a password-protected one over the masked
// on-screen keyboard (again, with the error in its title, after a wrong / malformed password or a timeout); a hidden one by its SSID. The
// password only travels to the `connectWifi` IPC, it is neither stored nor logged; a failed connect's reason stays on the network's row a
// while. The list itself: settings-wifi.js. Background: docs/dev/devices.md#wi-fi-nmcli

import { tr } from '../../i18n/i18n.js';
import { openKeyboard } from '../../keyboard/keyboard.js';
import { showStatus } from '../../toast.js';
import { ignoreError } from '../../util.js';
import { loadWifiList, renderWifiList, wifiState } from './settings-wifi.js';
import { settingsView } from '../settings.js';

const WIFI_ROW_ERROR_MS = 8000;

// Toast texts for main's `errorKey`s (literal keys — test/contracts/i18n-keys).
export const WIFI_ERROR_KEYS = {
    badPassword: 'sv.wifiErrBadPassword',
    badPasswordFormat: 'sv.wifiErrPasswordFormat',
    needPassword: 'sv.wifiErrBadPassword',
    notFound: 'sv.wifiErrNotFound',
    unsupported: 'sv.wifiErrUnsupported',
    denied: 'sv.wifiErrDenied',
    timeout: 'sv.wifiErrTimeout',
    failed: 'sv.wifiErrFailed',
};

// The failed connect's reason on the network's row (besides the toast, which is easy to miss).
function setWifiRowError(ssid, key) {
    const st = wifiState;
    clearTimeout(st.rowErrorTimer);
    st.rowError = ssid ? { ssid, key } : null;
    st.rowErrorTimer = setTimeout(() => {
        st.rowError = null;
        if (settingsView === 'wifi') renderWifiList();
    }, WIFI_ROW_ERROR_MS);
}

// Masked password keyboard. `opts.errorKey` = the previous attempt failed (wrong password / too short / timeout) → the title says so
// and asks again; `opts.hidden` = a hidden network (empty password = open network).
export function askWifiPassword(net, opts = {}) {
    const hidden = opts.hidden === true;
    const title = opts.errorKey
        ? tr('sv.wifiPasswordRetryTitle', { error: tr(WIFI_ERROR_KEYS[opts.errorKey] || WIFI_ERROR_KEYS.failed), ssid: net.ssid })
        : tr(hidden ? 'sv.wifiHiddenPasswordTitle' : 'sv.wifiPasswordTitle', { ssid: net.ssid });
    openKeyboard({
        title,
        initial: '',
        masked: true,
        maxLength: 64,
        ownerStates: wifiState.buttonStates,
        onCancel: () => { },
        onConfirm: (txt) => {
            const pwd = String(txt);
            if ((pwd || !hidden) && pwd.length < 8) {
                showStatus(tr('sv.wifiErrPasswordFormat'), true);
                askWifiPassword(net, { errorKey: 'badPasswordFormat', hidden });
                return;
            }
            connectWifiNetwork(net, pwd || null, { hidden }).catch(ignoreError);
        },
    });
}

// Pure: after a failed connect, should the password keyboard open again? A typed password that was wrong / malformed / timed out →
// yes (with the error in the title); without a password: a saved password that no longer works, or a network that needs one.
export function wifiRetryWithPassword(errorKey, hadPassword) {
    return hadPassword
        ? ['badPassword', 'badPasswordFormat', 'timeout'].includes(errorKey)
        : ['badPassword', 'needPassword'].includes(errorKey);
}

export async function connectWifiNetwork(net, password, opts = {}) {
    const st = wifiState;
    if (st.busySsid) return;
    st.busySsid = net.ssid;
    renderWifiList();
    showStatus(tr('sv.wifiConnecting', { ssid: net.ssid }));
    const res = await window.launcher.connectWifi(net.ssid, password || null, opts.hidden === true).catch(() => null);
    st.busySsid = null;
    if (res && res.ok) {
        if (st.rowError && st.rowError.ssid === net.ssid) { clearTimeout(st.rowErrorTimer); st.rowError = null; }
        showStatus(tr('sv.wifiConnected', { ssid: net.ssid }));
        // The focus moves with the network to the top of the re-sorted list (it is the active one now).
        if (settingsView === 'wifi') loadWifiList(undefined, { focusSsid: net.ssid }).catch(ignoreError);
        return;
    }
    const key = (res && res.errorKey) || 'failed';
    showStatus(tr(WIFI_ERROR_KEYS[key] || WIFI_ERROR_KEYS.failed), true);
    setWifiRowError(net.ssid, key);
    if (settingsView !== 'wifi') return;
    renderWifiList();
    // Wrong password → the keyboard again, the error in its title — only if the user is still in this subview.
    if (wifiRetryWithPassword(key, !!password)) {
        askWifiPassword(net, { errorKey: key === 'needPassword' ? undefined : key, hidden: opts.hidden === true });
    }
    // The list is reloaded either way (a failed attempt may have dropped / restored the previous connection).
    loadWifiList().catch(ignoreError);
}

// Hidden network: SSID (plain text) → password (masked, empty = open network) → connect with `hidden yes`.
export function askHiddenWifi() {
    openKeyboard({
        title: tr('sv.wifiHiddenSsidTitle'), initial: '', maxLength: 32, layout: 'full',
        ownerStates: wifiState.buttonStates,
        onCancel: () => { },
        onConfirm: (ssidText) => {
            const ssid = String(ssidText).trim();
            if (!ssid) return;
            askWifiPassword({ ssid }, { hidden: true });
        },
    });
}
