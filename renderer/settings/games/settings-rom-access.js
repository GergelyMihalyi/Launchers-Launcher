// Settings → Games → "ROM folder permissions" subview: the ROM folders NOT seen by the flatpak emulators' sandbox (`get-rom-access`) — one
// "Grant access" per row (`flatpak override --user --filesystem=<folder> <app>`, only for that one folder) — and below them the permissions
// granted earlier by the launcher (`flatpakGrants`), revocable. Both actions with a 2-step confirmation (the list subview's armed rows,
// like Power management): ✕ arms, ✕ executes. The launcher neither sees nor touches the user's own overrides (Flatseal).

import { tr } from '../../i18n/i18n.js';
import { showStatus } from '../../toast.js';
import { emptyState, ignoreError, safeHtml } from '../../util.js';
import { createListSubview } from '../settings-list-subview.js';
import { SETTINGS_VIEWS, settingsView } from '../settings.js';

let romAccessBusy = false;

// data: `{ ok, hidden: [{ source, name, appId, dir }], grants: [{ appId, path }] }`.
function romAccessRows(data) {
    const rows = [];
    data.hidden.forEach((h, i) => rows.push({
        id: 'grant', appId: h.appId, dir: h.dir, label: `${h.name} — ${h.dir}`, icon: '🔓',
        sectionKey: i === 0 ? 'sv.romAccessMissing' : undefined,
    }));
    data.grants.forEach((g, i) => rows.push({
        id: 'revoke', appId: g.appId, dir: g.path, label: `${g.appId} — ${g.path}`, icon: '↩',
        sectionKey: i === 0 ? 'sv.romAccessGranted' : undefined,
    }));
    return rows;
}

const romAccessView = createListSubview({
    id: 'rom-access',
    errorKey: 'sv.romAccessFailed',
    onOpen: () => { romAccessBusy = false; },
    load: async () => {
        const [access, grants] = await Promise.all([
            window.launcher.getRomAccess({ refresh: true }).catch(() => ({ ok: false, items: [] })),
            window.launcher.listRomGrants().catch(() => ({ ok: false, items: [] })),
        ]);
        return {
            ok: !!(access && access.ok && grants && grants.ok),
            hidden: ((access && access.items) || []).filter((it) => it && !it.visible),
            grants: (grants && grants.items) || [],
        };
    },
    rows: romAccessRows,
    head: (_data, rows) => (rows.length ? safeHtml`<div class="settings-subhead">${tr('sv.romAccessHint')}</div>` : ''),
    empty: () => emptyState(tr('sv.romAccessNone'), tr('sv.romAccessNoneHint')),
    busy: () => romAccessBusy,
    armed: { onConfirm: (row) => { runRomAccessAction(row).catch(ignoreError); } },
});

async function runRomAccessAction(row) {
    romAccessBusy = true;
    romAccessView.render();
    const call = row.id === 'grant' ? window.launcher.grantRomAccess : window.launcher.revokeRomAccess;
    const res = await call({ appId: row.appId, dir: row.dir }).catch(() => ({ ok: false }));
    romAccessBusy = false;
    const okKey = row.id === 'grant' ? 'toast.romAccessGranted' : 'toast.romAccessRevoked';
    showStatus(res && res.ok ? tr(okKey) : tr('toast.romAccessFailed'), !(res && res.ok));
    if (settingsView === 'rom-access') await romAccessView.reload();
}

SETTINGS_VIEWS['rom-access'] = { open: romAccessView.open, handle: romAccessView.handle };
