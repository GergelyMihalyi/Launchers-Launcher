// The startup notice of the missing system commands (lib/host-deps/selftest.js: pactl, flatpak, git …): one error toast once the startup
// splash is gone, pointing to Settings → System → Diagnostics, which lists them and can install them (user decision 2026-12-08). Only after
// the setup wizard — its Done step reports them itself. Background: docs/dev/infrastructure.md#host-dependencies

import { tr } from '../i18n/i18n.js';
import { showStatusAfterSplash } from '../toast.js';
import { ignoreError } from '../util.js';

const HOST_TOAST_MS = 9000;

// The missing command names of a `get-selftest` answer. Pure.
/** @param {unknown} results @returns {string[]} */
export function missingHostCommands(results) {
    return (Array.isArray(results) ? results : []).filter((r) => r && !r.ok && typeof r.cmd === 'string').map((r) => r.cmd);
}

export function notifyMissingHostCommands() {
    window.launcher.getSelftest().then((results) => {
        const missing = missingHostCommands(results);
        if (!missing.length) return;
        showStatusAfterSplash(tr('toast.hostCommandsMissing', { list: missing.join(', ') }), true, { ms: HOST_TOAST_MS });
    }).catch(ignoreError);
}
