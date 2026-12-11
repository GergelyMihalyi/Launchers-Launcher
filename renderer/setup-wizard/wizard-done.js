// The setup wizard's "Done" step (renderer/setup-wizard/setup-wizard.js): the summary of the choices and the check of what is missing — the
// chosen but not installed launchers (□ installs them from Flathub in ONE transaction, `install-flatpaks`) and the missing system commands
// (□ installs them with the system package manager first — flatpak itself may be one of them). Background:
// docs/dev/renderer/settings.md#setup-wizard

import { btnGlyph } from '../controller/controller-labels.js';
import { feedback } from '../feedback.js';
import { tr } from '../i18n/i18n.js';
import { hostInstallRunning, runHostPackageInstall } from '../settings/system/settings-diagnostics.js';
import { showStatus } from '../toast.js';
import { esc, ignoreError, safeHtml, rawHtml } from '../util.js';
import { setupWizard, wizChoices, wizData, wizStep } from './setup-wizard.js';
import { wizGamesRelevant } from './wizard-games-folder.js';
import { renderWizStep } from './wizard-render.js';
import { wizStepInfo } from './wizard-steps.js';

// What the missing system commands are needed for (`REQUIRED_COMMANDS` of `lib/host-deps/selftest.js`) — literal i18n keys (checked by
// test/contracts/i18n-keys.test.js).
export const WIZ_CMD_PURPOSE = {
    pactl: 'wizard.cmdAudio',
    'kscreen-doctor': 'wizard.cmdMonitor',
    bluetoothctl: 'wizard.cmdBluetooth',
    flatpak: 'wizard.cmdFlatpak',
    git: 'wizard.cmdUpdate',
};

/** The batch install of the chosen launchers: null | { ids, names, pct, state: 'running' | 'done' | 'error', outcome }
 *  (`outcome` = `wizInstallOutcome` of the done push) */
let wizFlatpakInstall = null;
/** @param {typeof wizFlatpakInstall} v */
export function setWizFlatpakInstall(v) { wizFlatpakInstall = v; }

// The check of the "Done" step: the chosen but not installed launchers (names + the ids □ can install from Flathub) + the missing system
// commands. Pure (without `tr`) — test/setup-wizard/wizard-done.test.js.
export function wizCheckSummary(choices, data) {
    const catalog = (choices && Array.isArray(choices.catalog)) ? choices.catalog : [];
    const chosen = new Set((data && Array.isArray(data.addLaunchers)) ? data.addLaunchers : []);
    const selftest = (choices && Array.isArray(choices.selftest)) ? choices.selftest : [];
    const notInstalled = catalog.filter((c) => chosen.has(c.id) && c.installed === false);
    return {
        notInstalled: notInstalled.map((c) => c.name),
        installable: notInstalled.filter((c) => !!c.flathubId).map((c) => c.id),
        missingCommands: selftest.filter((r) => r && r.ok === false).map((r) => r.cmd),
        checked: selftest.length > 0,
    };
}

const wizFlatpakRunning = () => !!wizFlatpakInstall && wizFlatpakInstall.state === 'running';

/**
 * The batch install's outcome (the `flatpak-install-done` push of `install-flatpaks`): the names that got installed + the failed ones
 * grouped by reason (one group per i18n key, with the first one's params) — some may be installed even when others failed. A failure
 * without a per-app list (another install running) counts for every requested id. Pure (without `tr`) — test/setup-wizard/wizard-done.test.js.
 * @param {any} data @param {Array<{ id: string, name: string }>} catalog
 * @returns {{ installed: string[], failed: Array<{ names: string[], errorKey: string, params: Record<string, string> }> }}
 */
export function wizInstallOutcome(data, catalog) {
    const nameOf = (id) => (catalog.find((c) => c.id === id) || { name: String(id) }).name;
    const installed = (Array.isArray(data && data.installed) ? data.installed : []).map(nameOf);
    const perApp = Array.isArray(data && data.failed) && data.failed.length ? data.failed
        : (data && !data.ok ? (Array.isArray(data.ids) ? data.ids : []).filter((id) => !(data.installed || []).includes(id))
            .map((id) => ({ id, errorKey: data.errorKey, params: data.params, error: data.error })) : []);
    /** @type {Map<string, { names: string[], errorKey: string, params: Record<string, string> }>} */
    const groups = new Map();
    for (const f of perApp) {
        const errorKey = typeof f.errorKey === 'string' ? f.errorKey : 'err.installFailed';
        if (!groups.has(errorKey)) groups.set(errorKey, { names: [], errorKey, params: f.params || { error: String(f.error || '') } });
        groups.get(errorKey).names.push(nameOf(f.id));
    }
    return { installed, failed: [...groups.values()] };
}

/** The outcome's failed lines, worded. @param {{ failed: Array<{ names: string[], errorKey: string, params: Record<string, string> }> }} outcome */
const wizFailedLines = (outcome) => outcome.failed.map((g) =>
    tr('wizard.installLaunchersFailed', { names: g.names.join(', '), reason: tr(g.errorKey, g.params) }));

/** Is there anything □ installs on the "Done" step. */
export function wizDoneHasInstall() {
    const check = wizCheckSummary(wizChoices, wizData);
    return check.missingCommands.length > 0 || check.installable.length > 0;
}

/** The "Done" step's content. @param {HTMLElement} el */
export function renderWizDone(el) {
    const parts = [
        `${tr('wizard.sLaunchers')}: ${wizData.addLaunchers.length}`,
        ...(wizGamesRelevant(wizChoices.emuSetup, wizData.addLaunchers)
            ? [`${tr('wizard.sGames')}: ${wizData.romRoot || tr('wizard.vSkipped')}`] : []),
        `${tr('wizard.sMonitor')}: ${wizData.monitor || tr('wizard.vSkipped')}`,
        `${tr('wizard.sSink')}: ${wizData.sink ? tr('wizard.vChosen') : tr('wizard.vSkipped')}`,
        `${tr('wizard.sController')}: ${wizData.mainController ? (wizData.mainController.name || wizData.mainController.mac) : tr('wizard.vAny')}`,
    ];
    // What is installed / what is missing.
    const check = wizCheckSummary(wizChoices, wizData);
    const fi = wizFlatpakInstall;
    const checkLines = [];
    if (fi && fi.state === 'running') {
        checkLines.push(safeHtml`… ${tr('wizard.installingLaunchers', { names: fi.names, pct: fi.pct })}`);
    } else if (check.notInstalled.length) {
        checkLines.push(safeHtml`⚠ ${tr('wizard.checkNotInstalled', { names: check.notInstalled.join(', ') })}`);
        if (fi && fi.outcome) for (const line of wizFailedLines(fi.outcome)) checkLines.push(safeHtml`⚠ ${line}`);
        // the other way: a program already on the machine (AppImage, own build) gets its path on the launcher step
        checkLines.push(esc(tr('wizard.checkHavePath', { back: btnGlyph('back'), alt: btnGlyph('alt') })));
    }
    if (fi && fi.outcome && fi.outcome.installed.length) {
        checkLines.push(safeHtml`✓ ${tr('wizard.installedLaunchers', { names: fi.outcome.installed.join(', ') })}`);
    }
    if (check.missingCommands.length) {
        const list = check.missingCommands.map((c) => `${c} (${tr(WIZ_CMD_PURPOSE[c] || 'wizard.cmdOther')})`).join(', ');
        checkLines.push(safeHtml`⚠ ${tr('wizard.checkMissingCommands', { list })}`);
    }
    // □ = install the missing ones (the system packages with the password prompt of `runHostPackageInstall` of settings-diagnostics.js)
    if (hostInstallRunning) checkLines.push(safeHtml`… ${tr('wizard.installRunning')}`);
    else if (!wizFlatpakRunning() && (check.missingCommands.length || check.installable.length)) {
        checkLines.push(safeHtml`${btnGlyph('alt')} ${tr(check.missingCommands.length ? 'wizard.installMissing' : 'wizard.installLaunchers')}`);
    }
    if (!checkLines.length && check.checked) checkLines.push(safeHtml`✓ ${tr('wizard.checkAllOk')}`);
    el.innerHTML = safeHtml`<div class="settings-empty">${tr('wizard.doneSummary', { parts: parts.join(' · ') })}<br><br>`
        + (checkLines.length ? safeHtml`<span class="wiz-check">${rawHtml(checkLines.join('<br>'))}</span><br><br>` : '')
        + `${tr('wizard.doneToLauncher', { confirm: btnGlyph('confirm') })}`
        + safeHtml`${rawHtml(wizData.monitor ? safeHtml`<br><br>${tr('wizard.doneMonitorNote')}` : '')}</div>`;
}

// □ on the "Done" step: the missing system commands first (flatpak may be one of them), then the chosen launchers from Flathub.
export function wizInstallMissing() {
    if (wizStepInfo(wizStep).id !== 'done' || hostInstallRunning || wizFlatpakRunning()) return;
    const check = wizCheckSummary(wizChoices, wizData);
    if (!check.missingCommands.length && !check.installable.length) return;
    feedback('nav');
    if (check.missingCommands.length) {
        runHostPackageInstall((res) => {
            if (res && Array.isArray(res.selftest) && res.selftest.length) wizChoices.selftest = res.selftest;
            if (!setupWizard.isOpen()) return;
            wizInstallLaunchers();
            renderWizStep();
        }).catch(ignoreError);
    } else {
        wizInstallLaunchers();
    }
    renderWizStep(); // the "in progress" row
}

function wizInstallLaunchers() {
    const ids = wizCheckSummary(wizChoices, wizData).installable;
    if (!ids.length) return;
    const names = wizChoices.catalog.filter((c) => ids.includes(c.id)).map((c) => c.name).join(', ');
    wizFlatpakInstall = { ids, names, pct: 0, state: 'running', outcome: null };
    window.launcher.installFlatpaks(ids);
}

// Called by renderer/ipc/home-pushes.js on the flatpak-install-progress / -done pushes; only a batch's (`ids`) — the single install has `id`.
export function wizInstallProgress(data) {
    if (!data || !Array.isArray(data.ids) || !wizFlatpakRunning()) return;
    wizFlatpakInstall.pct = Math.max(wizFlatpakInstall.pct, Math.min(100, data.pct | 0));
    if (setupWizard.isOpen() && wizStepInfo(wizStep).id === 'done') renderWizStep();
}

export function wizInstallDone(data) {
    if (!data || !Array.isArray(data.ids)) return;
    const outcome = wizInstallOutcome(data, wizChoices.catalog || []);
    // The game folder for the new emulators (permission, BIOS, RetroArch scan) — when the wizard was already finished; otherwise
    // `finish-setup` applies it. Also after a partial success: the ones that got installed need it.
    if (data.ok || outcome.installed.length) window.launcher.refreshEmuSetup().catch(ignoreError);
    if (!wizFlatpakInstall) return;
    wizFlatpakInstall = { ...wizFlatpakInstall, state: data.ok ? 'done' : 'error', pct: data.ok ? 100 : wizFlatpakInstall.pct, outcome };
    const parts = [
        ...(outcome.installed.length ? [tr('wizard.installedLaunchers', { names: outcome.installed.join(', ') })] : []),
        ...wizFailedLines(outcome),
    ];
    showStatus(parts.join(' · ') || tr('li.failed'), !data.ok);
    if (!setupWizard.isOpen()) return;
    feedback(data.ok ? 'nav' : 'back');
    wizRefreshInstalled().catch(ignoreError);
}

// The catalog's fresh install state (the "not installed" line goes away).
async function wizRefreshInstalled() {
    const res = await window.launcher.listLauncherCatalog().catch(() => null);
    const catalog = res && res.ok ? res.items : null;
    if (!setupWizard.isOpen() || !catalog) return;
    const byId = new Map(catalog.map((c) => [c.id, c]));
    wizChoices.catalog = wizChoices.catalog.map((c) => byId.get(c.id) || c);
    renderWizStep();
}
