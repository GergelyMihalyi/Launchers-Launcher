// The HTML of a Bluetooth device subview's list (settings-bt.js): the paired devices, the "search" row, the found ones, the pairing
// question, and (controllers) the wired pads. Pure apart from `tr` and the Gamepad API read of the wired pads.

import { classifyController } from '../../../shared/controller-id.js';
import { CONTROLLER_ICONS } from '../../controller/controller-icons.js';
import { btnGlyph } from '../../controller/controller-labels.js';
import { tr } from '../../i18n/i18n.js';
import { loadingBlock, safeHtml, rawHtml } from '../../util.js';
import { isBtForgetArmed } from './settings-bt-forget.js';
import { btPairPromptHtml } from './settings-bt-pair.js';

// Controller type icons: `CONTROLLER_ICONS` (renderer/controller/controller-icons.js, shared with the home-screen controller badge). Type:
// `classifyController()` (controller-id.js).

const BT_BRAND_LABEL = { dualsense: 'PS', dualshock: 'PS', xbox: 'Xbox', generic: '' };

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

/**
 * @param {'headset' | 'controller'} kind @param {any} st the kind's `btState` entry @param {Array<any>} rows its navigation rows
 * @returns {string}
 */
export function btListHtml(kind, st, rows) {
    const isController = kind === 'controller';
    const nameCounts = {};
    st.list.forEach((d) => { nameCounts[d.name] = (nameCounts[d.name] || 0) + 1; });

    let html = '';
    if (!st.list.length && !st.scanning && !(st.found || []).length) {
        // The paired list is empty, but the "search" row is still needed — not a full emptyState.
        html += safeHtml`<div class="settings-item settings-item-readonly"><span class="bt-name">${tr(isController ? 'sv.noPairedController' : 'sv.noPairedHeadset')}</span></div>`;
    }

    rows.forEach((row, i) => {
        // a pairing question on screen holds the input — no list row looks selectable meanwhile
        const focused = i === st.focusIndex && !st.prompt ? 'focused' : '';
        if (row.type === 'device') {
            const device = row.device;
            const icon = isController
                ? safeHtml`<span class="bt-icon">${rawHtml(CONTROLLER_ICONS[device.type] || CONTROLLER_ICONS.generic)}</span>`
                : '';
            let disamb = device.customName && device.btName ? safeHtml` <span class="bt-disamb">· ${device.btName}</span>` : '';
            if (nameCounts[device.name] > 1) {
                const brand = BT_BRAND_LABEL[device.type] || '';
                disamb += safeHtml` <span class="bt-disamb">· ${brand ? brand + ' · ' : ''}${device.mac.slice(-5)}</span>`;
            }
            let tag = '';
            const armed = isBtForgetArmed(device.mac) ? ' armed' : '';
            if (st.busyMac === device.mac) {
                tag = ' <span class="audio-current-tag">...</span>';
            } else if (armed) {
                tag = safeHtml` <span class="audio-current-tag">${tr('sv.btForgetConfirm', { btn: btnGlyph('menu') })}</span>`;
            } else if (device.connected) {
                const bat = (device.battery != null) ? ` ${device.battery}%` : '';
                tag = safeHtml` <span class="audio-current-tag">${tr('sv.active')}${bat}</span>`;
            }
            html += safeHtml`<div class="settings-item ${focused}${armed}">${rawHtml(icon)}<span class="bt-name">${device.name}</span>${rawHtml(disamb)}${rawHtml(tag)}</div>`;
        } else if (row.type === 'scan') {
            html += safeHtml`<div class="settings-subhead">${tr('sv.btNewDevice')}</div>`;
            html += safeHtml`<div class="settings-item ${focused}"><span class="bt-name">${tr('sv.btScan')}</span></div>`;
        } else if (row.type === 'found') {
            // a header before the first found row
            const firstFound = rows.findIndex((r) => r.type === 'found');
            if (i === firstFound) html += safeHtml`<div class="settings-subhead">${tr('sv.btFoundHead')}</div>`;
            const f = row.found;
            const ficon = isController ? safeHtml`<span class="bt-icon">${rawHtml(CONTROLLER_ICONS[classifyController(f.name)] || CONTROLLER_ICONS.generic)}</span>` : '';
            const tag = st.busyMac === f.mac ? ' <span class="audio-current-tag">...</span>' : '';
            html += safeHtml`<div class="settings-item ${focused}">${rawHtml(ficon)}<span class="bt-name">${f.name}</span> <span class="bt-disamb">· ${f.mac.slice(-5)}</span>${rawHtml(tag)}</div>`;
        }
    });

    html += btPairPromptHtml(kind);

    if (st.scanning) {
        html += safeHtml`<div class="settings-subhead">${tr('sv.btNewDevice')}</div>`;
        html += safeHtml`<div class="settings-item-readonly">${tr('sv.btScanning')}</div>`;
        html += loadingBlock('sm', { immediate: true });
    }

    if (isController) {
        const usb = usbOnlyControllers(st.list);
        if (usb.length) {
            html += safeHtml`<div class="settings-subhead">${tr('sv.usbWired')}</div>`;
            html += usb.map((u) => safeHtml`
                <div class="settings-item settings-item-readonly">
                    <span class="bt-icon">${rawHtml(CONTROLLER_ICONS[u.type] || CONTROLLER_ICONS.generic)}</span><span class="bt-name">${u.name}</span>
                    <span class="audio-current-tag">USB</span>
                </div>
            `).join('');
        }
    }

    return html;
}
