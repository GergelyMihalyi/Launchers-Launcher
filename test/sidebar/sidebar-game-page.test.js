'use strict';

// renderer/sidebar/sidebar-game-page.js — the "game strip at the bottom" layout's game page: □ on a strip game opens it as its section's
// view, ▼ docks the shared details view under it (without the Launch / Back rows; ▲ on its first row goes back up), ○ = back to the strip;
// the page drops itself when the layout is switched back, the section changes or the game gets hidden.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer, stubLauncher } = require('../helpers/renderer-env.js');
const { createSidebarStripView } = requireRenderer('sidebar/sidebar-games.js');
const { sbGamePageView, sidebarGamePageOpen } = requireRenderer('sidebar/sidebar-game-page.js');
const { sbState } = requireRenderer('sidebar/sidebar-menu.js');
const { sidebarViewFor } = requireRenderer('sidebar/sidebar-views.js');
const details = requireRenderer('games-panel/games-panel-details.js');
const { handleGameDetailsInput } = requireRenderer('games-panel/games-panel-details-input.js');
const { gamesHiddenGames } = requireRenderer('games-panel/games-panel-filter.js');
const { BTN, synthPadFrame } = requireRenderer('controller/controller-edge.js');
const { PREF_VIEWS } = requireRenderer('settings/settings-toggle.js');
requireRenderer('settings/settings-simple-prefs.js');
requireRenderer('sidebar/sidebar-home.js'); // registers `homeView` (the switch redraws through it)
const { setLaunchers } = requireRenderer('state.js');

const ENTRY = { key: 'steam-game-1', name: 'Portal 2', kind: 'steam', params: { appid: '1' } };
setLaunchers([{ id: 'steam', name: 'Steam' }]);

async function setStripBottom(on) {
    globalThis.launcher = stubLauncher({ getPref: async (key) => (key === 'gameStripBottom' ? on : undefined) });
    await PREF_VIEWS.gameStripBottom.load();
}

function stripView() {
    return createSidebarStripView({ titleKey: 'sidebar.favorites', labelKey: 'sidebar.favoritesLabel', tiles: () => [{ type: 'game', entry: ENTRY }, { type: 'all' }] });
}

test('the strip at the bottom: only the tiles (no info block, no label) + the name above the selected one, ▼ goes nowhere, □ hint = the game page', async () => {
    await setStripBottom(true);
    const view = stripView();
    const html = view.render();
    assert.ok(html.includes('sb-strip') && !html.includes('sb-game-info') && !html.includes('sb-section-label'), html);
    assert.match(html, /<div class="sb-tile-slot"><div class="sb-tile-caption" aria-hidden="true">Portal 2<\/div><div class="sb-tile sb-tile-game selected/);
    view.state.focus = 1;
    assert.ok(!view.render().includes('sb-tile-caption'), '"All games" has no name above it');
    view.state.focus = 0;
    assert.equal(view.move(0, 1), null);
    assert.equal(view.state.zone, 'strip');
    assert.equal(view.layout(), 'strip-bottom');
    assert.ok(view.hints().some((h) => h[1] === 'sidebar.hintGamePage'));
    await setStripBottom(false);
    assert.ok(view.render().includes('sb-game-info') && !view.render().includes('sb-tile-caption'), 'the classic layout keeps the details under the strip');
    assert.equal(view.layout(), null);
});

test('□ opens the page as the section\'s view; ▼ docks the details (no Launch / Back rows), ▲ on its first row closes them; ○ = the strip', async () => {
    await setStripBottom(true);
    sbState.section = 'favorites';
    sbState.menuOpen = false;
    const view = stripView();
    view.square();
    assert.equal(sidebarGamePageOpen(), true);
    assert.equal(sidebarViewFor('favorites'), sbGamePageView);
    assert.notEqual(sidebarViewFor('games'), sbGamePageView);
    assert.equal(sbGamePageView.title, 'Kedvencek');
    const html = sbGamePageView.render();
    assert.ok(html.includes('sb-page') && html.includes('Portal 2') && html.includes('sb-btn-primary'), html);
    assert.equal(sbGamePageView.locked(), true);
    assert.equal(sbGamePageView.move(-1, 0), null, '◀ at the first button does not open the menu');

    sbGamePageView.move(0, 1);
    assert.equal(details.gamesDetails.isOpen(), true);
    assert.equal(details.gameDetailsDocked, true);
    const ids = details.gameDetailsActions().map((a) => a.id);
    assert.ok(ids.includes('pin') && !ids.includes('launch') && !ids.includes('back'), ids.join());
    assert.equal(details.gamesDetails.states.down, true, 'the opening ▼ is held, not a step to the second row');
    handleGameDetailsInput(synthPadFrame(BTN.up, true));
    assert.equal(details.gamesDetails.isOpen(), false);
    assert.equal(details.gameDetailsDocked, false);
    assert.equal(sidebarGamePageOpen(), true, 'back up on the page');

    assert.equal(sbGamePageView.back(), true);
    assert.equal(sidebarGamePageOpen(), false);
    assert.notEqual(sidebarViewFor('favorites'), sbGamePageView);
});

test('the popup keeps its Launch / Back rows when opened normally', () => {
    details.gamesDetails.open(ENTRY);
    const ids = details.gameDetailsActions().map((a) => a.id);
    assert.equal(details.gameDetailsDocked, false);
    assert.ok(ids[0] === 'launch' && ids[ids.length - 1] === 'back', ids.join());
    details.gamesDetails.close();
});

test('the page drops itself: the layout switched back, another section, the game hidden', async () => {
    const open = async () => { await setStripBottom(true); sbState.section = 'favorites'; stripView().square(); assert.equal(sidebarGamePageOpen(), true); };
    await open();
    await setStripBottom(false);
    assert.equal(sidebarGamePageOpen(), false);
    await open();
    sbState.section = 'games';
    assert.equal(sidebarGamePageOpen(), false);
    await open();
    gamesHiddenGames.add(ENTRY.key);
    assert.equal(sidebarGamePageOpen(), false);
    gamesHiddenGames.delete(ENTRY.key);
});
