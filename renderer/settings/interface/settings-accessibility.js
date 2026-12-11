// Settings → Appearance → "Accessibility": animations, high contrast, slow repeat, screen reader. The same `feedback` key and
// `feedbackState` as the "Sound and rumble" view (settings-feedback.js), just another row list. On the `createMultiToggleSubview` factory
// (settings-toggle.js).

import { applyScreenReaderPref } from '../../a11y.js';
import { SLOW_REPEAT_SCALE, setRepeatScale } from '../../controller/controller-edge.js';
import { feedbackState, setFeedbackState } from '../../state.js';
import { createMultiToggleSubview } from '../settings-toggle.js';
import { SETTINGS_VIEWS } from '../settings.js';

// "Decorative animations off" (<html data-motion="off">, the global :root[data-motion="off"] * { animation/transition: none } rule of
// styles/*.css applies) — the user switch (`feedback` config key `motion: false`).
export function applyMotionPref() {
    if (feedbackState.motion === false) document.documentElement.setAttribute('data-motion', 'off');
    else document.documentElement.removeAttribute('data-motion');
}

// High contrast mode (<html data-contrast="high">, the :root[data-contrast="high"] rules of styles/*.css apply): pulls secondary text toward
// `--text`, turns off contrast-reducing decorations, strengthens borders (`feedback` config key `contrast: true`).
export function applyContrastPref() {
    if (feedbackState.contrast === true) document.documentElement.setAttribute('data-contrast', 'high');
    else document.documentElement.removeAttribute('data-contrast');
}

// "Slow repeat" — the rate of a held direction (renderer/controller/controller-edge.js `edgeRepeat`).
export function applyRepeatPref() {
    setRepeatScale(feedbackState.slowRepeat === true ? SLOW_REPEAT_SCALE : 1);
}

const ACCESSIBILITY_ROWS = [
    { key: 'motion', labelKey: 'sv.fbMotion' },
    { key: 'contrast', labelKey: 'sv.fbContrast' },
    { key: 'slowRepeat', labelKey: 'sv.fbSlowRepeat' },
    { key: 'screenReader', labelKey: 'sv.fbScreenReader' },
];

const accessibilityView = createMultiToggleSubview({
    id: 'accessibility',
    hintKey: 'hint.toggle',
    rows: ACCESSIBILITY_ROWS,
    getState: () => feedbackState,
    setState: (next) => { setFeedbackState(next); },
    persist: (patch) => window.launcher.setPref('feedback', patch),
    afterToggle: (row) => {
        if (row.key === 'motion') applyMotionPref();   // refresh <html data-motion>
        if (row.key === 'contrast') applyContrastPref(); // refresh <html data-contrast>
        if (row.key === 'slowRepeat') applyRepeatPref();
        if (row.key === 'screenReader') applyScreenReaderPref();
    },
});

export function renderAccessibilityView() { accessibilityView.render(); }

SETTINGS_VIEWS['accessibility'] = accessibilityView;
