// Main → renderer preference pushes (lib/prefs.js PREFS): the ONE `pref-changed` push { key, ok, value } dispatched by key, and the
// initial loads of the preferences the renderer applies from the start.

import { applyScreenReaderPref } from '../a11y.js';
import { setMainControllerType } from '../controller/controller-labels.js';
import { normalizeFeedback } from '../feedback.js';
import { applyHiddenGamesFromMain } from '../games-panel/games-panel-filter.js';
import { onRetroOneVariantPref } from '../home/card-menu.js';
import { onLauncherStayOpenPref } from '../home/card-menu-stay-open.js';
import { setActiveLanguage, tr } from '../i18n/i18n.js';
import { applyContrastPref, applyMotionPref, applyRepeatPref, renderAccessibilityView } from '../settings/interface/settings-accessibility.js';
import { onAppAutoUpdatePref } from '../settings/launchers/settings-app-updates.js';
import { renderFeedbackViews } from '../settings/interface/settings-feedback.js';
import { applyLanguageEverywhere } from '../settings/interface/settings-language.js';
import { mainControllerView, setMainControllerCurrentMac } from '../settings/devices/settings-main-controller.js';
import { onProtonDefaultsPush } from '../settings/games/settings-proton.js';
import { PREF_VIEWS } from '../settings/settings-toggle.js';
import { applyUiScale, renderUiScaleView } from '../settings/interface/settings-ui-scale.js';
import { refreshSettingsItemsIfShown, settingsView } from '../settings/settings.js';
import { setFeedbackState } from '../state.js';
import { showStatus } from '../toast.js';
import { ignoreError } from '../util.js';

// A factory view (settings-toggle.js `PREF_VIEWS` — the on/off switches and numeric pickers) handles its own push (the confirmed value +
// the toast); the other keys are here. `value` is the STORED value — on a failed write the old one, so an optimistic UI reverts.
const PREF_PUSH = {
    appAutoUpdate: (value, ok) => onAppAutoUpdatePref(value, ok),
    // RetroArch's "one entry per game" (the card menu's switch, renderer/home/card-menu.js).
    retroOneVariant: (value, ok) => onRetroOneVariantPref(value, ok),
    // "Keep open after the game" of a launcher games are played through (the card menu's switch, renderer/home/card-menu-stay-open.js).
    launcherStayOpen: (value, ok) => onLauncherStayOpenPref(value, ok),
    // A language switch (another window / a hand config edit may fire it too): the visible tr()-based surfaces are redrawn
    // (applyLanguageEverywhere in settings-language.js).
    language: (value, ok) => {
        if (!ok) return;
        setActiveLanguage(value);
        applyLanguageEverywhere();
    },
    uiScale: (value, ok) => {
        applyUiScale(value);
        if (settingsView === 'ui-scale') renderUiScaleView();
        const labelKey = { small: 'sv.uiScaleSmall', normal: 'sv.uiScaleNormal', large: 'sv.uiScaleLarge' }[value] || 'sv.uiScaleNormal';
        showStatus(ok ? tr('toast.uiScale', { size: tr(labelKey) }) : tr('toast.uiScaleFailed'), !ok);
    },
    feedback: (value, ok) => {
        applyFeedbackState(value);
        renderFeedbackViews();
        if (settingsView === 'accessibility') renderAccessibilityView();
        refreshSettingsItemsIfShown();
        // The 6 switches of the `feedback` key live in 3 places ("Navigation sound", "Controller rumble", "Accessibility") — a generic
        // "saved" toast.
        showStatus(ok ? tr('toast.feedback') : tr('toast.feedbackFailed'), !ok);
    },
    mainController: (value, ok) => {
        // The button labels follow the type of the main controller (renderer/controller/controller-labels.js).
        setMainControllerType(value && value.type);
        if (settingsView === 'main-controller') {
            setMainControllerCurrentMac(value && value.mac ? value.mac.toUpperCase() : null);
            mainControllerView.render();
        }
        const name = value ? (value.name || value.mac) : tr('toast.mainControllerAny');
        showStatus(ok ? tr('toast.mainController', { name }) : tr('toast.mainControllerFailed'), !ok);
    },
    // Individually hidden games: main's echo after every save (on a failed save it carries the stored list back).
    hiddenGames: (value, ok) => {
        applyHiddenGamesFromMain(value);
        if (!ok) showStatus(tr('toast.hiddenGamesFailed'), true);
    },
    protonDefaults: (value, ok) => onProtonDefaultsPush(value, ok), // settings-proton.js
};

// Subscribes `pref-changed` and runs the initial loads (called once by renderer/ipc.js).
export function wirePrefPushes() {
    window.launcher.onPrefChanged(({ key, ok, value }) => {
        if (PREF_VIEWS[key]) PREF_VIEWS[key].onPrefPush(value, ok);
        else if (PREF_PUSH[key]) PREF_PUSH[key](value, ok);
    });

    // Initial loads: the feedback switches, the UI size, the hidden games (not only when the Games panel opens — the sidebar games view's
    // details can hide a game before that), and the numeric pickers (so their renderer-side effect — screensaver / L1/R1 step / ○ hold —
    // uses the saved value from the first minute).
    window.launcher.getPref('feedback').then(applyFeedbackState).catch(ignoreError);
    window.launcher.getPref('uiScale').then((id) => applyUiScale(id)).catch(ignoreError);
    window.launcher.getPref('hiddenGames').then(applyHiddenGamesFromMain).catch(ignoreError);
    for (const view of Object.values(PREF_VIEWS)) if (view.load) view.load().catch(ignoreError);
}

// The `feedback` config key → `feedbackState` (renderer/feedback.js) + its `<html>` / repeat / screen-reader side effects.
function applyFeedbackState(value) {
    if (value) setFeedbackState(normalizeFeedback(value));
    applyMotionPref();
    applyContrastPref();
    applyRepeatPref();
    applyScreenReaderPref();
}
