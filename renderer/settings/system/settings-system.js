// Settings → Power and network → "Power management": Power off / Reboot / Sleep — main calls `systemctl --no-ask-password <verb>`
// (whitelist, lib/system-power.js; polkit allows it without a password). A 2-step confirmation on the list subview's armed rows
// (`createArmedActionList`, shared with home/quick-power.js): 1st ✕ → "✕ AGAIN" (a 3 s timer resets it), 2nd ✕ → the actual IPC; ○/PS or ▲▼
// clears the arming at any time.

import { tr } from '../../i18n/i18n.js';
import { showStatus } from '../../toast.js';
import { safeHtml } from '../../util.js';
import { createListSubview } from '../settings-list-subview.js';
import { SETTINGS_VIEWS } from '../settings.js';

const POWER_ROWS = [
    { id: 'poweroff', labelKey: 'sv.powerOff', icon: '⏻' },
    { id: 'reboot', labelKey: 'sv.powerReboot', icon: '↻' },
    { id: 'suspend', labelKey: 'sv.powerSuspend', icon: '☾' },
];

export const powerView = createListSubview({
    id: 'power',
    rows: () => POWER_ROWS,
    head: () => safeHtml`<div class="settings-subhead">${tr('sv.powerHint')}</div>`,
    armed: {
        // The machine is about to power off/sleep, a success feedback is pointless — the armed list ALREADY played `feedback('launch')`.
        onConfirm: (row) => {
            showStatus(tr('sv.powerRunning'));
            window.launcher.systemAction(row.id);
        },
    },
});

SETTINGS_VIEWS['power'] = { open: powerView.open, handle: powerView.handle };
