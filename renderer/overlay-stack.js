// The open popups in PRIORITY order (topmost first): ONE table walked by `pollGamepad()` (renderer/gamepad.js), so only the TOPMOST open
// overlay gets the button press in a frame. A new controller-driven popup = one row here. The keydown fallback of renderer/main.js does
// NOT read this table. Background: docs/dev/renderer/overview.md#overlays-createoverlay-and-overlay_stack

import { changelogPanel, handleChangelogInput } from './changelog.js';
import { handleGameDetailsInput } from './games-panel/games-panel-details-input.js';
import { gamesDetails } from './games-panel/games-panel-details.js';
import { gamesFilter, handleGamesFilterInput } from './games-panel/games-panel-filter.js';
import { handleGamesPanelInput } from './games-panel/games-panel-input.js';
import { gamesPanel } from './games-panel/games-panel.js';
import { cardMenu, handleCardMenuInput } from './home/card-menu.js';
import { handleQuickPowerInput, quickPower } from './home/quick-power.js';
import { handleKeyboardInput, keyboardPanel } from './keyboard/keyboard.js';
import { handleLauncherInstallInput, launcherInstall } from './launcher-install.js';
import { handleSettingsInput, settingsPanel } from './settings/settings.js';
import { handleSetupWizardInput, setupWizard } from './setup-wizard/setup-wizard.js';
import { homeView } from './state.js';

// `isOpen`/`handle` are CLOSURES: the array is built at the top of the file, while the referenced modules (settings.js, keyboard.js, …)
// may evaluate later (import cycles) — a direct reference would hit their TDZ, a closure only reads on call.
export const OVERLAY_STACK = [
    { isOpen: () => keyboardPanel.isOpen(), handle: (gp) => handleKeyboardInput(gp) },
    { isOpen: () => setupWizard.isOpen(), handle: (gp) => handleSetupWizardInput(gp) },
    { isOpen: () => changelogPanel.isOpen(), handle: (gp) => handleChangelogInput(gp) },
    { isOpen: () => launcherInstall.isOpen(), handle: (gp) => handleLauncherInstallInput(gp) },
    { isOpen: () => settingsPanel.isOpen(), handle: (gp) => handleSettingsInput(gp) },
    // The source filter popup and the game details view open ABOVE the Games panel.
    { isOpen: () => gamesFilter.isOpen(), handle: (gp) => handleGamesFilterInput(gp) },
    { isOpen: () => gamesDetails.isOpen(), handle: (gp) => handleGameDetailsInput(gp) },
    { isOpen: () => gamesPanel.isOpen(), handle: (gp) => handleGamesPanelInput(gp) },
    { isOpen: () => cardMenu.isOpen(), handle: (gp) => handleCardMenuInput(gp) },
    // The home screen's own popups (homeView.overlays — e.g. the sidebar's section popup).
    { isOpen: () => homeView.overlays.some((o) => o.isOpen()), handle: (gp) => homeView.overlays.find((o) => o.isOpen()).handle(gp) },
    { isOpen: () => quickPower.isOpen(), handle: (gp) => handleQuickPowerInput(gp) },
];
