// Settings → Games → "Proton": the global defaults of the Proton switches of Heroic games (`protonDefaults` pref — all off until set); a
// game overrides them in its details view (games-panel-proton.js). The rows come from main (the pref's keys, in the order of
// lib/proton/proton-switches.js `PROTON_SWITCHES`), the labels are `proton.sw.<id>`. On the `createMultiToggleSubview` factory
// (settings-toggle.js); main's `pref-changed` echo → `onProtonDefaultsPush` (renderer/ipc/pref-pushes.js `PREF_PUSH`). Background: docs/dev/proton.md

import { refreshProtonGames } from '../../games-panel/games-panel-proton.js';
import { tr } from '../../i18n/i18n.js';
import { showStatus } from '../../toast.js';
import { ignoreError } from '../../util.js';
import { createMultiToggleSubview } from '../settings-toggle.js';
import { SETTINGS_VIEWS } from '../settings.js';

let protonDefaultsState = {};

const protonDefaultsView = createMultiToggleSubview({
    id: 'proton',
    hintKey: 'hint.toggle',
    rows: () => Object.keys(protonDefaultsState).map((id) => ({ key: id, labelKey: `proton.sw.${id}` })),
    getState: () => protonDefaultsState,
    setState: (next) => { protonDefaultsState = next; },
    persist: (patch) => window.launcher.setPref('protonDefaults', patch),
    preload: () => window.launcher.getPref('protonDefaults')
        .then((v) => { protonDefaultsState = v && typeof v === 'object' ? v : {}; })
        .catch(ignoreError),
});

/** main's echo of a save (on a failed save it carries the stored state back). */
export function onProtonDefaultsPush(value, ok) {
    if (value && typeof value === 'object') protonDefaultsState = value;
    protonDefaultsView.render();
    refreshProtonGames().catch(ignoreError); // the cover badges follow the defaults
    showStatus(ok ? tr('toast.protonDefaults') : tr('toast.protonFailed'), !ok);
}

SETTINGS_VIEWS['proton'] = protonDefaultsView;
