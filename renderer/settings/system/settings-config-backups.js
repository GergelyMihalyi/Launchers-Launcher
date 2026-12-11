// Settings → System → "Settings backups": `lib/config/config.js` makes at most one `config.json.bak-<date>` a day (5 are kept); an earlier
// state can be restored from here (the pre-restore state goes into the `pre-restore` row). A 2-step confirmation on the list subview's
// armed rows; the 2nd ✕ = `restore-config-backup` → main restores and RELAUNCHES the launcher. Error → `config-restore-failed` push +
// toast.

import { tr } from '../../i18n/i18n.js';
import { showStatus } from '../../toast.js';
import { emptyState, safeHtml } from '../../util.js';
import { createListSubview } from '../settings-list-subview.js';
import { SETTINGS_VIEWS } from '../settings.js';

function configBackupLabel(b) {
    const kb = `${Math.max(1, Math.round(b.size / 1024))} KB`;
    if (b.kind === 'pre-restore') return tr('sv.backupPreRestore', { date: b.date, size: kb });
    return tr('sv.backupDaily', { date: b.date, size: kb });
}

export const configBackupsView = createListSubview({
    id: 'config-backups',
    errorKey: 'sv.backupListFailed',
    load: () => window.launcher.listConfigBackups(),
    rows: (res) => res.items.map((b) => ({ id: b.name, label: configBackupLabel(b) })),
    head: (_res, rows) => (rows.length ? safeHtml`<div class="settings-subhead">${tr('sv.backupHint')}</div>` : ''),
    empty: () => emptyState(tr('sv.backupNone'), tr('sv.backupNoneHint')),
    armed: {
        onConfirm: (row) => {
            showStatus(tr('sv.backupRestoring'));
            window.launcher.restoreConfigBackup(row.id);
        },
    },
});

SETTINGS_VIEWS['config-backups'] = { open: configBackupsView.open, handle: configBackupsView.handle };
