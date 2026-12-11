// Settings → Diagnostics subview. Collects the existing query IPCs (listMonitors/listAudioSinks/listBtDevices/listLauncherCatalog) on one
// screen, so on the kiosk machine the user can see without a terminal what the launcher detects. X = manual refresh; the two action rows:
// the bug-report package (first) and installing the missing commands. The query results → sections: settings-diagnostics-sections.js.

import { navList, stepIndex } from '../../controller/controller-edge.js';
import { currentTag, tr } from '../../i18n/i18n.js';
import { showStatus } from '../../toast.js';
import { $, ignoreError, safeHtml, rawHtml } from '../../util.js';
import { diagnosticsSections } from './settings-diagnostics-sections.js';
import { flatSectionItemCount, renderFlatSections, scrollSettingsFocusIntoView, setSubviewFrame } from '../settings-subview-kit.js';
import { SETTINGS_VIEWS, backToSettingsMenu, settingsView } from '../settings.js';

let diagSections = [];
let diagFocusIndex = 0;
let diagButtonStates = {};
// Is the install of the missing system packages (`install-host-packages`) running right now — shared by Diagnostics and the wizard's
// "Done" step.
export let hostInstallRunning = false;
// The device lists of the last refresh — the bug-report package takes them as they are shown (lib/bug-report/).
export let diagDevices = null;
let bugReportRunning = false;
// The saved package's path stays readable a while.
const BUG_REPORT_TOAST_MS = 8000;

// The install result → toast (i18n key + parameters + is it an error). Pure — test/settings/system/settings-diagnostics.test.js.
export function hostInstallToast(res) {
    if (!res) return { key: 'toast.hostInstallFailed', params: { list: '?' }, isError: true };
    if (res.error === 'nothing-missing') return { key: 'toast.hostInstallNothing', params: {}, isError: false };
    if (res.ok) return { key: 'toast.hostInstallOk', params: { list: (res.packages || []).join(', ') }, isError: false };
    const missing = (res.missingAfter || []).join(', ') || '?';
    if (res.error === 'unknown-distro') return { key: 'toast.hostInstallUnknownDistro', params: { list: missing }, isError: true };
    if (res.error === 'no-installer') return { key: 'toast.hostInstallNoInstaller', params: {}, isError: true };
    return { key: 'toast.hostInstallFailed', params: { list: missing }, isError: true };
}

// Installs the packages of the missing commands; the system's polkit dialog asks for the password. `onDone(res)` may redraw with the fresh
// selftest (`res.selftest`). Never throws.
export async function runHostPackageInstall(onDone) {
    if (hostInstallRunning) return;
    hostInstallRunning = true;
    showStatus(tr('toast.hostInstallRunning'));
    let res = null;
    try {
        res = await window.launcher.installHostPackages();
    } catch {
        res = null;
    }
    hostInstallRunning = false;
    const t = hostInstallToast(res);
    showStatus(tr(t.key, t.params), t.isError);
    if (onDone) onDone(res);
}

// The bug-report result → toast. Pure — test/settings/system/settings-diagnostics.test.js.
export function bugReportToast(res) {
    if (res && res.ok) return { key: 'toast.bugReportSaved', params: { file: res.file }, isError: false };
    return { key: 'toast.bugReportFailed', params: {}, isError: true };
}

// The log + the diagnostics + the filtered settings into one zip in the home folder. Never throws.
async function runBugReportExport() {
    if (bugReportRunning) return;
    bugReportRunning = true;
    let res = null;
    try {
        res = await window.launcher.exportBugReport({ devices: diagDevices });
    } catch {
        res = null;
    }
    bugReportRunning = false;
    const t = bugReportToast(res);
    showStatus(tr(t.key, t.params), t.isError, t.isError ? {} : { ms: BUG_REPORT_TOAST_MS });
    if (settingsView === 'diagnostics') renderDiagnostics();
}

// The action rows: the glyph before the text, "is it running" (→ a "…" badge), and what ✕ does.
const DIAG_ACTIONS = {
    'bug-report': {
        icon: '', running: () => bugReportRunning, runningKey: 'sv.diagSaving',
        run: () => runBugReportExport(),
    },
    'install-host-packages': {
        icon: '＋ ', running: () => hostInstallRunning, runningKey: 'sv.diagInstalling',
        run: () => runHostPackageInstall(() => {
            if (settingsView === 'diagnostics') refreshDiagnostics().catch(ignoreError);
        }),
    },
};

async function openDiagnosticsView() {
    // - the user may still hold the entering X.
    diagButtonStates = { cross: true };
    setSubviewFrame({ title: tr('menu.diagnostics'), hint: 'hint.refresh', skeleton: true });
    diagFocusIndex = 0;
    // the previous visit's rows must not be drawn / acted on (a bug report with the old devices) while the fresh ones load
    diagSections = [];
    await refreshDiagnostics();
}

async function refreshDiagnostics() {
    const [appInfo, timeline, selftest, monitors, sinks, headsets, controllers, catalog, romAccess] = await Promise.all([
        window.launcher.getAppInfo().catch(() => null),
        window.launcher.getStartupTimeline().catch(() => []),
        window.launcher.getSelftest().catch(() => []),
        window.launcher.listMonitors(),
        window.launcher.listAudioSinks(),
        window.launcher.listBtDevices('headset'),
        window.launcher.listBtDevices('controller'),
        window.launcher.listLauncherCatalog().catch(() => ({ ok: false, items: [] })),
        // a fresh query — the user may be looking here right after a permission change
        window.launcher.getRomAccess({ refresh: true }).catch(() => ({ ok: false, items: [] })),
    ]);
    if (settingsView !== 'diagnostics') return; // left the subview meanwhile
    diagDevices = { monitors, sinks, headsets, controllers, catalog, romAccess };
    diagSections = diagnosticsSections({ appInfo, timeline, selftest, monitors, sinks, headsets, controllers, catalog, romAccess });

    const total = diagItemCount();
    diagFocusIndex = total ? Math.min(diagFocusIndex, total - 1) : 0;
    renderDiagnostics();
}

function renderDiagItem(item) {
    const action = item.action && DIAG_ACTIONS[item.action];
    if (action) {
        const tag = action.running() ? ` ${currentTag(tr(action.runningKey), { paren: true })}` : '';
        return safeHtml`<span class="bt-name">${action.icon + item.text}</span>${rawHtml(tag)}`;
    }
    const tag = item.warn
        ? safeHtml` <span class="tag-warn">${item.tag || tr('sv.tagNotInstalled')}</span>`
        : (item.tag ? ` ${currentTag(item.tag, { paren: true })}` : '');
    return safeHtml`<span class="bt-name">${item.text}</span>${rawHtml(tag)}`;
}

function renderDiagnostics() {
    $('settingsContent').innerHTML = renderFlatSections(diagSections, diagFocusIndex, renderDiagItem);
    scrollSettingsFocusIntoView();
}

function diagItemCount() {
    return flatSectionItemCount(diagSections);
}

// The flat focus index → the section item (in the walk order of renderFlatSections).
function diagItemAt(index) {
    let i = 0;
    for (const section of diagSections) {
        if (section.ok === false) continue;
        for (const item of section.items) {
            if (i === index) return item;
            i++;
        }
    }
    return null;
}

function onDiagnosticsSelect() {
    const item = diagItemAt(diagFocusIndex);
    const action = item && item.action && DIAG_ACTIONS[item.action];
    if (action) {
        action.run().catch(ignoreError);
        if (settingsView === 'diagnostics') renderDiagnostics(); // the "…" badge
        return;
    }
    refreshDiagnostics().catch(ignoreError);
}

function handleDiagnosticsInput(gp) {
    const count = diagItemCount();
    navList(gp, diagButtonStates, {
        count,
        move: (d, repeated) => { diagFocusIndex = stepIndex(diagFocusIndex, d, count, repeated); renderDiagnostics(); },
        onSelect: onDiagnosticsSelect,
        onBack: () => backToSettingsMenu(gp),
    });
}

SETTINGS_VIEWS['diagnostics'] = { open: openDiagnosticsView, handle: handleDiagnosticsInput };
