// Settings → Controllers → "Main controller": which of the paired BT controllers starts the launcher (`mainController` key); main also
// writes it into a sidecar file (lib/sidecars/main-controller.js) read by the bt-trigger guard. Single choice: row 1 is "Any controller" (=
// null). ✕ = choose (does not close), ○/PS = back.

import { CONTROLLER_ICONS } from '../../controller/controller-icons.js';
import { tr } from '../../i18n/i18n.js';
import { safeHtml, rawHtml } from '../../util.js';
import { createListSubview } from '../settings-list-subview.js';
import { SETTINGS_VIEWS } from '../settings.js';

let mainControllerCurrentMac = null; // MAC of the currently chosen main controller (or null) — the `mainController` pref push sets it too
/** @param {typeof mainControllerCurrentMac} v */
export function setMainControllerCurrentMac(v) { mainControllerCurrentMac = v; }

// Row 1 is always "any" (mac: null); then the paired controllers, the connected ones first.
export const mainControllerView = createListSubview({
    id: 'main-controller',
    errorKey: 'sv.controllersFailed',
    load: async () => {
        const [current, res] = await Promise.all([
            window.launcher.getPref('mainController').catch(() => null),
            window.launcher.listBtDevices('controller'),
        ]);
        if (!res.ok) return { ok: false };
        mainControllerCurrentMac = current && current.mac ? current.mac.toUpperCase() : null;
        const controllers = [...res.items];
        controllers.sort((a, b) => (Number(b.connected) - Number(a.connected)) || a.name.localeCompare(b.name));
        return { ok: true, items: [{ mac: null, name: tr('sv.anyController'), type: null }, ...controllers] };
    },
    initialFocus: (rows) => rows.findIndex((r) => (r.mac || null) === mainControllerCurrentMac), // the current choice
    rowHtml: mainControllerRowHtml,
    onSelect: (row, ctx) => {
        if (!row) return;
        mainControllerCurrentMac = row.mac ? row.mac.toUpperCase() : null;
        window.launcher.setPref('mainController', row.mac ? { mac: row.mac, name: row.name, type: row.type || 'generic' } : { mac: null });
        ctx.render();
    },
});

/** @param {any} r @param {number} _i @param {any[]} rows */
function mainControllerRowHtml(r, _i, rows) {
    const selected = (r.mac || null) === mainControllerCurrentMac;
    const check = safeHtml`<span class="audio-current-tag">${selected ? tr('sv.selectedActive') : ''}</span>`;
    if (!r.mac) return safeHtml`<span class="bt-name">${tr('sv.anyController')}</span> ${rawHtml(check)}`;
    const icon = safeHtml`<span class="bt-icon">${rawHtml(CONTROLLER_ICONS[r.type] || CONTROLLER_ICONS.generic)}</span>`;
    const sameName = rows.filter((x) => x.mac && x.name === r.name).length > 1;
    const disamb = sameName ? safeHtml` <span class="bt-disamb">· ${r.mac.slice(-5)}</span>` : '';
    const conn = r.connected ? safeHtml` <span class="bt-disamb">· ${tr('sv.connectedNote')}</span>` : '';
    return safeHtml`${rawHtml(icon)}<span class="bt-name">${r.name}</span>${rawHtml(disamb)}${rawHtml(conn)} ${rawHtml(check)}`;
}

SETTINGS_VIEWS['main-controller'] = { open: mainControllerView.open, handle: mainControllerView.handle };
