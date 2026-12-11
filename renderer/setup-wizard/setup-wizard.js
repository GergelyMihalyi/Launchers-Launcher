// First-start setup wizard (language / keyboard / launchers / game folder / startup monitor / audio device / main controller): a standalone
// overlay (#setupOverlay) with the .settings-* CSS, NOT a Settings subview. It ONLY records the choices, the `finish-setup` IPC applies
// them (the language is previewed live). The core: the wizard's state, the overlay and its loading, stepping and committing, the input.
// The step sequence is wizard-steps.js, the drawing wizard-render.js, the steps' rows their own files of this folder. Background:
// docs/dev/renderer/settings.md#setup-wizard

import { BTN, edge, navList, stepIndex } from '../controller/controller-edge.js';
import { createOverlay } from '../controller/overlay-lifecycle.js';
import { feedback } from '../feedback.js';
import { setSuppressLaunchersToast } from '../home/card-menu.js';
import { applyStaticLabels } from '../i18n/i18n-static-labels.js';
import { activeLanguage, setActiveLanguage, tr } from '../i18n/i18n.js';
import { sortLauncherCatalog } from '../settings/launchers/settings-launchers.js';
import { SETTINGS_VIEWS, closeSettings } from '../settings/settings.js';
import { HOME_EDGE_KEYS, buttonStates, homeView } from '../state.js';
import { showStatus } from '../toast.js';
import { ignoreError } from '../util.js';
import { wizLanguageRows, wizMonitorRows, wizSinkRows } from './wizard-choice-steps.js';
import { wizControllerRows } from './wizard-controller.js';
import { setWizFlatpakInstall, wizInstallMissing } from './wizard-done.js';
import { wizGamesBrowser, wizGamesRelevant, wizGamesRows } from './wizard-games-folder.js';
import { wizKeyboardRows } from './wizard-keyboard.js';
import { wizLauncherRows, wizPathFlow } from './wizard-launchers.js';
import { renderWizStep } from './wizard-render.js';
import { WIZ_SEQ, wizStepFrom, wizStepInfo } from './wizard-steps.js';

export let wizIsRerun = false;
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
// The queries still out: `base` (lists, stored choices, catalog) and `emu` (`get-emu-setup` — the game folder probe waits on a sleeping
// NAS). A step needing one shows the loader and takes no ✕ (it used to step on with empty lists, and the click-through's `finish-setup`
// erased the stored main controller); `loadSeq` drops the answers of an earlier opening.
let wizLoading = { base: true, emu: true };
let wizLoadSeq = 0;
const WIZ_STEP_NEEDS = { launchers: ['base', 'emu'], games: ['base', 'emu'], monitor: ['base'], sink: ['base'], controller: ['base'], done: ['base', 'emu'] };

/** Has the data of the step (default: the current one) arrived. @param {string} [id] */
export function wizStepReady(id = wizStepInfo(wizStep).id) {
    return (WIZ_STEP_NEEDS[id] || []).every((k) => !wizLoading[k]);
}

// Lifecycle on the shared `createOverlay` (renderer/controller/overlay-lifecycle.js).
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
export function wizSkippedSteps() {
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
    wizLoading = { base: true, emu: true };
    const seq = ++wizLoadSeq;
    const current = () => seq === wizLoadSeq && setupWizard.isOpen();
    renderWizStep();

    window.launcher.getEmuSetup().catch(() => null).then((emuSetup) => {
        if (!current()) return;
        wizChoices.emuSetup = emuSetup && emuSetup.ok ? emuSetup : null;
        wizData.romRoot = (wizChoices.emuSetup && wizChoices.emuSetup.romRoot) || null;
        wizArrived('emu');
    }).catch(ignoreError);

    // Per-promise catch: one failed query must not blank the whole wizard.
    const [mRes, sRes, cRes, dispCfg, mc, catalog, selftest] = await Promise.all([
        window.launcher.listMonitors().catch(() => ({ ok: false, items: [] })),
        window.launcher.listAudioSinks().catch(() => ({ ok: false, items: [] })),
        window.launcher.listBtDevices('controller').catch(() => ({ ok: false, items: [] })),
        window.launcher.getDisplayConfig().catch(() => ({})),
        window.launcher.getPref('mainController').catch(() => null),
        window.launcher.listLauncherCatalog().then((r) => r.items).catch(() => []),
        window.launcher.getSelftest().catch(() => []),
    ]);
    if (!current()) return;

    // Catalog: the same order as Settings → Launchers (renderer/settings/launchers/settings-launchers.js).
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
    wizData.monitor = (dispCfg && dispCfg.monitor) || null;
    wizData.sink = (dispCfg && dispCfg.sink) || null;
    wizData.mainController = mc || null;
    wizArrived('base');
}

// A query answered: a step that waited for it gets its starting focus (the chosen row), then the wizard is redrawn.
/** @param {'base' | 'emu'} key */
function wizArrived(key) {
    const wasReady = wizStepReady();
    wizLoading = { ...wizLoading, [key]: false };
    if (!wasReady && wizStepReady()) wizFocus = wizInitialFocus();
    renderWizStep();
}

export function closeSetupWizard(gp) { setupWizard.close(gp); }

// The selectable rows of the current step, one builder per list step (the frame steps have none).
const WIZ_STEP_ROWS = {
    language: () => wizLanguageRows(),
    keyboard: () => wizKeyboardRows(),
    launchers: () => wizLauncherRows(),
    games: () => wizGamesRows(),
    monitor: () => wizMonitorRows(),
    sink: () => wizSinkRows(),
    controller: () => wizControllerRows(),
};

/**
 * The rows of the wizard's current step.
 * @returns {Array<{ label: string, sub?: string, icon?: string, check?: boolean, chosen?: boolean, onSelect: () => void, onAlt?: () => void, altKey?: string }>}
 */
export function wizRows() {
    const build = WIZ_STEP_ROWS[wizStepInfo(wizStep).id];
    return build ? build() : [];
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
            if (!wizStepReady()) return;
            const row = rows[wizFocus];
            if (row) row.onSelect();
            else if (wizStepInfo(wizStep).id === 'done') wizCommit(gp);
            else wizNext();
        },
        onBack: () => wizPrev(gp),
    });
    edge(setupWizard.states, 'square', gp.buttons[BTN.square]?.pressed, () => { if (wizStepReady()) wizAlt(); });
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
        if (!wizStepReady()) return;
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
