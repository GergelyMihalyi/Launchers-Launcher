'use strict';

// Regenerates the user guide (docs/user-guide/README.md) screenshots from the REAL UI (the offscreen page of
// user-guide-harness.js, with made-up sample data). Reloads the page per scene (clean state) and calls the renderer
// globals directly. The animated clips of the same page: user-guide-clips.js.
//
// Run (from the repo root, also works from the agent sandbox):
//   npm run user-guide-shots
//   = env -u ELECTRON_RUN_AS_NODE node_modules/electron/dist/electron tools/user-guide/user-guide-shots.js --headless --no-sandbox
// Output: docs/user-guide/img/*.jpg (1280 px wide). Exits non-zero on a
// renderer error. Re-run after a UI change and commit the images.

const path = require('node:path');
const fs = require('node:fs');
const { app } = require('electron');
const { root, sleep, ev, waitFor, settle, fresh, openPanel, takeErrors, runMaker } = require('./user-guide-harness.js');

const OUT = process.env.USER_GUIDE_OUT || path.join(root, 'docs', 'user-guide', 'img');
const PAD = '{ buttons: [], axes: [] }';

async function shot(win, name, width = 1280) {
    await settle(win);
    await ev(win, `if (typeof hideTip === 'function') hideTip(); return 0;`); // a first-use tip bubble is not part of the scene
    // The offscreen window paints lazily — force a repaint, or the capture may show the previous frame.
    win.webContents.invalidate();
    await sleep(300);
    const img = (await win.webContents.capturePage()).resize({ width, quality: 'best' });
    fs.writeFileSync(path.join(OUT, `${name}.jpg`), img.toJPEG(84));
    process.stdout.write(`  ${name}.jpg\n`);
}

// Button-press simulation for a handler: a released frame, then the button pressed.
const press = (handler, btn) => `${handler}(${PAD}); ${handler}({ buttons: Object.assign([], { ${btn}: { pressed: true } }), axes: [] });`;

const SCENES = [
    ['05-system-menu', async (win) => {
        await ev(win, `openQuickPowerMenu(); return 0;`);
    }],
    ['06-volume', async (win) => {
        await ev(win, `showVolumeOverlay(45); return 0;`);
    }],
    ['10-games-all', async (win) => {
        await openPanel(win);
    }],
    ['11-games-steam-grid', async (win) => {
        await openPanel(win, 'steam');
        await ev(win, `setGamesPanelFocusIndex(1); renderGamesPanel(); return 0;`);
    }],
    ['12-games-filter', async (win) => {
        await openPanel(win);
        await ev(win, `openGamesFilter(); return 0;`);
    }],
    ['13-games-search', async (win) => {
        await openPanel(win);
        await ev(win, `openGamesSearch(); return 0;`);
        await waitFor(win, `keyboardPanel.isOpen()`);
        await ev(win, `for (const ch of 'cry') kbKey(ch); return 0;`);
    }],
    ['14-game-details', async (win) => {
        await openPanel(win, 'steam');
        await ev(win, `setGamesPanelFocusIndex(gamesPanelVisibleRows.findIndex((r) => r.type === 'game')); renderGamesPanel(); openGameDetailsForFocused(); return 0;`);
        await waitFor(win, `gamesDetails.isOpen() && !!document.querySelector('#gamesDetailsContent .game-details-facts')`);
    }],
    ['15-retroarch-systems', async (win) => {
        await openPanel(win, 'retro');
    }],
    ['20-settings', async (win) => {
        await ev(win, `openSettings(); return 0;`);
    }],
    ['22-settings-controls', async (win) => {
        await ev(win, `openSettings(); openSettingsView('controls'); return 0;`);
    }],
    ['23-settings-controllers', async (win) => {
        await ev(win, `openSettings(); openSettingsView('bt-controller'); return 0;`);
        await sleep(300);
    }],
    ['24-settings-launchers', async (win) => {
        await ev(win, `openSettings(); openSettingsView('launchers'); return 0;`);
        await waitFor(win, `launchersViewRows.length > 0`);
    }],
    ['25-add-launcher', async (win) => {
        await ev(win, `openSettings(); openSettingsView('launchers'); return 0;`);
        await waitFor(win, `launchersViewRows.some((r) => r.type === 'add-wizard')`);
        await ev(win, `
            setLaunchersViewFocusIndex(launchersViewRows.findIndex((r) => r.type === 'add-wizard'));
            handleLaunchersInput(${PAD});
            ${press('handleLaunchersInput', 0)}
            return 0;`);
        await ev(win, `${press('handleLaunchersInput', 0)} return 0;`);
        await waitFor(win, `document.querySelectorAll('#settingsContent .launcher-icon-thumb').length > 0`);
        await ev(win, `${press('handleLaunchersInput', 0)} return 0;`); // the first app → preview
        await waitFor(win, `!!document.querySelector('#settingsContent .launcher-add-preview')`);
    }],
    ['26-wifi', async (win) => {
        await ev(win, `wifiState.loaded = false; openSettings(); openSettingsView('wifi'); return 0;`);
        await waitFor(win, `wifiState.loaded`);
    }],
    ['27-power', async (win) => {
        await ev(win, `openSettings(); openSettingsView('power'); return 0;`);
    }],
    ['28-emu-setup', async (win) => {
        await ev(win, `openSettings(); openSettingsView('emu-setup'); return 0;`);
        await waitFor(win, `document.querySelectorAll('#settingsContent .emu-check').length > 0`);
    }],
    ['30-wizard-welcome', async (win) => {
        await ev(win, `openSetupWizard(false); return 0;`);
        await waitFor(win, `setupWizard.isOpen() && wizChoices.selftest.length > 0`);
    }],
    ['31-wizard-launchers', async (win) => {
        await ev(win, `openSetupWizard(false); return 0;`);
        await waitFor(win, `setupWizard.isOpen() && wizChoices.selftest.length > 0`);
        await ev(win, `setWizStep(WIZ_SEQ.indexOf('launchers')); renderWizStep(); return 0;`);
        await sleep(300);
    }],
    ['32-wizard-controls', async (win) => {
        await ev(win, `openSetupWizard(false); return 0;`);
        await waitFor(win, `setupWizard.isOpen() && wizChoices.selftest.length > 0`);
        await ev(win, `setWizStep(WIZ_SEQ.indexOf('controls')); renderWizStep(); return 0;`);
    }],
    ['33-wizard-games', async (win) => {
        await ev(win, `openSetupWizard(false); return 0;`);
        await waitFor(win, `setupWizard.isOpen() && wizChoices.selftest.length > 0 && !!wizChoices.emuSetup`);
        await ev(win, `setWizStep(WIZ_SEQ.indexOf('games')); renderWizStep(); return 0;`);
        await sleep(300);
    }],
    ['34-wizard-keyboard', async (win) => {
        await ev(win, `openSetupWizard(false); return 0;`);
        await waitFor(win, `setupWizard.isOpen() && wizChoices.selftest.length > 0`);
        await ev(win, `setWizStep(WIZ_SEQ.indexOf('keyboard')); setWizFocus(1); renderWizStep(); return 0;`); // the QWERTY row → its preview
    }],
    // --- the home screen ---
    ['50-sidebar-games', async (win) => {
        await ev(win, `sbState.section = 'games'; sbGamesView.state.focus = 0; homeView.render(); return 0;`);
        await waitFor(win, `!!document.querySelector('#sbView .sb-game-desc') && !!document.querySelector('#sbView .sb-shots')`);
    }],
    ['51-sidebar-menu', async (win) => {
        await ev(win, `openSidebarMenu(); return 0;`);
    }],
    ['52-sidebar-launchers', async (win) => {
        await ev(win, `sbState.section = 'launchers'; homeView.render(); return 0;`);
        await waitFor(win, `!!document.querySelector('#sbView .sb-card.focused')`);
    }],
    ['53-sidebar-launcher-popup', async (win) => {
        await ev(win, `sbState.section = 'launchers'; homeView.render(); return 0;`);
        await waitFor(win, `!!document.querySelector('#sbView .sb-card.focused')`);
        await ev(win, `sidebarViewFor('launchers').activate(); return 0;`);
        await waitFor(win, `cardMenu.isOpen()`);
    }],
    ['54-sidebar-media', async (win) => {
        await ev(win, `sbState.section = 'media'; homeView.render(); return 0;`);
    }],
    ['55-sidebar-settings', async (win) => {
        await ev(win, `openSettings(); setSettingsGroupIndex(0); setSettingsMenuFocusIndex(groupItems(0).findIndex((m) => m.id === 'volume-step'));
            setSettingsZone('items'); renderCategoryList(); renderCategoryItems(); return 0;`);
        await waitFor(win, `!!document.querySelector('#settingsContent .settings-row.focused .settings-row-value')`);
    }],
];

async function main(win) {
    fs.mkdirSync(OUT, { recursive: true });
    const errors = [];
    for (const [name, run] of SCENES) {
        await fresh(win);
        await run(win);
        await shot(win, name);
        errors.push(...await takeErrors(win, name));
    }
    if (errors.length) {
        process.stdout.write(`renderer errors:\n${errors.join('\n')}\n`);
        app.exit(1);
        return;
    }
    process.stdout.write(`done: ${OUT}\n`);
    app.exit(0);
}

runMaker(main);
