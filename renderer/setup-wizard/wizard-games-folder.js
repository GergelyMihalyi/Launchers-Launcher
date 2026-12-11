// The setup wizard's game folder step (renderer/setup-wizard/setup-wizard.js): ONE folder for every emulator's games, one subfolder per
// system (the ES-DE / EmuDeck layout) — the suggested one (an existing ES-DE / EmuDeck / RetroDECK folder, else ~/ROMs), another one (the
// shared folder browser) or skip. Only shown when a chosen launcher reads it; `finish-setup` applies it (lib/ipc/emu-setup-ipc.js).
// Background: docs/dev/emu-setup.md#the-game-folder

import { syncEdge } from '../controller/controller-edge.js';
import { feedback } from '../feedback.js';
import { tr } from '../i18n/i18n.js';
import { createDirBrowser } from '../settings/settings-dir-browse.js';
import { setupWizard, wizChoices, wizData, wizNext } from './setup-wizard.js';
import { renderWizStep } from './wizard-render.js';

// The sub-line of a folder row by where it comes from (literal i18n keys).
export const WIZ_GAMES_SUB = {
    current: 'wizard.gamesCurrent',
    found: 'wizard.gamesFound',
    new: 'wizard.gamesNew',
    picked: 'wizard.gamesPicked',
};

/**
 * Does the step apply: one of the chosen launchers reads the game folder (`emulatorIds` of `get-emu-setup`). Pure — tested.
 * @param {{ emulatorIds?: string[] } | null} emuSetup @param {string[]} addLaunchers
 */
export function wizGamesRelevant(emuSetup, addLaunchers) {
    const ids = emuSetup && Array.isArray(emuSetup.emulatorIds) ? emuSetup.emulatorIds : [];
    return Array.isArray(addLaunchers) && addLaunchers.some((id) => ids.includes(id));
}

/**
 * The folder rows, each once: the current game folder (re-run), the suggested one, one picked in the browser. Pure — tested.
 * @param {{ romRoot?: string, suggested?: { path: string, exists: boolean } } | null} emuSetup @param {string | null} picked
 * @returns {Array<{ path: string, kind: 'current' | 'found' | 'new' | 'picked' }>}
 */
export function wizGamesFolders(emuSetup, picked) {
    const s = emuSetup || {};
    /** @type {Array<{ path: string, kind: 'current' | 'found' | 'new' | 'picked' }>} */
    const out = [];
    const add = (path, kind) => { if (path && !out.some((f) => f.path === path)) out.push({ path, kind }); };
    add(s.romRoot, 'current');
    if (s.suggested) add(s.suggested.path, s.suggested.exists ? 'found' : 'new');
    add(picked, 'picked');
    return out;
}

// "Another folder…": the shared folder browser drawn into the wizard's own `#setup*` elements; created lazily, on first use. A
// choice moves on to the next step.
export let wizGamesBrowser = null;
function getWizGamesBrowser() {
    if (!wizGamesBrowser) {
        wizGamesBrowser = createDirBrowser({
            viewId: 'wizard',
            ui: { content: 'setupContent', title: 'setupPanelTitle', hint: 'setupPanelHint' },
            isActive: () => setupWizard.isOpen(),
            scroll: () => {
                const f = document.querySelector('#setupContent .settings-item.focused');
                if (f) f.scrollIntoView({ block: 'nearest' });
            },
            isPicked: (p) => wizData.romRoot === p,
            pickedTagKey: 'wizard.current',
            onPick: (p) => {
                wizData.romRoot = p;
                wizGamesBrowser.close(null);
                wizNext();
            },
            onClose: (gp) => {
                if (gp) syncEdge(setupWizard.states, gp, ['cross', 'cancel', 'square']);
                else setupWizard.states.cross = true; // the ✕ that picked may still be held
                renderWizStep();
            },
        });
    }
    return wizGamesBrowser;
}

/** The game folder step's rows: the folders, "Another folder…", "Skip". */
export function wizGamesRows() {
    return [
        ...wizGamesFolders(wizChoices.emuSetup, wizData.romRoot).map((f) => ({
            label: f.path,
            // the chosen current folder already carries the "(CURRENT)" tag
            sub: f.kind === 'current' && wizData.romRoot === f.path ? '' : tr(WIZ_GAMES_SUB[f.kind]),
            chosen: wizData.romRoot === f.path,
            onSelect: () => { wizData.romRoot = f.path; wizNext(); },
        })),
        { label: tr('wizard.gamesOther'), onSelect: () => { feedback('nav'); getWizGamesBrowser().open(null); } },
        { label: tr('wizard.skip'), onSelect: () => { wizData.romRoot = null; wizNext(); } },
    ];
}
