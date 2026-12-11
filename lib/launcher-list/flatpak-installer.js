// @ts-check
'use strict';

// The in-app flatpak install of catalog launchers: the `flathub --user` remote (idempotent), then one `flatpak install --user -y` per app,
// in order, with one overall progress — one app's failure does not stop the others (unless the next ones would fail the same way). One
// install at a time — the single "Install" of a catalog row and the setup wizard's batch (the chosen, not installed emulators) share it.
// Background: docs/dev/launchers/README.md#in-app-install

const {
    FLATPAK_REMOTE_TIMEOUT_MS, FLATPAK_APP_INSTALL_IDLE_MS, FLATPAK_APP_INSTALL_MAX_MS, FLATPAK_INSTALL_RETRY_DELAY_MS,
} = require('../timings.js');
const { classifyInstallError } = require('./flatpak-install-errors.js');
const { createInstallBatch, createOverallProgress } = require('./flatpak-install-batch.js');

const FLATHUB_REPO_URL = 'https://dl.flathub.org/repo/flathub.flatpakrepo';

/**
 * The % of a `flatpak install -y` output line (one app's transaction). With several operations (the app + its runtime + extensions) every
 * operation counts 0→100 on its own, next to its counter (`Installing 2/3… 45%`) → (1 + 0.45) / 3; without a counter the line's own %.
 * @param {string} line
 * @returns {number | null}
 */
function installLinePct(line) {
    const text = String(line);
    const pcts = text.match(/(\d{1,3})\s*%/g);
    if (!pcts) return null;
    const pct = parseInt(pcts[pcts.length - 1], 10);
    if (!Number.isFinite(pct) || pct > 100) return null;
    const op = text.match(/\b(\d{1,3})\/(\d{1,3})\b/);
    const n = op ? Number(op[1]) : 0;
    const m = op ? Number(op[2]) : 0;
    if (!m || n < 1 || n > m) return pct;
    return Math.floor(((n - 1) * 100 + pct) / m);
}

/** @typedef {import('./flatpak-install-errors.js').InstallError} InstallError */
/** @typedef {import('./flatpak-install-batch.js').InstallResult} InstallResult */

/** @param {number} ms */
const defaultSleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * @param {Object} deps
 * @param {{ runFlatpak: typeof import('../flatpak/flatpak-cli.js').runFlatpak }} deps.flatpak `lib/flatpak/flatpak-cli.js`
 * @param {(msg: string) => void} deps.log
 * @param {(ms: number) => Promise<void>} [deps.sleep] the wait before the automatic retry (tests)
 */
function createFlatpakInstaller({ flatpak, log, sleep = defaultSleep }) {
    let busy = false;

    /**
     * One flatpak run; a network error is retried once (flatpak keeps what it already fetched).
     * @param {string[]} args @param {((s: string) => void) | null} onLine @param {number} timeoutMs @param {number} idleMs
     * @returns {Promise<InstallError | null>} null = success
     */
    async function runWithRetry(args, onLine, timeoutMs, idleMs) {
        for (let attempt = 0; ; attempt++) {
            const res = await flatpak.runFlatpak(args, onLine, timeoutMs, undefined, { idleMs });
            if (res.code === 0) return null;
            const err = classifyInstallError(res);
            if (!err.retry || attempt > 0) return err;
            log(`flatpak ${args[0]}: ${err.error} — retrying once`);
            await sleep(FLATPAK_INSTALL_RETRY_DELAY_MS);
        }
    }

    /**
     * Installs the apps one by one. The busy check is synchronous (a second call while one runs gets the error at once).
     * @param {string[]} appIds flatpak app IDs
     * @param {(pct: number) => void} [onProgress] the overall %, only rising
     * @param {(appId: string, update: { pct?: number, ok?: boolean }) => void} [onApp] one app's own % (rising) and its outcome — the
     *   top bar's download chips (lib/downloads/download-activity.js)
     * @returns {Promise<InstallResult>}
     */
    async function install(appIds, onProgress = () => {}, onApp = () => {}) {
        if (busy) {
            return { ok: false, installed: [], failed: [], errorKey: 'err.installBusy', error: 'an installation is already running' };
        }
        busy = true;
        log(`flatpak install: ${appIds.join(' ')}`);
        const batch = createInstallBatch(appIds, onApp);
        try {
            await installAll(appIds, batch, createOverallProgress(appIds.length, onProgress));
        } catch (err) {
            log(`flatpak install exception: ${err.message}`);
            batch.failRemaining({ errorKey: 'err.installFailed', params: { error: err.message }, error: err.message, retry: false, stopBatch: false });
        } finally {
            busy = false;
        }
        return batch.result();
    }

    /**
     * The `flathub` remote first (without it nothing can install), then the apps in order; a batch-stopping error fails the rest unrun.
     * @param {string[]} appIds @param {import('./flatpak-install-batch.js').InstallBatch} batch @param {(index: number, pct: number) => void} progress
     */
    async function installAll(appIds, batch, progress) {
        const remoteErr = await runWithRetry(['remote-add', '--user', '--if-not-exists', 'flathub', FLATHUB_REPO_URL], null,
            FLATPAK_REMOTE_TIMEOUT_MS, 0);
        if (remoteErr) {
            log(`flatpak remote-add FAILED: ${remoteErr.error}`);
            batch.failRemaining(remoteErr);
            return;
        }
        for (let i = 0; i < appIds.length; i++) {
            const err = await installOne(appIds[i], i, batch, progress);
            if (err && err.stopBatch) {
                batch.failRemaining(err);
                return;
            }
        }
    }

    /**
     * One app: its own rising % to `onApp`, the overall % through `progress`, the outcome into the batch.
     * @param {string} appId @param {number} index @param {import('./flatpak-install-batch.js').InstallBatch} batch
     * @param {(index: number, pct: number) => void} progress
     * @returns {Promise<InstallError | null>} null = installed
     */
    async function installOne(appId, index, batch, progress) {
        let lastOwn = 0;
        /** @param {string} line one whole output line (lib/flatpak/flatpak-cli.js `runFlatpak`) */
        const onLine = (line) => {
            const pct = installLinePct(line);
            if (pct === null) return;
            if (pct > lastOwn) {
                lastOwn = pct;
                batch.tellApp(appId, { pct });
            }
            progress(index, pct);
        };
        const err = await runWithRetry(['install', '--user', '-y', 'flathub', appId], onLine,
            FLATPAK_APP_INSTALL_MAX_MS, FLATPAK_APP_INSTALL_IDLE_MS);
        if (err) {
            log(`flatpak install FAILED: ${appId} — ${err.error}`);
            batch.fail(appId, err);
            return err;
        }
        batch.succeed(appId);
        log(`flatpak install OK: ${appId}`);
        return null;
    }

    return { install, isBusy: () => busy };
}

module.exports = { createFlatpakInstaller, installLinePct, FLATHUB_REPO_URL };
