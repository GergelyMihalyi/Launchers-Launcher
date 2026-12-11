// The setup wizard's step sequence, pure: the order (`WIZ_SEQ`) and the counted steps (`WIZ_REAL`), a step's info / label, the step to
// go to over the skipped ones, and the "nothing to choose" note of a list step. The wizard itself: renderer/setup-wizard/setup-wizard.js.
// Background: docs/dev/renderer/settings.md#setup-wizard

import { tr } from '../i18n/i18n.js';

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

// The explanatory line of a list step when there is nothing to choose: tells "empty" apart from "query failed" (headless start / missing
// kscreen-doctor / pactl). Returns `tr` keys (the renderer resolves them) — so the helper stays pure and
// test/setup-wizard/wizard-steps.test.js can check at key level.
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
