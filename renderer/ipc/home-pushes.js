// Main → renderer pushes that feed the home screen and its popups: the launcher list + running badges, the user's sections and
// collections (+ their initial load), the Games panel warmup / facets, the RetroArch cover download, the flatpak install progress, the
// volume overlay.

import { applyGameCollections, loadGameCollections } from '../games-panel/games-panel-collections.js';
import { refreshGameFacetsInBackground } from '../games-panel/games-panel-facets.js';
import { refreshGamesPanelFavoritesIfOpen } from '../games-panel/games-panel-favorites.js';
import { gamesPanel } from '../games-panel/games-panel.js';
import { onRetroCoversState } from '../home/card-menu-covers.js';
import { setSuppressLaunchersToast, suppressLaunchersToast } from '../home/card-menu.js';
import { applyWarmupState } from '../home/warmup.js';
import { tr } from '../i18n/i18n.js';
import { launcherInstall, liInstallDone, liInstallProgress } from '../launcher-install.js';
import { showVolumeOverlay } from '../overlays.js';
import { refreshLaunchersRows } from '../settings/launchers/settings-launchers.js';
import { settingsView } from '../settings/settings.js';
import { wizInstallDone, wizInstallProgress } from '../setup-wizard/wizard-done.js';
import { homeView, setCustomSections, setLaunchers } from '../state.js';
import { showStatus } from '../toast.js';
import { ignoreError } from '../util.js';

// Subscribes the home-screen pushes and runs their initial loads (called once by renderer/ipc.js).
export function wireHomePushes() {
    window.launcher.onVolumeChanged(({ volume }) => showVolumeOverlay(volume));

    // In-app flatpak install — for the launcher-install.js overlay.
    window.launcher.onFlatpakInstallProgress((data) => { liInstallProgress(data); wizInstallProgress(data); });
    window.launcher.onFlatpakInstallDone((data) => { liInstallDone(data); wizInstallDone(data); });

    // The user-made sidebar sections (`customSections`): initial load + push (create / rename / delete).
    window.launcher.getCustomSections().then(applyCustomSections).catch(ignoreError);
    window.launcher.onCustomSectionsChanged(applyCustomSections);
    // The user's game collections: initial load + push (games-panel-collections.js `applyGameCollections` redraws what shows them).
    loadGameCollections().catch(ignoreError);
    window.launcher.onGameCollectionsChanged(applyGameCollections);
    // The background metadata refresh finished (Steam store / GameTDB / nlib data): an open Games panel's filter refetches its data.
    window.launcher.onGameFacetsChanged(() => { if (gamesPanel.isOpen()) refreshGameFacetsInBackground(); });

    window.launcher.onLaunchersChanged((next) => {
        setLaunchers(next);
        homeView.render();
        if (settingsView === 'launchers') refreshLaunchersRows();
        if (suppressLaunchersToast) {
            // The card quick menu / an undoable removal already showed its own toast (in Settings → Launchers too — the generic one would
            // hide the "△ UNDO" toast).
            setSuppressLaunchersToast(false);
        } else if (launcherInstall.isOpen()) {
            // an install's own add / variant repair: the installer overlay toasts the result itself
        } else {
            showStatus(tr(settingsView === 'launchers' ? 'toast.launchersUpdated' : 'toast.orderSaved'));
        }
    });

    // Refreshes the "● RUNNING" badges, the "Not installed" marks (lib/launcher-list/launcher-install-state.js) + the recently played content
    // (main-side poller / install check / bringToFront / thumbnail-fetch push) - no toast (unlike the order save of launchers-changed); the
    // home screen decides how targeted the redraw is (homeView.refreshRunning).
    window.launcher.onRunningChanged((next) => {
        setLaunchers(next);
        homeView.refreshRunning();
        refreshGamesPanelFavoritesIfOpen(); // the same push for the favorite RetroArch covers
    });

    // The Games panel warmup indicator (see renderer/home/warmup.js): push + query at startup.
    window.launcher.onGamesWarmupState(applyWarmupState);
    // The RetroArch bulk cover download (launcher menu → "Download missing covers", renderer/home/card-menu-covers.js).
    window.launcher.onRetroarchCoversState((state) => onRetroCoversState(state));
    window.launcher.getGamesWarmupState().then(applyWarmupState).catch(ignoreError);
}

// The sidebar sections' list (initial load + push) → `customSections` + a home redraw.
function applyCustomSections(list) {
    setCustomSections(Array.isArray(list) ? list : []);
    homeView.render();
}
