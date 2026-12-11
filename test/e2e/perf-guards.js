'use strict';

// The e2e's performance guards (docs/dev/testing.md#performance-guards): a kiosk screen left on for hours must cost nothing while
// nothing happens on it. An infinite animation ticks every frame (the compositor and the GPU process wake 60 times a second), a leaked
// node / listener / interval per opened overlay adds up over a day. Run by test/e2e/harness.js: `IDLE_HOME_GUARD` right after the boot
// scenarios, `PERF_GUARDS` after all the others. The Games panel's DOM bound sits in its own 16 000-ROM scenario (harness.js).

const { ev, waitFor, FAKE_PAD } = require('./e2e-helpers.js');

// The running animations once the finite ones (a fade, a transition) had the time to end — what is left runs every frame. Per animation:
// its name (`animationName` / `transitionProperty`; a script one from `el.animate()` has neither), the target, whether the target is
// HIDDEN (opacity 0 / visibility hidden on it or an ancestor: still in the layout, so still animated —
// docs/dev/renderer/overview.md#loading-indicators-and-empty-states) and whether it is outside `coverSel` (a full-screen, opaque overlay
// that is open: what is not inside it is under it).
async function runningAnimations(win, coverSel = null) {
    return ev(win, `
        const finite = document.getAnimations().filter((a) => a.playState === 'running' && a.effect
            && a.effect.getTiming().iterations !== Infinity);
        await Promise.race([Promise.all(finite.map((a) => a.finished.catch(() => {}))), new Promise((res) => setTimeout(res, 5000))]);
        const cover = ${JSON.stringify(coverSel)} && document.querySelector(${JSON.stringify(coverSel)});
        const hidden = (el) => {
            for (let e = el; e; e = e.parentElement) {
                const cs = getComputedStyle(e);
                if (cs.visibility === 'hidden' || Number(cs.opacity) === 0) return true;
            }
            return false;
        };
        return document.getAnimations().filter((a) => a.playState === 'running').map((a) => {
            const t = a.effect && a.effect.target;
            return {
                name: a.animationName || a.transitionProperty || 'script',
                target: !t ? '?' : t.id ? '#' + t.id : '.' + String(t.className).split(' ')[0],
                hidden: !!t && hidden(t),
                covered: !!(cover && t && !cover.contains(t)),
            };
        });`);
}

const describe = (list) => list.map((a) => `${a.name} on ${a.target}${a.hidden ? ' (hidden)' : ''}${a.covered ? ' (covered)' : ''}`).join(', ');

// The screensaver counts only with a focused page (renderer/home/idle.js resolveIdleFocus) — the offscreen window never has the focus.
// The first checkIdle() sees the focus "return" (it resets lastInputAt), the second one the hour without input.
const SHOW_SCREENSAVER = `document.hasFocus = () => true; checkIdle(); setLastInputAt(performance.now() - 60 * 60 * 1000); checkIdle();`;
const HIDE_SCREENSAVER = `setLastInputAt(performance.now()); checkIdle(); delete document.hasFocus;`;

// Nothing may run on the idle home screen: no overlay open, the start's fades over, no toast. An exception would need a documented design
// decision (the screensaver's motion is one — it starts only after the idle time, never in this check).
function idleHomeGuard(name) {
    return {
        name,
        async run(win, expect) {
            await waitFor(win, `!_toastActive`, 20000);
            const open = await ev(win, `return [settingsPanel, gamesPanel, gamesDetails, cardMenu, quickPower, keyboardPanel, setupWizard]
                .filter((o) => o.isOpen()).length + (sbState.menuOpen ? 1 : 0) + (screensaverVisible() ? 1 : 0);`);
            expect(open === 0, `${open} overlay(s) still open — not the idle home screen`);
            const running = await runningAnimations(win);
            expect(!running.length, `running on the idle home screen: ${describe(running)}`);
            return { running: running.length };
        },
    };
}

const IDLE_HOME_GUARD = idleHomeGuard('idle home: once the start has settled, no animation runs');

// The overlays the leak rounds open and close, as one page-side body per round. Settings: the sub-views with their own state, timers or
// lists (the audio-sink refresh of startup-output, BT, Wi-Fi, the log); the Games panel with its 16 000 ROMs scrolled deep, the filter
// popup and the details card; the system menu, the launcher menu anchored as from the sidebar, the game page + its docked details ("game
// strip at the bottom", switched on around the rounds), the sidebar menu, the keyboard, the
// screensaver (script animations, a resize listener, the clock interval). `tick` lets the promise-driven renders land; one `frame` after
// the deep render (the windowed list measures its rows in rAF). Any other rAF work still runs before a count (`leakCounters` waits two
// frames) — and every frame costs: a software-rendered round (a CI runner) took ~500 ms with six of them.
const LEAK_SETTINGS_VIEWS = ['launchers', 'accessibility', 'diagnostics', 'log', 'startup-output', 'wifi', 'bt-controller'];
const tick = 'await new Promise((res) => setTimeout(res, 0));';
const frame = 'await new Promise((res) => requestAnimationFrame(res));';
const LEAK_ROUND = `
    __e2e.calls.length = 0; __e2e.heartbeats.length = 0; // the stub's own logs — the heap number below is the page's
    openSettings(); ${tick}
    for (const id of ${JSON.stringify(LEAK_SETTINGS_VIEWS)}) { openSettingsView(id); ${tick} }
    closeSettings(${FAKE_PAD}); ${tick}
    setGamesPanelMemory(null); openGamesPanel(); ${tick}
    setGamesPanelFocusIndex(12000); renderGamesPanel(); ${frame}
    openGamesFilter(); ${tick} closeGamesFilter(${FAKE_PAD}); ${tick}
    gamesDetails.open({ key: 'steam-game-1', name: 'Portal 2', kind: 'steam', params: { appid: '1' } }); ${tick}
    closeGameDetails(${FAKE_PAD}); closeGamesPanel(${FAKE_PAD}); ${tick}
    openQuickPowerMenu(); ${tick} quickPower.close(${FAKE_PAD}); ${tick}
    sbState.section = 'launchers'; homeView.render(); openAnchoredCardMenu('steam'); ${tick} closeCardMenu(${FAKE_PAD}); ${tick}
    sbState.section = 'games'; homeView.render();
    openSidebarGamePage({ key: 'steam-game-1', name: 'Portal 2', kind: 'steam', params: { appid: '1' } }, () => 'x'); ${tick}
    sbGamePageView.move(0, 1); ${tick} closeGameDetails(${FAKE_PAD}); ${tick} sbGamePageView.back(); ${tick}
    openSidebarMenu(); ${tick} closeSidebarMenu(); ${tick}
    openKeyboard({ title: 'x', initial: '', onConfirm() {}, onCancel() {} }); ${tick} closeKeyboard(${FAKE_PAD}); ${tick}
    ${SHOW_SCREENSAVER} ${tick}
    const shown = screensaverVisible();
    ${HIDE_SCREENSAVER} ${tick}
    return shown;`;

const LEAK_ROUNDS = 50;
// Compared from here: the first rounds build the lazily rendered views and fill the caches (round 1 → 5 measured flat already).
const LEAK_BASE_ROUND = 5;
// Allowed growth from round 5 to round 50. Measured 2026-12-08 at the end of the run (1080p): nodes 2770 → 2770, listeners 20 → 20,
// documents 9 → 9, animations 5 → 5 (the loading screen's paused ones), our intervals 1 → 1 (the audio-device refresh of startup-output,
// replaced on every open); a leak of one node / listener / interval per round = +45 — over the slack. The JS heap is only reported: it
// grows ~3–5 KB a round with the V8 code of the scripts `ev()` compiles (a heap-snapshot diff), not with page objects.
const LEAK_SLACK = { nodes: 20, jsEventListeners: 2, documents: 1, animations: 2, intervals: 0 };

// The counters after a full GC: the DOM ones of the DevTools protocol (Memory.getDOMCounters: documents, nodes, jsEventListeners), the
// animations, the intervals started since the scenario began and still live. The pause first lets a pending image load end (it keeps
// its detached <img> alive meanwhile — without it the nodes wobbled by ~25 between two counts).
async function leakCounters(win, dbg) {
    await ev(win, `await new Promise((res) => setTimeout(res, 150));
        await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))); return 0;`);
    await dbg.sendCommand('HeapProfiler.collectGarbage');
    await dbg.sendCommand('HeapProfiler.collectGarbage');
    const dom = await dbg.sendCommand('Memory.getDOMCounters');
    const heap = await dbg.sendCommand('Runtime.getHeapUsage');
    const page = await ev(win, `return { animations: document.getAnimations().length, intervals: __liveIntervals.size };`);
    return { nodes: dom.nodes, jsEventListeners: dom.jsEventListeners, documents: dom.documents, ...page,
        heapKB: Math.round(heap.usedSize / 1024) };
}

const PERF_GUARDS = [
    {
        // The home screen's two infinite indicators: the warm-up spinner (renderer/home/warmup.js) and a download chip's sliding bar
        // without a % (renderer/home/download-status.js). Settings hides the spinner (opacity 0, the docked panel keeps the chip in view),
        // the full-screen, opaque Games panel and the screensaver cover both — a hidden or covered indicator must not keep animating.
        name: 'home indicators: the warm-up spinner and a download chip\'s sliding bar stop while an overlay hides or covers them',
        async run(win, expect) {
            await ev(win, `applyWarmupState({ running: true, done: 1, total: 5 });
                __e2e.emit('onDownloadActivity', { items: [{ id: 'retroarch', kind: 'covers', name: 'RetroArch',
                    icon: 'assets/icons/retroarch.svg', pct: null, state: 'active' }] });
                return 0;`);
            await waitFor(win, `warmupVisible && !!document.querySelector('#downloadStatus .dl-bar.sliding')`);
            const home = (await runningAnimations(win)).map((a) => a.name);
            expect(home.includes('warmup-spin') && home.includes('dl-slide'), `the indicators do not run on the home screen: ${home.join(', ')}`);
            const states = [
                { label: 'Settings', open: 'openSettings();', close: `closeSettings(${FAKE_PAD});`, cover: null },
                { label: 'Games panel', open: 'setGamesPanelMemory(null); openGamesPanel();', close: `closeGamesPanel(${FAKE_PAD});`,
                    cover: '#gamesOverlay' },
                { label: 'screensaver', open: SHOW_SCREENSAVER, close: HIDE_SCREENSAVER, cover: '#idleOverlay' },
                { label: 'screenshot viewer', open: `openShotViewer({ name: 'Portal 2', full: ['assets/logo/logo.svg'], index: 0 });`,
                    close: `shotViewer.close(${FAKE_PAD});`, cover: '#sbShotOverlay' },
            ];
            const out = {};
            for (const s of states) {
                await ev(win, `${s.open} return 0;`);
                const running = await runningAnimations(win, s.cover);
                const wasted = running.filter((a) => a.hidden || a.covered);
                expect(!wasted.length, `${s.label}: still running under it: ${describe(wasted)}`);
                out[s.label] = running.length;
                await ev(win, `${s.close} return 0;`);
            }
            await ev(win, `applyWarmupState({ running: false, done: 5, total: 5 }); __e2e.emit('onDownloadActivity', { items: [] }); return 0;`);
            await waitFor(win, `!warmupVisible && !document.querySelector('#downloadStatus .dl-chip')`);
            return out;
        },
    },
    {
        // A popup closed before its list / details arrived keeps its loader (the late answer is dropped — the Games panel, the details
        // card): a closed popup is only faded, so the loader's infinite wave must be paused there. The stubbed lists answer within a
        // tick, so the loader is put back by hand, as the dropped answer leaves it.
        name: 'closed popups: a loader left in a closed popup does not animate',
        async run(win, expect) {
            await ev(win, `window.__e2eGp = $('gamesPanelContent').innerHTML; $('gamesPanelContent').innerHTML = String(loadingBlock());
                return 0;`);
            const running = (await runningAnimations(win)).filter((a) => a.hidden);
            await ev(win, `$('gamesPanelContent').innerHTML = window.__e2eGp; delete window.__e2eGp; return 0;`);
            expect(!running.length, `running in the closed Games panel: ${describe(running)}`);
            return { running: running.length };
        },
    },
    {
        // A launch: the launcher stays mapped BEHIND the game (renderer/state.js gameHoldsScreen — the offscreen window never has the
        // focus, so a launch session is "behind the game" at once). `body.behind-game` pauses every CSS animation, the loading screen's
        // wave + blinking text included; nothing else may run there — the loading screen, its "returning" state, then the home screen
        // as the frame behind the still running game (the launch over, the session on — the state after "back to the game").
        name: 'behind a game: no animation runs — the loading screen, its "returning" state, the home screen while the game runs',
        async run(win, expect) {
            await ev(win, `launchLauncher('steam'); __e2e.emit('onActiveSession', { appId: 'steam', name: 'Steam' }); return 0;`);
            await waitFor(win, `document.body.classList.contains('behind-game')`);
            const paused = await ev(win, `return document.getAnimations().filter((a) => a.playState === 'paused'
                && a.effect && a.effect.target && a.effect.target.closest('#loadingOverlay')).length;`);
            expect(paused > 0, 'the loading screen has no paused animation (the check would prove nothing)');
            const out = {};
            const check = async (label) => {
                const running = await runningAnimations(win);
                expect(!running.length, `${label}: running behind the game: ${describe(running)}`);
                out[label] = running.length;
            };
            await check('loading');
            await ev(win, `__e2e.emit('onLauncherReturning'); return 0;`);
            await check('returning');
            await ev(win, `__e2e.emit('onLauncherRevealed'); return 0;`); // ends the launch (the loading screen goes), the session stays
            await waitFor(win, `!isLaunching && !$('loadingOverlay').classList.contains('visible')`);
            const behind = await ev(win, `return document.body.classList.contains('behind-game');`);
            expect(behind, 'the running session did not keep the launcher behind the game');
            await check('home');
            await ev(win, `__e2e.emit('onActiveSession', null); __e2e.emit('onAppClosed', { appId: 'steam', sessionMs: 1000 }); return 0;`);
            await waitFor(win, `!document.body.classList.contains('behind-game')`);
            await ev(win, `dismissStatus(tr('toast.backToLauncher')); return 0;`);
            await waitFor(win, `!_toastActive`, 5000);
            return { pausedOnLoading: paused, ...out };
        },
    },
    {
        // Opening and closing the overlays must leave nothing behind: DOM nodes (a detached subtree kept by a closure / an array), event
        // listeners (one added per open), animations (a script animation outlives its removed element), intervals (a timer per open). The
        // counters over the DevTools protocol after a full GC, round 5 vs round 50. 120 fps meanwhile: the frame waits come sooner.
        name: `overlays: ${LEAK_ROUNDS} open / close rounds leak no DOM nodes, listeners, animations or intervals`,
        async run(win, expect) {
            const dbg = win.webContents.debugger;
            dbg.attach('1.3');
            win.webContents.setFrameRate(120);
            // Only the intervals started from here are tracked (a module calls the global `setInterval` at call time).
            await ev(win, `const live = window.__liveIntervals = new Set();
                const set = window.setInterval, clear = window.clearInterval;
                window.__untrackIntervals = () => { window.setInterval = set; window.clearInterval = clear; };
                window.setInterval = (...a) => { const id = set(...a); live.add(id); return id; };
                window.clearInterval = (id) => { live.delete(id); return clear(id); };
                return 0;`);
            // The game page ("game strip at the bottom") only opens with its layout on — set without the toast of a push.
            const stripBottom = (on) => ev(win, `__e2e.overrides.getPref = (k) => (k === 'gameStripBottom' ? ${on} : null);
                await PREF_VIEWS.gameStripBottom.load(); delete __e2e.overrides.getPref; return 0;`);
            await stripBottom(true);
            let base = null;
            let after = null;
            const t0 = Date.now();
            try {
                for (let round = 1; round <= LEAK_ROUNDS; round++) {
                    const shown = await ev(win, LEAK_ROUND);
                    if (round === 1) expect(shown, 'the screensaver did not come up in a round (that part proves nothing)');
                    if (round === LEAK_BASE_ROUND) base = await leakCounters(win, dbg);
                }
                after = await leakCounters(win, dbg);
            } finally {
                await ev(win, `__untrackIntervals(); delete window.__untrackIntervals; delete window.__liveIntervals; return 0;`);
                await stripBottom(false);
                win.webContents.setFrameRate(30);
                dbg.detach();
            }
            const roundMs = Math.round((Date.now() - t0) / LEAK_ROUNDS);
            for (const [key, slack] of Object.entries(LEAK_SLACK)) {
                expect(after[key] - base[key] <= slack,
                    `${key}: ${base[key]} after round ${LEAK_BASE_ROUND} → ${after[key]} after round ${LEAK_ROUNDS} (slack ${slack})`);
            }
            const stillOpen = await ev(win, `return [settingsPanel, gamesPanel, gamesDetails, cardMenu, quickPower, keyboardPanel]
                .filter((o) => o.isOpen()).length + (screensaverVisible() ? 1 : 0);`);
            expect(stillOpen === 0, `${stillOpen} overlay(s) left open by the rounds`);
            return { base, after, roundMs };
        },
    },
    idleHomeGuard('idle home after the whole run (every overlay opened and closed many times): still no animation runs'),
];

module.exports = { IDLE_HOME_GUARD, PERF_GUARDS };
