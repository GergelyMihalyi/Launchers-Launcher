// Settings → Games → "Frame generation": the lsfg-vk / Lossless Scaling setup WIZARD — one step at a time (the step rows:
// settings-frame-gen-steps.js): 1. lsfg-vk, 2. Lossless Scaling on Steam, 3. the emulators + the display row and the light mode. It opens
// on the first step that is not done; ◀▶ (or the "Next"/"Back" rows) move between the steps, △ re-reads the status (e.g. after the beta
// branch was chosen in Steam). Every change with a 2-step confirmation (`createArmedActionList`); opening Steam and the light mode act at
// once. The per-game multiplier is set in the game details view, which also opens this wizard for a game that is not set up. Opened for ONE
// emulator (`openFrameGenWizardFor` — the launcher menu's "Frame generation" row, the details view's "Set up…") the wizard is SCOPED: the
// emulator step shows only that emulator, and the title carries its name. Background: docs/dev/frame-gen.md#the-setup-wizard

import { createArmedActionList } from '../../controller/armed-action-list.js';
import { BTN, edge, edgeRepeat, edgePressed } from '../../controller/controller-edge.js';
import { feedback } from '../../feedback.js';
import { tr } from '../../i18n/i18n.js';
import { showStatus } from '../../toast.js';
import { $, emptyState, ignoreError, loadingBlock, safeHtml } from '../../util.js';
import { FRAME_GEN_WIZARD_STEPS, firstOpenFrameGenStep, frameGenStepDone, frameGenStepRows } from './settings-frame-gen-steps.js';
import { renderSubviewError, scrollSettingsFocusIntoView, setSubviewFrame, subviewHintRow } from '../settings-subview-kit.js';
import { SETTINGS_VIEWS, backToSettingsMenu, openSettingsView, settingsView } from '../settings.js';

export let frameGenData = null; // null = loading; the `get-frame-gen-status` response
let frameGenBusy = false;
export let frameGenStep = 0; // index into FRAME_GEN_WIZARD_STEPS
let frameGenButtonStates = {};
export let frameGenScope = null; // a launcher id: the wizard of ONE emulator (`openFrameGenWizardFor`), else null = every emulator
let frameGenScopeNext = null; // handed to the next `openFrameGenView` (openSettingsView opens the view by id only)

/** The status narrowed to one emulator (the scoped wizard) — unchanged without a scope or when the emulator is not listed. Pure. */
export function scopeFrameGenData(data, scope) {
    if (!scope || !data || !data.ok) return data;
    const apps = (data.apps || []).filter((a) => a.launcherId === scope);
    return apps.length ? { ...data, apps } : data;
}

/** The wizard of one emulator: Settings → Games → Frame generation, scoped to `launcherId`. */
export function openFrameGenWizardFor(launcherId) {
    frameGenScopeNext = launcherId || null;
    openSettingsView('frame-gen');
}

/** The current step's rows + the step navigation rows. Pure. */
export function frameGenWizardRows(data, step, t = tr) {
    if (!data || !data.ok) return [];
    const rows = frameGenStepRows(data, FRAME_GEN_WIZARD_STEPS[step], t);
    if (step < FRAME_GEN_WIZARD_STEPS.length - 1) rows.push({ id: 'next', armed: false, icon: '▶', label: t('sv.frameGenNext') });
    if (step > 0) rows.push({ id: 'prev', armed: false, icon: '◀', label: t('sv.frameGenPrev') });
    return rows;
}

/** The step header: "2/3 · Lossless Scaling" + the done marks of all steps; a scoped wizard names its emulator in step 3. Pure. */
export function frameGenStepHeader(data, step, t = tr, scopeName = '') {
    const name = (s) => (s === 'apps' && scopeName ? scopeName : t(`sv.frameGenStep.${s}`));
    const marks = FRAME_GEN_WIZARD_STEPS.map((s, i) => `${i + 1}. ${name(s)} ${frameGenStepDone(data, s) ? '✓' : '•'}`);
    return {
        title: t('sv.frameGenStepTitle', { n: step + 1, total: FRAME_GEN_WIZARD_STEPS.length, name: name(FRAME_GEN_WIZARD_STEPS[step]) }),
        progress: marks.join('  ·  '),
    };
}

const frameGenList = createArmedActionList({
    rows: () => frameGenWizardRows(scopeFrameGenData(frameGenData, frameGenScope), frameGenStep),
    onImmediate: (row) => {
        if (row.id === 'performance') toggleFrameGenPerformance().catch(ignoreError);
        else if (row.id === 'next' || row.id === 'prev') goFrameGenStep(frameGenStep + (row.id === 'next' ? 1 : -1));
        else if (row.id === 'open-steam') openLosslessInSteam().catch(ignoreError);
    },
    onConfirm: (row) => { runFrameGenFix(row).catch(ignoreError); },
    rerender: () => renderFrameGenView(),
    isStillOpen: () => settingsView === 'frame-gen',
});

function goFrameGenStep(i) {
    const next = Math.max(0, Math.min(FRAME_GEN_WIZARD_STEPS.length - 1, i));
    if (next === frameGenStep) return;
    frameGenStep = next;
    frameGenList.reset();
    feedback('nav');
    renderFrameGenView();
}

async function toggleFrameGenPerformance() {
    const on = !(frameGenData && frameGenData.performance);
    const res = await window.launcher.setFrameGenPerformance(on).catch(() => null);
    if (!res || !res.ok) { showStatus(tr('toast.frameGenFailed'), true); return; }
    if (frameGenData) frameGenData.performance = !!res.on;
    showStatus(tr(res.on ? 'toast.frameGenPerformanceOn' : 'toast.frameGenPerformanceOff'));
    feedback('nav');
    renderFrameGenView();
}

async function openLosslessInSteam() {
    feedback('launch');
    const res = await window.launcher.openLosslessSteam().catch(() => null);
    showStatus(res && res.ok ? tr('toast.frameGenSteamOpened') : tr('toast.frameGenFixFailed'), !(res && res.ok), { ms: 6000 });
}

/** The toast of a wizard action's result: `[text, isError]`. Pure. */
export function frameGenFixToast(row, res, t = tr) {
    if (res && res.ok) {
        const okKey = {
            'install-lsfg': 'toast.frameGenLsfgInstalled', 'remove-legacy': 'toast.frameGenLegacyRemoved',
            vulkan: 'toast.frameGenVulkanSet', install: 'toast.frameGenLayerInstalled', grant: 'toast.frameGenDllGranted',
        }[row.id];
        return [t(okKey, { version: res.version || '', name: row.name || '' }), false];
    }
    const err = res && res.error;
    if (err === 'not-writable') return [t('toast.frameGenNotWritable', { dir: (res.dirs || [])[0] || '' }), true];
    if (err === 'running') return [t('toast.frameGenCloseFirst', { name: row.name || '' }), true];
    if (row.id === 'remove-legacy' && res && (res.manual || []).length) return [t('toast.frameGenLegacyManual', { path: res.manual[0] }), true];
    if (err === 'download' || err === 'checksum') return [t('toast.frameGenDownloadFailed'), true];
    return [t('toast.frameGenFixFailed'), true];
}

/** The confirmed actions, by row id. */
const FRAME_GEN_ACTIONS = {
    'install-lsfg': () => window.launcher.installLsfgVk(),
    'remove-legacy': () => window.launcher.removeLsfgVkLegacy(),
    vulkan: (row) => window.launcher.setEmulatorVulkan(row.launcherId),
    install: (row) => window.launcher.installFrameGenLayer(row.appId),
    grant: (row) => window.launcher.grantFrameGenDll(row.appId),
};

async function runFrameGenFix(row) {
    const action = FRAME_GEN_ACTIONS[row.id];
    if (!action) return;
    frameGenBusy = true;
    renderFrameGenView();
    const res = await action(row).catch(() => ({ ok: false }));
    frameGenBusy = false;
    const [text, isError] = frameGenFixToast(row, res);
    showStatus(text, isError, isError ? { ms: 8000 } : undefined);
    if (settingsView === 'frame-gen') await loadFrameGenData();
}

async function loadFrameGenData({ jumpToOpenStep = false } = {}) {
    const res = await window.launcher.getFrameGenStatus({ refresh: true }).catch(() => ({ ok: false }));
    if (settingsView !== 'frame-gen') return; // left meanwhile
    frameGenData = res || { ok: false };
    if (jumpToOpenStep) frameGenStep = firstOpenFrameGenStep(scopeFrameGenData(frameGenData, frameGenScope));
    frameGenList.reset();
    renderFrameGenView();
}

function openFrameGenView() {
    frameGenButtonStates = { cross: true }; // entered from the menu with ✕ — do not take it as an immediate action
    frameGenScope = frameGenScopeNext;
    frameGenScopeNext = null;
    setSubviewFrame({ title: tr('menu.frame-gen'), skeleton: true });
    $('settingsPanelHint').innerHTML = subviewHintRow([
        [null, 'sv.frameGenHintStep', '◀▶'], ['confirm', 'hint.select'], ['menu', 'hint.refresh'], ['back', 'hint.back'],
    ]);
    frameGenData = null;
    frameGenBusy = false;
    frameGenStep = 0;
    frameGenList.reset();
    loadFrameGenData({ jumpToOpenStep: true }).catch(ignoreError);
}

function renderFrameGenView() {
    const el = $('settingsContent');
    if (!frameGenData) { el.innerHTML = loadingBlock(); return; }
    if (!frameGenData.ok) { renderSubviewError(tr('sv.frameGenFailed')); return; }
    const data = scopeFrameGenData(frameGenData, frameGenScope);
    const scoped = data !== frameGenData ? data.apps[0].name : '';
    const head = frameGenStepHeader(data, frameGenStep, tr, scoped);
    const step = FRAME_GEN_WIZARD_STEPS[frameGenStep];
    const empty = step === 'apps' && !(data.apps || []).length ? emptyState(tr('sv.frameGenNone'), tr('sv.frameGenNoneHint')) : '';
    el.innerHTML = safeHtml`<div class="settings-subhead">${head.progress}</div><div class="settings-subhead">${head.title}</div>`
        + safeHtml`<div class="settings-item-desc">${tr(`sv.frameGenStepHint.${step}`)}</div>`
        + (frameGenBusy ? loadingBlock('sm') : frameGenList.rowsHtml()) + empty;
    scrollSettingsFocusIntoView();
}

function handleFrameGenInput(gp) {
    const bs = frameGenButtonStates;
    edgeRepeat(bs, 'up', gp.buttons[BTN.up]?.pressed, (rep) => frameGenList.moveFocus(-1, rep));
    edgeRepeat(bs, 'down', gp.buttons[BTN.down]?.pressed, (rep) => frameGenList.moveFocus(1, rep));
    edge(bs, 'left', gp.buttons[BTN.left]?.pressed, () => { if (!frameGenBusy) goFrameGenStep(frameGenStep - 1); });
    edge(bs, 'right', gp.buttons[BTN.right]?.pressed, () => { if (!frameGenBusy) goFrameGenStep(frameGenStep + 1); });
    edge(bs, 'cross', gp.buttons[BTN.cross]?.pressed, () => { if (!frameGenBusy) frameGenList.select(); });
    edge(bs, 'triangle', gp.buttons[BTN.triangle]?.pressed, () => {
        if (frameGenBusy) return;
        feedback('nav');
        loadFrameGenData().catch(ignoreError);
    });
    edge(bs, 'cancel', edgePressed(gp, 'cancel'), () => {
        feedback('back');
        frameGenList.clearArm();
        backToSettingsMenu(gp);
    });
}

SETTINGS_VIEWS['frame-gen'] = { open: openFrameGenView, handle: handleFrameGenInput };
