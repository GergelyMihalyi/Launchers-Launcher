// The startup notice of a corrupt config.json rescued at this start (lib/config/config-boot.js → the boot state's `configRecovery`): one
// error toast once the startup splash is gone — restored from the backup of <date>, or (no intact backup) started with clean settings.
// Told once: main hands it to the first page load only. Background: docs/dev/infrastructure.md#config-store

import { tr } from '../i18n/i18n.js';
import { showStatusAfterSplash } from '../toast.js';

const CONFIG_TOAST_MS = 9000;

// The toast text of the boot state's `configRecovery` (`{ backupDate }` / null); `''` = nothing to tell.
/** @param {unknown} recovery @returns {string} */
export function configRecoveryMessage(recovery) {
    if (!recovery || typeof recovery !== 'object') return '';
    const date = /** @type {{ backupDate?: unknown }} */ (recovery).backupDate;
    return typeof date === 'string' && date ? tr('toast.configRestored', { date }) : tr('toast.configReset');
}

/** @param {unknown} [recovery] the boot state's value — an e2e scenario passes its own */
export function notifyConfigRecovery(recovery = window.launcher.initialConfigRecovery) {
    const msg = configRecoveryMessage(recovery);
    if (msg) showStatusAfterSplash(msg, true, { ms: CONFIG_TOAST_MS });
}
