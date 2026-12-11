// Settings → System → "Transfer settings" subview: exports the portable settings into a `~/launchers-launcher-settings-<date>.json` file (✕
// immediately) + imports such files found in the home folder (2-step confirmation: ✕ arms, ✕ imports — main writes the whitelisted keys and
// relaunches). See lib/config/config-transfer.js (what goes in / stays out).

import { formatBytes } from '../../format.js';
import { tr } from '../../i18n/i18n.js';
import { showStatus } from '../../toast.js';
import { emptyState, ignoreError, safeHtml } from '../../util.js';
import { createListSubview } from '../settings-list-subview.js';
import { SETTINGS_VIEWS, settingsView } from '../settings.js';

let transferBusy = false; // an import is running (main relaunches when it is done)

// data: `{ exports }` — the export files found in the home folder (a failed listing = none).
const transferView = createListSubview({
    id: 'settings-transfer',
    onOpen: () => { transferBusy = false; },
    load: async () => {
        const res = await window.launcher.listSettingsExports().catch(() => ({ ok: false, items: [] }));
        return { exports: res && res.ok ? res.items || [] : [] };
    },
    rows: (data) => [
        { id: '__export', label: tr('sv.transferExport'), icon: '📤', armed: false },
        ...data.exports.map((f, i) => ({
            id: f.name, label: `${f.name} (${formatBytes(f.size)})`, icon: '📥', sectionKey: i === 0 ? 'sv.transferImportSection' : undefined,
        })),
    ],
    head: () => safeHtml`<div class="settings-subhead">${tr('sv.transferHint')}</div>`,
    foot: (data) => (data.exports.length ? '' : emptyState(tr('sv.transferNone'), tr('sv.transferNoneHint'))),
    busy: () => transferBusy,
    armed: {
        onImmediate: () => { runTransferExport().catch(ignoreError); },
        onConfirm: (row) => {
            transferBusy = true;
            showStatus(tr('sv.transferImporting'));
            window.launcher.importSettings(row.id);
            transferView.render();
        },
    },
});

// main's `settings-import-failed` push (renderer/ipc/settings-pushes.js): no relaunch comes — the rows are back, ✕ works again.
export function onSettingsImportFailed() {
    showStatus(tr('toast.settingsImportFailed'), true);
    transferBusy = false;
    if (settingsView === 'settings-transfer') transferView.render();
}

async function runTransferExport() {
    const res = await window.launcher.exportSettings().catch(() => ({ ok: false }));
    showStatus(res && res.ok ? tr('toast.settingsExported', { name: res.name }) : tr('toast.settingsExportFailed'), !(res && res.ok), res && res.ok ? { ms: 4000 } : {});
    if (settingsView === 'settings-transfer') await transferView.reload();
}

SETTINGS_VIEWS['settings-transfer'] = { open: transferView.open, handle: transferView.handle };
