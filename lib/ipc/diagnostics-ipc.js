// @ts-check
'use strict';

// IPC of the Settings → System → Diagnostics + Log subviews: log read/export, the bug-report package, logging renderer-side
// errors, startup timeline, version/platform info (+ the drift of install.sh's copies outside the repo), command self-test and installing
// missing system packages — and the renderer's other health reports next to its errors and startup mark: the input loop's heartbeat
// (lib/window/renderer-watchdog.js). The caller supplies the Electron-dependent data (versions, GPU status, the process metrics of the
// hourly `[resources]` log line it starts).

const os = require('os');
const path = require('path');
const { readLogTail, exportLog } = require('../log/log-lines.js');
const { writeBugReport } = require('../bug-report/bug-report.js');
const { plainJson, plainObject } = require('../validate.js');
const { dataHome } = require('../xdg.js');
const { formatClientErrorLine } = require('../log/client-error-log.js');
const { formatTimeline } = require('../startup/startup-timeline.js');
const { getFormatDrift } = require('../host-deps/format-drift.js');
const { getExecStats } = require('../exec.js');
const { createResourceLog } = require('../log/resource-log.js');
const { fatalPolicy } = require('../startup/fatal-policy.js');
const defaultSelftest = require('../host-deps/selftest.js');
const { checkInstalledCopies } = require('../update/installed-copies-check.js');
const { requireDeps } = require('./require-deps.js');

// The Log subview shows this many lines (levels filtered with L2/R2, lib/log/log-lines.js).
const LOG_VIEW_MAX_LINES = 500;

// The logs the bin/*.sh scripts write next to the main one, each after its rotated `.1` (both rotate at 1 MiB) — a log export and a bug
// report include them.
const defaultExtraLogs = () => ['launchers-launcher-watcher.log', 'launchers-launcher-bt-trigger.log']
    .flatMap((n) => [`${n}.1`, n]).map((n) => path.join(dataHome(), n));

// The Electron-dependent part of `get-app-info` (the Diagnostics "Version" section). `app` is injected — the module
// does not require Electron (stays testable in a sandbox).
/**
 * @param {{ app: { getVersion: () => string, getGPUFeatureStatus: () => any }, gpuReason?: string|null,
 *   ozone?: string, desktop?: string }} p
 */
function electronAppInfo({ app, gpuReason = null, ozone, desktop }) {
    return {
        version: app.getVersion(),
        electron: process.versions.electron,
        node: process.versions.node,
        chrome: process.versions.chrome,
        // 'enabled' = hardware GPU compositing; 'disabled_software' / 'unavailable_software' = CPU
        gpu: app.getGPUFeatureStatus().gpu_compositing,
        gpuReason,
        ozone,
        desktop,
    };
}

/**
 * @param {Object} deps
 * @param {import('../types.js').IpcMainLike} deps.ipcMain
 * @param {((msg: string) => void) & { warn: (msg: string) => void, error: (msg: string) => void }} deps.log
 * @param {(label: string, fn: () => Promise<any>) => Promise<{ ok: boolean, items: any[] }>} deps.safeList
 * @param {string} deps.logFile the main log
 * @param {string} deps.repoRoot the folder the app runs from (the installed copies are compared with its files)
 * @param {{ getAll: () => Record<string, any> }} deps.config the config store (the bug report filters it)
 * @param {string[]} [deps.extraLogs] further logs included in the export (default: the watcher's, the BT trigger's)
 * @param {() => Promise<any>} [deps.installedCopies] the drift report of install.sh's copies (default:
 *   lib/update/installed-copies-check.js on `repoRoot`)
 * @param {string} [deps.exportHeader] first line of the log export (default: version, Electron, machine)
 * @param {{ mark: (name: string) => boolean, list: () => any[] }} deps.startupTimeline
 * @param {{ beat: (state: { idle: boolean, hidden: boolean }) => void }} deps.rendererWatchdog the hang watchdog (`renderer-heartbeat`)
 * @param {() => Object} deps.appInfo the Electron-dependent part of `get-app-info` (versions, GPU, ozone, DE)
 * @param {(active: boolean) => void} deps.onHostInstall start/end of a package install (the foreground guard pauses
 *   meanwhile — the polkit password dialog has the focus; at the end it brings the launcher back)
 * @param {{ checkCommands: () => Promise<Array<{ cmd: string, ok: boolean }>> }} [deps.selftest]
 * @param {{ installMissingCommands: (o: { log: any }) => Promise<any> }} [deps.hostPackages] default: lazily
 *   `lib/host-deps/host-packages.js`
 * @param {() => any[]} [deps.appMetrics] Electron's `app.getAppMetrics` — given, the hourly `[resources]` log line starts
 *   (lib/log/resource-log.js); the tests leave it out
 * @param {() => Record<string, { count: number, maxMs: number }>} [deps.ipcBlocks] the IPC handlers that blocked the main
 *   process (`blockStats()` of lib/ipc/ipc-guard.js)
 */
function registerDiagnosticsIpc(deps) {
    const {
        ipcMain, log, safeList, logFile, repoRoot, config, startupTimeline, rendererWatchdog, appInfo, onHostInstall,
        extraLogs = defaultExtraLogs(), exportHeader = null, selftest = defaultSelftest, hostPackages = null, appMetrics = null,
        ipcBlocks = () => ({}), installedCopies = () => checkInstalledCopies({ repoDir: repoRoot }),
    } = deps;
    requireDeps(deps, ['ipcMain', 'log', 'safeList', 'logFile', 'repoRoot', 'config', 'startupTimeline', 'rendererWatchdog', 'appInfo',
        'onHostInstall'], 'registerDiagnosticsIpc');
    const fullAppInfo = async () => ({
        ...appInfo(),
        // external command outputs flagged as "format suspicious" during the session (lib/host-deps/format-drift.js)
        formatDrift: getFormatDrift(),
        // non-fatal unhandled rejections AFTER startup (lib/startup/fatal-policy.js)
        backgroundErrors: fatalPolicy.stats(),
        // the external commands spawned since start, per command (lib/exec.js)
        execStats: getExecStats(),
        // IPC handlers whose synchronous part stood the main process past IPC_SYNC_BLOCK_WARN_MS: count + max ms per channel
        ipcBlocks: ipcBlocks(),
        // the files install.sh copied out of the repo (the watcher script, the units, the menu icon) against the repo's — report-only
        installedCopies: await installedCopies(),
    });
    if (appMetrics) createResourceLog({ getAppMetrics: appMetrics, log }).start();
    // The last log lines — so on a kiosk machine without a terminal you can still see why something did not start.
    ipcMain.handle('read-log', () => safeList('Log read error',
        () => readLogTail(logFile, { maxLines: LOG_VIEW_MAX_LINES })));

    // The log(s) into one file in the home folder, for a bug report (Log subview □).
    ipcMain.handle('export-log', () => {
        const info = appInfo();
        const header = exportHeader || `Launchers Launcher ${info.version} · Electron ${info.electron} · ${os.hostname()}`;
        return exportLog({ logFile, extraLogs, header: [header] });
    });

    // The bug-report package (Diagnostics, first row) into the home folder. `devices` = the Diagnostics view's own query results
    // (displays, audio, BT, catalog, ROM access) — JSON-checked here, redacted with everything else (lib/bug-report/bug-report.js).
    ipcMain.handle('export-bug-report', async (event, payload) => writeBugReport({
        logFile, extraLogs, config: config.getAll(),
        diagnostics: {
            app: await fullAppInfo(),
            startupTimeline: startupTimeline.list(),
            selftest: await selftest.checkCommands(),
            devices: plainJson(payload && typeof payload === 'object' ? payload.devices : null),
        },
    }));

    // Renderer-side error into the log (renderer/errors.js).
    ipcMain.on('log-client-error', (event, payload) => {
        try {
            log.error(formatClientErrorLine(payload));
        } catch (err) {
            log(`log-client-error processing error: ${err.message}`);
        }
    });

    // Startup timeline: the renderer reports that the cards were drawn.
    ipcMain.on('startup-mark', (event, name) => {
        if (startupTimeline.mark(name) && name === 'launchersRendered') log(formatTimeline(startupTimeline.list()));
    });
    ipcMain.handle('get-startup-timeline', () => startupTimeline.list());

    // The input loop's heartbeat (renderer/heartbeat.js): `{ idle, hidden }` — anything else counts as a plain beat (it still proves the loop).
    ipcMain.on('renderer-heartbeat', (event, payload) => {
        const p = plainObject(payload) ? payload : {};
        rendererWatchdog.beat({ idle: p.idle === true, hidden: p.hidden === true });
    });

    ipcMain.handle('get-app-info', fullAppInfo);

    // The command self-test (`[{ cmd, ok }]`, cached, never throws — hence not `safeList`).
    ipcMain.handle('get-selftest', () => selftest.checkCommands());

    // Installs the packages of the missing system commands.
    ipcMain.handle('install-host-packages', async () => {
        onHostInstall(true);
        try {
            const pkgs = hostPackages || require('../host-deps/host-packages.js');
            return await pkgs.installMissingCommands({ log });
        } catch (err) {
            log.error(`[host-packages] exception: ${err.message}`);
            return { ok: false, error: 'install-failed', detail: err.message, packages: [], unmapped: [], missingAfter: [], selftest: [] };
        } finally {
            onHostInstall(false);
        }
    });
}

module.exports = { registerDiagnosticsIpc, electronAppInfo, defaultExtraLogs, LOG_VIEW_MAX_LINES };
