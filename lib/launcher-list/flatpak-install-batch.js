// @ts-check
'use strict';

// The bookkeeping of one flatpak install batch (lib/launcher-list/flatpak-installer.js): which apps got installed / failed, the result the
// caller gets, and the overall % across the apps. Pure — the flatpak runs stay in the installer.
// Background: docs/dev/launchers/README.md#in-app-install

/** @typedef {import('./flatpak-install-errors.js').InstallError} InstallError */
/** @typedef {{ appId: string, errorKey: string, params?: Record<string, string>, error: string }} FailedApp */
/**
 * @typedef {{ ok: boolean, installed: string[], failed: FailedApp[], errorKey?: string, params?: Record<string, string>, error?: string }}
 *   InstallResult `errorKey`/`params`/`error` = the first failure's (or the reason nothing was tried)
 */
/** @typedef {ReturnType<typeof createInstallBatch>} InstallBatch */

/**
 * The outcome of one install batch: which apps got installed / failed, each reported to `onApp` at once (a display callback never breaks
 * the install). `failRemaining` fails every app not decided yet (the remote failed, a batch-stopping error, an exception).
 * @param {string[]} appIds
 * @param {(appId: string, update: { pct?: number, ok?: boolean }) => void} onApp
 */
function createInstallBatch(appIds, onApp) {
    /** @type {string[]} */
    const installed = [];
    /** @type {FailedApp[]} */
    const failed = [];
    /** @param {string} appId @param {{ pct?: number, ok?: boolean }} update */
    const tellApp = (appId, update) => {
        try { onApp(appId, update); } catch { /* a display callback never breaks the install */ }
    };
    /** @param {string} appId @param {InstallError} err */
    const fail = (appId, err) => {
        failed.push({ appId, errorKey: err.errorKey, ...(err.params ? { params: err.params } : {}), error: err.error });
        tellApp(appId, { ok: false });
    };
    return {
        tellApp,
        fail,
        /** @param {string} appId */
        succeed(appId) {
            installed.push(appId);
            tellApp(appId, { ok: true });
        },
        /** @param {InstallError} err */
        failRemaining(err) {
            const done = new Set([...installed, ...failed.map((f) => f.appId)]);
            for (const appId of appIds) if (!done.has(appId)) fail(appId, err);
        },
        /** @returns {InstallResult} */
        result() {
            const first = failed[0];
            return {
                ok: failed.length === 0,
                installed,
                failed,
                ...(first ? { errorKey: first.errorKey, ...(first.params ? { params: first.params } : {}), error: first.error } : {}),
            };
        },
    };
}

/**
 * The overall % of a batch of `count` apps from one app's own % — reported only when it rises.
 * @param {number} count @param {(pct: number) => void} onProgress
 */
function createOverallProgress(count, onProgress) {
    let last = 0;
    /** @param {number} index the app's place in the batch @param {number} pct its own % */
    return (index, pct) => {
        const overall = Math.floor((index * 100 + pct) / count);
        if (overall > last) {
            last = overall;
            onProgress(overall);
        }
    };
}

module.exports = { createInstallBatch, createOverallProgress };
