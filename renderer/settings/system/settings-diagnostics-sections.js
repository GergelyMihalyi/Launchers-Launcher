// Settings → Diagnostics: the query results → the view's read-only sections (`{ title, ok, emptyText?, note?, items: [{ text, tag?,
// warn?, action? }] }`, in renderFlatSections' walk order): the bug report action, Version (GPU, platform, desktop, installed copies,
// spawn rate, background errors), the startup timeline, the command self-test, the devices, the catalog, the ROM folder access. A new
// query = a new section here; the view (state, actions, input): settings-diagnostics.js.

import { tr } from '../../i18n/i18n.js';

// `MARKS` of `lib/startup/startup-timeline.js` → i18n keys (as literals, so test/contracts/i18n-keys.test.js checks them).
// The `desktop` field of `get-app-info` (lib/desktop-env.js) → label (a proper noun, not translated).
const DIAG_DESKTOP_LABELS = { kde: 'KDE Plasma', gnome: 'GNOME', unknown: '?' };

const STARTUP_MARK_KEYS = {
    appReady: 'sv.stAppReady',
    outputsApplied: 'sv.stOutputsApplied',
    windowCreated: 'sv.stWindowCreated',
    windowShown: 'sv.stWindowShown',
    rendererLoaded: 'sv.stRendererLoaded',
    launchersRendered: 'sv.stLaunchersRendered',
    warmupDone: 'sv.stWarmupDone',
};

// How many of the most spawned external commands the Version section names.
const EXEC_TOP_SHOWN = 3;

// `get-app-info`'s `execStats` (lib/exec.js `getExecStats`) → the "External commands" row's rate per minute since start + the most
// spawned commands; `null` without data. Pure — test/settings/system/settings-diagnostics-sections.test.js.
export function execStatsSummary(stats) {
    if (!stats || typeof stats.total !== 'number') return null;
    const perMin = stats.total / Math.max(1, (Number(stats.elapsedMs) || 0) / 60000);
    const rate = perMin < 10 ? perMin.toFixed(1) : String(Math.round(perMin));
    const top = (Array.isArray(stats.commands) ? stats.commands : []).slice(0, EXEC_TOP_SHOWN).map((c) => c.cmd).join(', ');
    return { rate, top: top || '–' };
}

// `get-app-info`'s `installedCopies` (lib/update/installed-copies-check.js): copy id → its name (literals, for the i18n-keys test).
const INSTALLED_COPY_KEYS = {
    'watcher-script': 'sv.copyWatcherScript',
    'watcher-unit': 'sv.copyWatcherUnit',
    'bt-trigger-unit': 'sv.copyBtTriggerUnit',
    'desktop-entry': 'sv.copyDesktopEntry',
};
const INSTALLED_COPIES_TAG_KEYS = { 'up-to-date': 'sv.tagUpToDate', 'not-installed': 'sv.tagNotInstalled' };

// The "Installed copies" rows of the Version section: one status row — "not installed" (the repo runs without install.sh) is neutral —,
// and when some differ, a warning naming them + one row per fix command (report-only: the watcher's copy needs sudo). An older main
// without the field → no row. Pure — test/settings/system/settings-diagnostics-sections.test.js.
export function installedCopiesRows(report) {
    if (!report || typeof report.state !== 'string') return [];
    const names = (ids) => ids.map((id) => tr(INSTALLED_COPY_KEYS[id] || 'sv.diagUnknown')).join(', ');
    if (report.state !== 'differs') {
        return [{ text: tr('sv.diagInstalledCopies'), tag: tr(INSTALLED_COPIES_TAG_KEYS[report.state] || 'sv.diagUnknown') }];
    }
    const differing = (Array.isArray(report.copies) ? report.copies : []).filter((c) => c.status === 'differs').map((c) => c.id);
    return [
        { text: tr('sv.diagInstalledCopies'), tag: tr('sv.tagCopiesDiffer', { list: names(differing) }), warn: true },
        ...(Array.isArray(report.fixes) ? report.fixes : []).map((f) => ({ text: tr('sv.diagCopiesFix', { list: names(f.ids), cmd: f.cmd }) })),
    ];
}

// All queries of one refresh (settings-diagnostics.js `refreshDiagnostics`) → the sections.
export function diagnosticsSections({ appInfo, timeline, selftest, monitors, sinks, headsets, controllers, catalog, romAccess }) {
    const execSummary = appInfo ? execStatsSummary(appInfo.execStats) : null;

    return [
        {
            // First, so it is found: what to attach to a GitHub issue.
            title: tr('sv.diagReport'), ok: true, note: tr('sv.diagReportNote'),
            items: [{ text: tr('sv.diagBugReport'), action: 'bug-report' }],
        },
        {
            title: tr('sv.diagVersion'), ok: true, emptyText: tr('sv.diagUnknown'),
            items: appInfo ? [
                { text: 'Launchers Launcher', tag: 'v' + appInfo.version },
                { text: 'Electron', tag: appInfo.electron },
                { text: 'Node', tag: appInfo.node },
                // GPU acceleration — CPU rendering gets a warning badge.
                {
                    text: tr('sv.diagGpu'),
                    // 'auto' = turned off up front because of an earlier GPU failure at startup (lib/startup/gpu-fallback.js).
                    tag: appInfo.gpu === 'enabled' ? tr('sv.diagGpuOn')
                        : (appInfo.gpuReason === 'auto' ? tr('sv.diagGpuOffAuto') : tr('sv.diagGpuOff')),
                    warn: !!appInfo.gpu && appInfo.gpu !== 'enabled',
                },
                // Graphics platform (lib/startup/ozone-platform.js).
                ...(appInfo.ozone ? [{ text: tr('sv.diagOzone'), tag: appInfo.ozone === 'x11' ? 'X11' : 'Wayland' }] : []),
                // Desktop environment (lib/desktop-env.js).
                ...(appInfo.desktop ? [{ text: tr('sv.diagDesktop'), tag: DIAG_DESKTOP_LABELS[appInfo.desktop] || appInfo.desktop }] : []),
                // The files install.sh copied out of the repo (the watcher in /usr/local/bin, the units, the menu icon) against the repo's.
                ...installedCopiesRows(appInfo.installedCopies),
                // How often the launcher runs external commands (lib/exec.js) — a background poller gone wild shows here first.
                ...(execSummary ? [{ text: tr('sv.diagExecRate'), tag: tr('sv.diagExecRateTag', execSummary) }] : []),
                // Non-fatal main-process errors after startup (lib/startup/fatal-policy.js) — details in the Log.
                ...(appInfo.backgroundErrors && appInfo.backgroundErrors.count > 0 ? [{
                    text: tr('sv.diagBackgroundErrors'), tag: String(appInfo.backgroundErrors.count), warn: true,
                }] : []),
            ] : [],
        },
        {
            // Startup timeline (lib/startup/startup-timeline.js) — ms since process start; the same goes into the log as a `[startup] …` line.
            title: tr('sv.diagStartup'), ok: true, emptyText: tr('sv.diagUnknown'),
            items: (Array.isArray(timeline) ? timeline : []).map((m) => ({
                text: tr(STARTUP_MARK_KEYS[m.name] || 'sv.diagUnknown'),
                tag: `${(m.ms / 1000).toFixed(2)} s`,
            })),
        },
        {
            // Command self-test — are the external commands the launcher calls available. A missing row is `warn` (red badge).
            title: tr('sv.diagCommands'), ok: true, emptyText: tr('sv.diagUnknown'),
            // If something is missing, a last "Install missing" row (✕ = install).
            items: [
                ...(selftest || []).map((r) => ({
                    text: r.cmd,
                    tag: r.ok ? tr('sv.tagOk') : tr('sv.tagMissing'),
                    warn: !r.ok,
                })),
                ...((selftest || []).some((r) => !r.ok)
                    ? [{ text: tr('sv.diagInstallMissing'), action: 'install-host-packages' }] : []),
                // The command succeeded but the parser found nothing in its output (lib/host-deps/format-drift.js) — typically a format change after a
                // distro/DE update.
                ...((appInfo && Array.isArray(appInfo.formatDrift)) ? appInfo.formatDrift : []).map((d) => ({
                    text: d.probe, tag: tr('sv.tagFormatChanged'), warn: true,
                })),
            ],
        },
        {
            title: tr('sv.diagDisplays'), ok: monitors.ok, emptyText: tr('sv.noMonitors'),
            items: (monitors.items || []).map((m) => ({ text: m.label, tag: m.active ? tr('sv.tagActive') : null })),
        },
        {
            title: tr('sv.diagAudio'), ok: sinks.ok, emptyText: tr('sv.noSinks'),
            items: (sinks.items || []).map((s) => ({ text: s.description, tag: s.isDefault ? tr('sv.tagActive') : null })),
        },
        {
            title: tr('menu.bt-headset'), ok: headsets.ok, emptyText: tr('sv.diagNoPaired'),
            items: (headsets.items || []).map((d) => ({ text: d.name, tag: d.connected ? tr('sv.tagConnected') : null })),
        },
        {
            title: tr('sv.diagBtController'), ok: controllers.ok, emptyText: tr('sv.diagNoPaired'),
            items: (controllers.items || []).map((d) => {
                const bat = d.battery != null ? ` ${d.battery}%` : '';
                return { text: d.name, tag: d.connected ? `${tr('sv.tagConnected')}${bat}` : null };
            }),
        },
        {
            title: tr('sv.diagCatalog'), ok: catalog.ok, emptyText: tr('sv.diagEmptyCatalog'),
            items: (catalog.items || []).map((e) => ({
                text: e.name,
                tag: e.active ? tr('sv.tagActive') : (e.installed ? tr('sv.tagInstalledBare') : null),
                warn: !e.active && e.installed === false,
            })),
        },
        {
            // Whether the flatpak emulators' ROM folders are visible from the sandbox — what is not, the emulator cannot find either ("file not found"),
            // although the Games panel lists it.
            title: tr('sv.diagRomAccess'), ok: romAccess.ok, emptyText: tr('sv.diagRomAccessNone'),
            items: (romAccess.items || []).map((r) => ({
                text: `${r.name}: ${r.dir}`,
                tag: r.visible ? tr('sv.tagOk') : tr('sv.tagNoAccess'),
                warn: !r.visible,
            })),
        },
    ];
}
