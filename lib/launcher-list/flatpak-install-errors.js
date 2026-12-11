// @ts-check
'use strict';

// Why a `flatpak install` failed, as a reason the user can act on (no network / no disk space / not on Flathub / stalled / timed out):
// one table row per reason, matched against flatpak's error line (`LC_ALL=C`). Pure. Background:
// docs/dev/launchers/README.md#in-app-install

const { flatpakErrorLine } = require('../flatpak/flatpak-parse.js');

/**
 * The reasons recognized in flatpak's error line, first match wins. `errorKey` = the renderer's i18n key; `retry`: one automatic retry
 * may help (a network hiccup); `stopBatch`: the next apps of a batch would fail the same way, so they are not tried.
 * @type {ReadonlyArray<{ errorKey: string, re: RegExp, retry: boolean, stopBatch: boolean }>}
 */
const INSTALL_ERROR_RULES = Object.freeze([
    { errorKey: 'err.installNoSpace', re: /not enough disk space|no space left on device/i, retry: false, stopBatch: true },
    {
        errorKey: 'err.installNetwork',
        re: new RegExp([
            /resolv(e|ing)|name or service not known|could ?n['’]?t connect|could not connect|connection (refused|reset|timed out)/.source,
            /network is unreachable|no route to host|timeout was reached|operation timed out|unable to load summary/.source,
            /server returned status 5\d\d|\b(ssl|tls)\b/.source,
        ].join('|'), 'i'),
        retry: true,
        stopBatch: true,
    },
    { errorKey: 'err.installNotFound', re: /nothing matches|no remote refs found|not found/i, retry: false, stopBatch: false },
]);

/**
 * @typedef {{ errorKey: string, params?: Record<string, string>, error: string, retry: boolean, stopBatch: boolean }} InstallError
 */

/**
 * The reason of a failed `runFlatpak` result (`lib/flatpak/flatpak-cli.js`). `error` = the English text for the log (flatpak's own line); an
 * unrecognized one is shown as it is (`err.installFailed { error }`).
 * @param {{ code: number, out: string, timedOut?: boolean, stalled?: boolean }} res
 * @returns {InstallError}
 */
function classifyInstallError(res) {
    const line = flatpakErrorLine(res.out) || `exit code ${res.code}`;
    if (res.stalled) return { errorKey: 'err.installStalled', error: `no progress, stopped (${line})`, retry: false, stopBatch: false };
    if (res.timedOut) return { errorKey: 'err.installTimeout', error: `took too long, stopped (${line})`, retry: false, stopBatch: false };
    const rule = INSTALL_ERROR_RULES.find((r) => r.re.test(line));
    if (rule) return { errorKey: rule.errorKey, error: line, retry: rule.retry, stopBatch: rule.stopBatch };
    return { errorKey: 'err.installFailed', params: { error: line }, error: line, retry: false, stopBatch: false };
}

module.exports = { classifyInstallError, INSTALL_ERROR_RULES };
