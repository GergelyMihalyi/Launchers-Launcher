// Settings → Sound → "Navigation sound" + Controllers → "Controller rumble": the `sound` / `rumble` fields of the `feedback` key, each a
// ONE-row `createMultiToggleSubview` (settings-toggle.js) — so each is a plain switch in the item list (✕ flips it there, no subview). The
// other 4 fields are in the "Accessibility" view (settings-accessibility.js) and write the SAME `feedbackState`. `renderFeedbackViews` is
// called by the `feedback` push of renderer/ipc/pref-pushes.js.

import { feedbackState, setFeedbackState } from '../../state.js';
import { createMultiToggleSubview } from '../settings-toggle.js';
import { SETTINGS_VIEWS } from '../settings.js';

/**
 * @param {string} id the SETTINGS_MENU id
 * @param {string} key the `feedback` field
 * @param {string} labelKey the switch's label (the item list names the row after it)
 */
function createFeedbackSwitch(id, key, labelKey) {
    return createMultiToggleSubview({
        id,
        hintKey: 'hint.toggle',
        rows: [{ key, labelKey }],
        getState: () => feedbackState,
        setState: (next) => { setFeedbackState(next); },
        persist: (patch) => window.launcher.setPref('feedback', patch),
    });
}

const navSoundView = createFeedbackSwitch('nav-sound', 'sound', 'sv.fbSound');
const rumbleView = createFeedbackSwitch('rumble', 'rumble', 'sv.fbRumble');

export function renderFeedbackViews() {
    navSoundView.render();
    rumbleView.render();
}

SETTINGS_VIEWS['nav-sound'] = navSoundView;
SETTINGS_VIEWS['rumble'] = rumbleView;
