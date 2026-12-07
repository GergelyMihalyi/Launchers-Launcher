// First-start setup wizard (language / keyboard / launchers / game folder / startup monitor / audio device / main controller): a standalone
// overlay (#setupOverlay) with the .settings-* CSS, NOT a Settings subview. It ONLY records the choices, the `finish-setup` IPC applies
// them (the language is previewed live). The core: the step sequence, the overlay, the list steps, the input; the keyboard / launcher /
// game folder / main controller / "Done" steps live in their own files of this folder. Background:
// docs/dev/renderer/settings.md#setup-wizard

import { BTN, edge, navList, stepIndex } from '../controller/controller-edge.js';
import { controlsHelpGridHtml } from '../controller/controller-help.js';
import { CONTROLLER_ICONS } from '../controller/controller-icons.js';
import { btnGlyph, btnIcon } from '../controller/controller-labels.js';
import { feedback } from '../feedback.js';
import { setSuppressLaunchersToast } from '../home/card-menu.js';
import { applyStaticLabels } from '../i18n/i18n-static-labels.js';
import { LANGUAGES, LANG_LABELS, activeLanguage, currentTag, setActiveLanguage, tr } from '../i18n/i18n.js';
import { sortLauncherCatalog } from '../settings/settings-launchers.js';
import { SETTINGS_VIEWS, closeSettings } from '../settings/settings.js';
import { HOME_EDGE_KEYS, buttonStates, homeView } from '../state.js';
import { showStatus } from '../toast.js';
import { $, createOverlay, emptyState, esc } from '../util.js';
import { wizControllerRows } from './wizard-controller.js';
import { renderWizDone, setWizFlatpakInstall, wizDoneHasInstall, wizInstallMissing } from './wizard-done.js';
import { wizGamesBrowser, wizGamesRelevant, wizGamesRows } from './wizard-games-folder.js';
import { wizKeyboardPreview, wizKeyboardRows } from './wizard-keyboard.js';
import { wizLauncherRows, wizPathFlow } from './wizard-launchers.js';

// The "real" steps + the frame (welcome/done). wizStepInfo() is pure (does not call tr() — the renderer resolves the label with
// `wizStepLabel(id)`). Tested. The `controls` (button-layout help) frame step: nothing to choose, it does not count. The `games` step
// is skipped (both ways, and in the counter) when no chosen launcher reads the game folder (wizard-games-folder.js).
export const WIZ_SEQ = ['welcome', 'language', 'keyboard', 'launchers', 'games', 'monitor', 'sink', 'controller', 'controls', 'done'];
export const WIZ_REAL = ['language', 'keyboard', 'launchers', 'games', 'monitor', 'sink', 'controller'];
const WIZ_LABEL_KEY = {
    language: 'wizard.stepLanguage',
    keyboard: 'wizard.stepKeyboard',
    launchers: 'wizard.stepLaunchers',
    games: 'wizard.stepGames',
    monitor: 'wizard.stepMonitor',
    sink: 'wizard.stepSink',
    controller: 'wizard.stepController',
    controls: 'wizard.stepControls',
    done: 'wizard.done',
};

// stepIndex -> { id, counter } — counter e.g. "2 / 5" for the real steps (the `skipped` ones not counted), '' for the frame.
export function wizStepInfo(stepIndex, skipped = []) {
    const id = WIZ_SEQ[Math.max(0, Math.min(WIZ_SEQ.length - 1, stepIndex))] || 'welcome';
    const real = WIZ_REAL.filter((s) => !skipped.includes(s));
    const ri = real.indexOf(id);
    return { id, counter: ri === -1 ? '' : `${ri + 1} / ${real.length}` };
}

// The next / previous step index, over the `skipped` steps. Pure — tested.
export function wizStepFrom(from, dir, skipped = []) {
    let next = from;
    do {
        next = Math.max(0, Math.min(WIZ_SEQ.length - 1, next + dir));
    } while (skipped.includes(WIZ_SEQ[next]) && next > 0 && next < WIZ_SEQ.length - 1);
    return next;
}

// The step's label from `tr()` (called by the renderer; wizStepInfo stays pure).
export function wizStepLabel(id) {
    return tr(WIZ_LABEL_KEY[id] || 'wizard.intro');
}

let wizIsRerun = false;
export let wizStep = 0;
/** @param {typeof wizStep} v */
export function setWizStep(v) { wizStep = v; }
export let wizFocus = 0;
/** @param {typeof wizFocus} v */
export function setWizFocus(v) { wizFocus = v; }
export let wizData = { language: null, addLaunchers: [], launcherVariants: {}, romRoot: null, monitor: null, sink: null, mainController: null };
export let wizChoices = {
    monitors: [], sinks: [], controllers: [], catalog: [], selftest: [], emuSetup: null,
    monitorsOk: true, sinksOk: true, controllersOk: true, // false on `{ ok:false }` of `list-*`
};
let wizLangAtOpen = null;  // the starting language — restored on ○ in a re-run

// The explanatory line of a list step when there is nothing to choose: tells "empty" apart from "query failed" (headless start / missing
// kscreen-doctor / pactl). Returns `tr` keys (the renderer resolves them) — so the helper stays pure and test/setup-wizard/setup-wizard.test.js can check
// at key level.
export function wizListNote(stepId, choices) {
    const map = {
        monitor: ['monitors', 'wizard.noteMonitorEmpty', 'wizard.noteMonitorFail'],
        sink: ['sinks', 'wizard.noteSinkEmpty', 'wizard.noteSinkFail'],
        controller: ['controllers', 'wizard.noteControllerEmpty', 'wizard.noteControllerFail'],
    };
    const entry = map[stepId];
    if (!entry) return '';
    const [key, emptyKey, failKey] = entry;
    if (((choices && choices[key]) || []).length) return '';
    return (choices && choices[key + 'Ok'] === false) ? failKey : emptyKey;
}

// Lifecycle on the shared `createOverlay` (renderer/util.js).
export const setupWizard = createOverlay({
    elementId: 'setupOverlay',
    // Re-run: entered from the menu with X — while it is held, no immediate choice. First start: the wizard comes up by itself, no held button
    // → empty state.
    enterStates: (isRerun) => (isRerun ? { cross: true } : {}),
    // The main nav's buttonStates were not updated while the wizard was open — sync with the physical state so a still pressed X/PS does not
    // launch a card / quit.
    syncOnClose: () => ({ states: buttonStates, keys: HOME_EDGE_KEYS }),
    onOpen: (isRerun) => { loadSetupWizard(isRerun); },
});

export function openSetupWizard(isRerun) { setupWizard.open(isRerun); }

// The steps skipped with the current choices.
function wizSkippedSteps() {
    return wizGamesRelevant(wizChoices.emuSetup, wizData.addLaunchers) ? [] : ['games'];
}

async function loadSetupWizard(isRerun) {
    if (wizPathFlow) wizPathFlow.reset();
    if (wizGamesBrowser) wizGamesBrowser.reset();
    setWizFlatpakInstall(null);
    wizIsRerun = !!isRerun;
    wizStep = 0;
    wizFocus = 0;
    wizLangAtOpen = activeLanguage();
    wizData = { language: activeLanguage(), addLaunchers: [], launcherVariants: {}, romRoot: null, monitor: null, sink: null, mainController: null };
    renderWizStep();

    // Per-promise catch: one failed query must not blank the whole wizard.
    const [mRes, sRes, cRes, dispCfg, mc, catalog, selftest, emuSetup] = await Promise.all([
        window.launcher.listMonitors().catch(() => ({ ok: false, items: [] })),
        window.launcher.listAudioSinks().catch(() => ({ ok: false, items: [] })),
        window.launcher.listBtDevices('controller').catch(() => ({ ok: false, items: [] })),
        window.launcher.getDisplayConfig().catch(() => ({})),
        window.launcher.getPref('mainController').catch(() => null),
        window.launcher.listLauncherCatalog().catch(() => []),
        window.launcher.getSelftest().catch(() => []),
        window.launcher.getEmuSetup().catch(() => null),
    ]);
    if (!setupWizard.isOpen()) return;

    // Catalog: the same order as Settings → Launchers (renderer/settings/settings-launchers.js).
    wizChoices.catalog = sortLauncherCatalog(catalog);
    // Checked by default: the INSTALLED common ones (steam/heroic/retroarch). Already active (`active`) launchers are checked too (re-run) —
    // `finish-setup` skips the existing ones. For a dual-variant entry `installed` may also be a string ('native'/'flatpak'/'both').
    wizData.addLaunchers = wizChoices.catalog
        .filter((c) => c.active || (c.common && !!c.installed))
        .map((c) => c.id);

    wizChoices.monitors = Array.isArray(mRes.items) ? mRes.items : [];
    wizChoices.monitorsOk = mRes.ok !== false;
    wizChoices.sinks = Array.isArray(sRes.items) ? sRes.items : [];
    wizChoices.sinksOk = sRes.ok !== false;
    wizChoices.controllers = Array.isArray(cRes.items) ? cRes.items : [];
    wizChoices.controllersOk = cRes.ok !== false;
    wizChoices.selftest = Array.isArray(selftest) ? selftest : [];
    wizChoices.emuSetup = emuSetup && emuSetup.ok ? emuSetup : null;
    wizData.romRoot = (wizChoices.emuSetup && wizChoices.emuSetup.romRoot) || null;
    wizData.monitor = (dispCfg && dispCfg.monitor) || null;
    wizData.sink = (dispCfg && dispCfg.sink) || null;
    wizData.mainController = mc || null;
    renderWizStep();
}

export function closeSetupWizard(gp) { setupWizard.close(gp); }

// The selectable rows of the current step: { label, sub?, chosen?, check?, onSelect }.
/**
 * The rows of the wizard's current step.
 * @returns {Array<{ label: string, sub?: string, icon?: string, check?: boolean, chosen?: boolean, onSelect: () => void, onAlt?: () => void, altKey?: string }>}
 */
export function wizRows() {
    const { id } = wizStepInfo(wizStep);
    if (id === 'language') {
        return LANGUAGES.map((lang) => ({
            label: LANG_LABELS[lang] || lang,
            chosen: wizData.language === lang,
            onSelect: () => {
                wizData.language = lang;
                setActiveLanguage(lang);              // live preview
                window.launcher.setPref('language', lang);   // persists immediately too
                wizNext();
            },
        }));
    }
    if (id === 'launchers') return wizLauncherRows();
    if (id === 'games') return wizGamesRows();
    if (id === 'monitor') {
        return [
            ...wizChoices.monitors.map((m) => ({
                label: m.label, chosen: wizData.monitor === m.name,
                onSelect: () => { wizData.monitor = m.name; wizNext(); },
            })),
            { label: tr('wizard.skip'), onSelect: () => { wizData.monitor = null; wizNext(); } },
        ];
    }
    if (id === 'sink') {
        return [
            ...wizChoices.sinks.map((s) => ({
                label: s.description || s.name, chosen: wizData.sink === s.name,
                onSelect: () => { wizData.sink = s.name; wizNext(); },
            })),
            { label: tr('wizard.skip'), onSelect: () => { wizData.sink = null; wizNext(); } },
        ];
    }
    if (id === 'keyboard') return wizKeyboardRows();
    if (id === 'controller') return wizControllerRows();
    return [];
}

// The intro line above a list step's rows; a step's preview under its rows (for the focused row).
const WIZ_STEP_NOTE = { keyboard: 'wizard.keyboardHint', launchers: 'wizard.launchersHint', games: 'wizard.gamesHint' };
const WIZ_STEP_PREVIEW = { keyboard: (focus) => wizKeyboardPreview(focus) };

export function renderWizStep() {
    const info = wizStepInfo(wizStep, wizSkippedSteps());
    const label = wizStepLabel(info.id);
    $('setupPanelTitle').textContent = info.counter
        ? tr('wizard.title', { counter: info.counter, label })
        : label;

    const el = $('setupContent');
    if (info.id === 'welcome') {
        // the logo (wordmark) above the intro; a static, trusted markup — the alt is empty (decorative, the title says the name)
        el.innerHTML = `<img class="wizard-logo" src="assets/logo/logo-wordmark.svg" alt="">${emptyState(tr('wizard.welcome'))}`;
        wizHint(false);
        return;
    }
    if (info.id === 'controls') {
        el.innerHTML = `<div class="changelog-para">${esc(tr('wizard.controlsIntro'))}</div>${controlsHelpGridHtml()}`;
        wizHint(false);
        return;
    }
    if (info.id === 'done') {
        renderWizDone(el);
        wizHint(false);
        return;
    }

    const rows = wizRows();
    const noteKey = wizListNote(info.id, wizChoices);
    const noteHtml = noteKey ? emptyState(tr(noteKey)) : '';
    const stepNote = WIZ_STEP_NOTE[info.id] ? `<div class="changelog-para">${esc(tr(WIZ_STEP_NOTE[info.id], { alt: btnGlyph('alt') }))}</div>` : '';
    if (!rows.length) {
        el.innerHTML = noteHtml || emptyState(tr('wizard.noneChoosable', { confirm: btnGlyph('confirm') }));
    } else {
        if (wizFocus >= rows.length) wizFocus = rows.length - 1;
        el.innerHTML = noteHtml + stepNote + rows.map((r, i) => {
            const box = r.check === true ? '☑ ' : (r.check === false ? '☐ ' : '');
            const icon = r.icon
                ? `<span class="bt-icon">${CONTROLLER_ICONS[r.icon] || CONTROLLER_ICONS.generic}</span>` : '';
            const sub = r.sub ? ` <span class="bt-disamb">${esc(r.sub)}</span>` : '';
            const tag = r.chosen ? ` ${currentTag(tr('wizard.current'))}` : '';
            return `<div class="settings-item ${i === wizFocus ? 'focused' : ''}">${box}${icon}<span class="bt-name">${esc(r.label)}</span>${sub}${tag}</div>`;
        }).join('') + (WIZ_STEP_PREVIEW[info.id] ? WIZ_STEP_PREVIEW[info.id](wizFocus) : '');
    }
    wizHint(true);
    requestAnimationFrame(() => {
        const f = document.querySelector('#setupContent .settings-item.focused');
        if (f) f.scrollIntoView({ block: 'nearest' });
    });
}

function wizHint(hasList) {
    const back = wizStep > 0 ? tr('wizard.hintPrev') : (wizIsRerun ? tr('wizard.hintCancel') : '');
    const stepId = wizStepInfo(wizStep).id;
    const confirm = stepId === 'done' ? tr('wizard.hintFinish')
        : stepId === 'controls' ? tr('hint.next')
        : stepId === 'launchers' ? tr('wizard.hintToggle')
            : tr('wizard.hintConfirmStep');
    const install = stepId === 'done' && wizDoneHasInstall();
    const focusedRow = hasList ? wizRows()[wizFocus] : null;
    const altKey = focusedRow && focusedRow.onAlt ? focusedRow.altKey : null;
    $('setupPanelHint').innerHTML = `
        ${hasList ? `<span>▲▼ ${esc(tr('wizard.hintNav'))}</span>` : ''}
        <span>${btnIcon('confirm')} ${esc(confirm)}</span>
        ${install ? `<span>${btnIcon('alt')} ${esc(tr('wizard.hintInstall'))}</span>` : ''}
        ${altKey ? `<span>${btnIcon('alt')} ${esc(tr(altKey))}</span>` : ''}
        ${back ? `<span>${btnIcon('back')} ${esc(back)}</span>` : ''}
    `;
}

export function wizNext() {
    if (wizStep >= WIZ_SEQ.length - 1) return; // X on 'done' already commits (wizCommit)
    wizStep = wizStepFrom(wizStep, 1, wizSkippedSteps());
    wizFocus = wizInitialFocus();
    feedback('nav');
    renderWizStep();
}

// Where the focus goes when entering the step: onto the `chosen` row (current setting), or for the controller step onto the
// connected one if no main controller is set yet.
function wizInitialFocus() {
    const rows = wizRows();
    const chosen = rows.findIndex((r) => r.chosen);
    if (chosen > 0) return chosen;
    if (wizStepInfo(wizStep).id === 'controller' && wizChoices.controllers.some((c) => c.connected)) {
        return 1; // the first real row = the connected one (because of the connected-first sort)
    }
    return 0;
}

function wizPrev(gp) {
    if (wizStep > 0) {
        wizStep = wizStepFrom(wizStep, -1, wizSkippedSteps());
        wizFocus = wizInitialFocus();
        feedback('back');
        renderWizStep();
    } else if (wizIsRerun) {
        if (wizLangAtOpen && wizLangAtOpen !== activeLanguage()) {
            setActiveLanguage(wizLangAtOpen);
            window.launcher.setPref('language', wizLangAtOpen);
        }
        closeSetupWizard(gp);
    }
}

function wizCommit(gp) {
    setSuppressLaunchersToast(true); // do not toast the launchers-changed push of finish-setup
    window.launcher.finishSetup({
        language: wizData.language,
        addLaunchers: wizData.addLaunchers,
        launcherVariants: wizData.launcherVariants,
        ...(wizData.romRoot && wizGamesRelevant(wizChoices.emuSetup, wizData.addLaunchers) ? { romRoot: wizData.romRoot } : {}),
        monitor: wizData.monitor,
        sink: wizData.sink,
        mainController: wizData.mainController,
    });
    if (wizData.language) { setActiveLanguage(wizData.language); window.launcher.setPref('language', wizData.language); }
    closeSetupWizard(gp);
    homeView.renderHints();
    applyStaticLabels();
    homeView.render();
    showStatus(tr('wizard.doneToast'));
}

export function handleSetupWizardInput(gp) {
    if (wizPathFlow && wizPathFlow.isOpen()) { wizPathFlow.handle(gp); return; }
    if (wizGamesBrowser && wizGamesBrowser.isOpen()) { wizGamesBrowser.handle(gp); return; }
    const rows = wizRows();
    navList(gp, setupWizard.states, {
        count: rows.length,
        move: (d, repeated) => {
            if (!rows.length) return;
            wizFocus = stepIndex(wizFocus, d, rows.length, repeated);
            renderWizStep();
        },
        onSelect: () => {
            const row = rows[wizFocus];
            if (row) row.onSelect();
            else if (wizStepInfo(wizStep).id === 'done') wizCommit(gp);
            else wizNext();
        },
        onBack: () => wizPrev(gp),
    });
    edge(setupWizard.states, 'square', gp.buttons[BTN.square]?.pressed, () => wizAlt());
}

// □: on the "Done" step installs the missing ones, on the launcher step switches the variant.
export function wizAlt() {
    const row = wizRows()[wizFocus];
    if (row && row.onAlt) { row.onAlt(); return; }
    wizInstallMissing();
}

// Keyboard fallback (called by the keydown branch of renderer/main.js if setupWizard.isOpen()).
export function wizKey(action) {
    const rows = wizRows();
    if (action === 1 || action === -1) {
        if (!rows.length) return;
        wizFocus = (wizFocus + action + rows.length) % rows.length;
        renderWizStep();
    } else if (action === 'select') {
        const row = rows[wizFocus];
        if (row) row.onSelect();
        else if (wizStepInfo(wizStep).id === 'done') wizCommit(null);
        else wizNext();
    } else if (action === 'back') {
        wizPrev(null);
    }
}

// Re-run from the Settings → System → "Setup wizard" row. open() closes the Settings panel and brings up the wizard; handle is empty (the
// wizardOpen branch takes over).
SETTINGS_VIEWS['setup-rerun'] = {
    open: () => { closeSettings(); openSetupWizard(true); },
    handle: () => {},
};
