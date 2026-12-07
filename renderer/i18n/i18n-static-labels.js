// The static (not list-rendered) text nodes of index.html in the active language — the HU markup is the no-JS fallback, overwritten
// here with `tr()`; plus the home screen's own (`homeView.applyStaticLabels`) and the safe-mode banner. Runs at start (main.js) and
// on a language switch (settings-language.js, the setup wizard).

import { homeView } from '../state.js';
import { $ } from '../util.js';
import { tr } from './i18n.js';

export function applyStaticLabels() {
    const set = (id, key) => { const el = $(id); if (el) el.textContent = tr(key); };
    set('exitProgressLabel', 'static.exitHold');
    set('exitLabel', 'static.shutdown');
    set('volumeLabel', 'bar.volume');
    set('gamesPanelTitle', 'games.card');
    homeView.applyStaticLabels();
    // Safe mode (lib/startup/safe-mode.js): the reason from the boot state ('crashes' | 'renderer' | 'env' | null).
    const safe = window.launcher.initialSafeMode;
    const banner = $('safeModeBanner');
    if (banner) {
        banner.hidden = !safe;
        if (safe) {
            const key = { env: 'static.safeModeForced', renderer: 'static.safeModeRenderer' }[safe] || 'static.safeMode';
            banner.textContent = tr(key);
        }
    }
}
