'use strict';

// Offscreen Electron e2e smoke — the REAL index.html + renderer in an invisible (offscreen,
// no GPU/display) BrowserWindow, with a stubbed `window.launcher` (preload-stub.js).
// Per scenario it calls the renderer's globals/functions directly (the same lexical
// scope as the DevTools console), and checks pixel geometry + renderer errors.
// See also docs/dev/testing.md (offscreen render).
//
// Run: `npm run test:e2e` (started by test/e2e/e2e.spec.js). Directly:
//   env -u ELECTRON_RUN_AS_NODE node_modules/electron/dist/electron test/e2e/harness.js --headless --no-sandbox
// The last `E2E_RESULT <json>` line of the output is the result. `E2E_SHOTS=<folder>` → screenshots
// (PNG) per scenario — for visual comparison before/after an Electron upgrade.

const path = require('node:path');
const fs = require('node:fs');
const { sleep, ev, waitFor, animationsDone, FAKE_PAD } = require('./e2e-helpers.js');
const { IDLE_HOME_GUARD, PERF_GUARDS } = require('./perf-guards.js');
const { app, BrowserWindow, ipcMain } = require('electron');

const root = path.join(__dirname, '..', '..');
const WIDTH = Number(process.env.E2E_WIDTH) || 1920;
const HEIGHT = Number(process.env.E2E_HEIGHT) || 1080;
const SHOTS = process.env.E2E_SHOTS || '';

async function shot(win, name) {
    if (!SHOTS) return;
    fs.mkdirSync(SHOTS, { recursive: true });
    // The offscreen window paints lazily: force a repaint and let two frames pass, or the capture shows the PREVIOUS frame.
    win.webContents.invalidate();
    await ev(win, `await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))); return 0;`);
    await sleep(400);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), img.toPNG());
}

// The Games panel's element bound (`#gamesOverlay *`) with 16 000 ROMs — measured 2026-12-08: the list 273 at the top / 513 deep, the grid
// 514 / 1030 (the fixture ROMs have no cover file: a placeholder card; a real cover adds its <img>); ≈ 2× that. A broken virtual window
// renders all 16 000 items.
const GAMES_PANEL_MAX_ELEMENTS = { list: 1000, grid: 2000 };

// Waiting out a held button (renderer/controller/controller-edge.js HOLD_MS = 550).
const HOLD_WAIT_MS = 650;

// Shared check: no horizontal overflow, the fatal overlay did not come up.
const LAYOUT_OK = `
    const fatal = document.getElementById('fatalOverlay');
    const fatalShown = fatal && getComputedStyle(fatal).display !== 'none';
    return {
        overflowX: document.documentElement.scrollWidth - innerWidth,
        fatalShown,
    };`;

const SCENARIOS = [
    {
        // The logo's lift-off splash (index.html #bootSplash, renderer/boot/boot-splash.js): it covers the start, plays through
        // (sp-total 3.4 s — it does NOT leave early, even though the menu is ready in ms), then removes itself.
        // The startup window is created hidden while the outputs switch (lib/startup/window-reveal.js): `startup-window-shown` restarts
        // the animation, so it is seen whole — the splash leaves ~3.4 s after THAT.
        name: 'boot: the logo splash plays through — from the start again once the hidden window is shown — then removes itself',
        async run(win, expect) {
            const present = await ev(win, `return !!document.getElementById('bootSplash');`);
            expect(present, 'the splash is not in the DOM after loading');
            await waitFor(win, `document.getElementById('bootSplash').getAnimations()[0]?.currentTime >= 800`, 5000);
            const shownAt = await ev(win, `__e2e.emit('onStartupWindowShown'); return Math.round(performance.now());`);
            await waitFor(win, `!document.getElementById('bootSplash')`, 12000);
            const t = await ev(win, `return Math.round(performance.now());`);
            expect(t - shownAt >= 3300, `the splash did not start over: it left ${t - shownAt} ms after the reveal (the animation is 3400 ms)`);
            // The fixture's self-test misses kscreen-doctor → after the splash, the startup toast names it (renderer/home/host-commands-toast.js);
            // dismissed, so the later scenarios read their own toasts.
            const hostMsg = await ev(win, `return tr('toast.hostCommandsMissing', { list: 'kscreen-doctor' });`);
            await waitFor(win, `$('status').textContent === ${JSON.stringify(hostMsg)}`, 5000).catch(() => {});
            const hostToast = await ev(win, `return { text: $('status').textContent, error: $('status').classList.contains('error') };`);
            expect(hostToast.text === hostMsg && hostToast.error, `the missing-command toast: ${JSON.stringify(hostToast)}`);
            await ev(win, `dismissStatus(${JSON.stringify(hostMsg)}); return 0;`);
            await waitFor(win, `!_toastActive`, 20000);
            return { shownAtMs: shownAt, removedAtMs: t, hostToast: hostToast.text };
        },
    },
    {
        // A corrupt config.json rescued at this start (lib/config/config-boot.js → the boot state's `configRecovery`): one error toast
        // (renderer/home/config-recovery-toast.js). The fixture boots with `null` (nothing shown); here the splash is already gone → at once.
        name: 'boot: a corrupt-config rescue → an error toast with the backup date / the clean-start text; nothing without one',
        async run(win, expect) {
            const out = await ev(win, `
                const read = () => ({ text: $('status').textContent, error: $('status').classList.contains('error') });
                const res = {};
                notifyConfigRecovery();
                res.none = { active: _toastActive };
                notifyConfigRecovery({ backupDate: '2026-12-07' });
                res.restored = read();
                res.restoredWant = tr('toast.configRestored', { date: '2026-12-07' });
                dismissStatus(res.restoredWant);
                return res;`);
            expect(!out.none.active, `a toast without a rescue: ${JSON.stringify(out.none)}`);
            expect(out.restored.text === out.restoredWant && out.restored.error && /2026-12-07/.test(out.restored.text),
                `the restored toast: ${JSON.stringify(out.restored)}`);
            await waitFor(win, `!_toastActive`, 5000);
            const reset = await ev(win, `notifyConfigRecovery({ backupDate: null });
                const r = { text: $('status').textContent, want: tr('toast.configReset') }; dismissStatus(r.want); return r;`);
            expect(reset.text === reset.want, `the clean-start toast: ${JSON.stringify(reset)}`);
            await waitFor(win, `!_toastActive`, 5000);
            return { restored: out.restored.text, reset: reset.text };
        },
    },
    {
        // A launch's loading overlay only fades out (opacity 0, it stays in the layout) — its infinite animations (the blinking text,
        // the launcher-icon wave) must stop with it, or they tick every frame for the rest of the run (~5 % renderer CPU after the
        // first game, measured 2026-12-03).
        name: 'loading overlay: hidden → none of its animations keep running',
        async run(win, expect) {
            const running = `return document.getAnimations()
                .filter((a) => a.playState === 'running' && a.effect && a.effect.target && a.effect.target.closest('#loadingOverlay'))
                .map((a) => a.animationName || a.transitionProperty);`;
            await ev(win, `showLoading('Steam', null, 'steam'); return 0;`);
            await sleep(100);
            const shown = await ev(win, running);
            expect(shown.length > 0, 'the shown loading overlay animates nothing (the check would prove nothing)');
            await ev(win, `endLaunching(); hideLoading(); return 0;`);
            await sleep(500);
            const hidden = await ev(win, running);
            expect(!hidden.length, `still running in the hidden loading overlay: ${hidden.join(', ')}`);
            return { shown: shown.length };
        },
    },
    {
        // Main's hang watchdog (lib/window/renderer-watchdog.js) lives on these: the input loop (pollGamepad → renderer/heartbeat.js) beats
        // `{ idle, hidden }`, and a visibility change is told at once, not at the next 5 s beat.
        name: 'heartbeat: the input loop beats { idle, hidden }, a visibility change beats at once',
        async run(win, expect) {
            await waitFor(win, `__e2e.heartbeats.length > 0`, 8000);
            const first = await ev(win, `return __e2e.heartbeats[0];`);
            expect(first && first.idle === false && typeof first.hidden === 'boolean', `the first beat: ${JSON.stringify(first)}`);
            const before = await ev(win, `return __e2e.heartbeats.length;`);
            const after = await ev(win, `document.dispatchEvent(new Event('visibilitychange')); return __e2e.heartbeats.length;`);
            expect(after === before + 1, `a visibility change did not beat at once (${before} → ${after})`);
            return { beats: after };
        },
    },
    {
        // The screensaver's motion is compositor animations (renderer/home/attract-motion.js): per icon X + Y + spin, the clock X + Y, the
        // items stay on screen and move; hiding it CANCELS them (an infinite animation outlives its removed element) and main hears `idle`.
        name: 'screensaver: icons + clock bounce as animations, all cancelled on hide, the heartbeat carries idle',
        async run(win, expect) {
            // The screensaver counts only with a focused page (resolveIdleFocus) — the offscreen window never has the focus.
            await ev(win, `document.hasFocus = () => true; return 0;`);
            await sleep(200); // a checkIdle round sees the focus "return" first (it resets lastInputAt)
            await ev(win, `setLastInputAt(performance.now() - 60 * 60 * 1000); return 0;`);
            await waitFor(win, `document.querySelectorAll('#idleOverlay .attract-icon').length > 0`, 5000);
            const shown = await ev(win, `
                // the items' animations — not the overlay's own fade-in transition
                window.__ssAnims = document.getAnimations().filter((a) => a.effect && a.effect.target && a.effect.target.id !== 'idleOverlay'
                    && a.effect.target.closest('#idleOverlay'));
                const rects = () => [...document.querySelectorAll('#idleOverlay .attract-icon, #idleOverlay .attract-clock')]
                    .map((el) => el.getBoundingClientRect());
                window.__ssRects = rects();
                return { icons: document.querySelectorAll('#idleOverlay .attract-icon').length, launchers: launchers.length,
                         anims: __ssAnims.length, running: __ssAnims.filter((a) => a.playState === 'running').length,
                         idleBeat: __e2e.heartbeats.at(-1) && __e2e.heartbeats.at(-1).idle };`);
            expect(shown.icons === shown.launchers, `an icon per launcher: ${JSON.stringify(shown)}`);
            expect(shown.anims === 3 * shown.icons + 2 && shown.running === shown.anims, `the animations: ${JSON.stringify(shown)}`);
            expect(shown.idleBeat === true, 'the screensaver did not beat idle: true at once');
            await sleep(400);
            const moved = await ev(win, `
                const now = [...document.querySelectorAll('#idleOverlay .attract-icon, #idleOverlay .attract-clock')].map((el) => el.getBoundingClientRect());
                const slack = 12; // the spinning icon's box grows by up to ~27 px diagonally
                return { moved: now.filter((r, i) => Math.abs(r.x - __ssRects[i].x) + Math.abs(r.y - __ssRects[i].y) > 1).length, total: now.length,
                         outside: now.filter((r) => r.left < -slack || r.top < -slack || r.right > innerWidth + slack || r.bottom > innerHeight + slack).length };`);
            expect(moved.moved === moved.total, `not every item moved: ${JSON.stringify(moved)}`);
            expect(moved.outside === 0, `an item left the screen: ${JSON.stringify(moved)}`);
            await ev(win, `setLastInputAt(performance.now()); return 0;`);
            await waitFor(win, `!document.querySelector('#idleOverlay .attract-icon')`, 5000);
            const hidden = await ev(win, `return { live: __ssAnims.filter((a) => a.playState !== 'idle').length,
                idleBeat: __e2e.heartbeats.at(-1).idle };`);
            expect(hidden.live === 0, `${hidden.live} screensaver animation(s) not cancelled`);
            expect(hidden.idleBeat === false, 'hiding did not beat idle: false');
            await ev(win, `delete document.hasFocus; delete window.__ssAnims; delete window.__ssRects; return 0;`);
            return { icons: shown.icons, anims: shown.anims };
        },
    },
    {
        name: 'Settings: fixed-size panel + every sub-view opens',
        async run(win, expect) {
            await ev(win, `openSettings(); return 0;`);
            await sleep(400);
            const panel = await ev(win, `
                const r = document.querySelector('#settingsOverlay .settings-panel').getBoundingClientRect();
                return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height,
                         cats: document.querySelectorAll('#settingsMenuList .settings-item').length };`);
            expect(panel.left >= 0 && panel.top >= 0 && panel.right <= WIDTH && panel.bottom <= HEIGHT, `the panel sticks out: ${JSON.stringify(panel)}`);
            expect(panel.w > 600 && panel.h > 400, `panel size: ${panel.w}×${panel.h}`);
            expect(panel.cats >= 5, `categories: ${panel.cats}`);
            await shot(win, '02-settings');
            // A quick switch (settings-toggle.js) has no subview: ✕ flips it in the item list.
            const ids = await ev(win, `return SETTINGS_MENU.map((m) => m.id).filter((id) => id !== 'setup-rerun' && SETTINGS_VIEWS[id].open);`);
            const empty = [];
            for (const id of ids) {
                const html = await ev(win, `
                    setSettingsZone('content'); setSettingsView(${JSON.stringify(id)});
                    await SETTINGS_VIEWS[${JSON.stringify(id)}].open();
                    await new Promise((res) => setTimeout(res, 60));
                    return document.getElementById('settingsContent').innerHTML.length;`);
                if (!html) empty.push(id);
            }
            await ev(win, `closeSettings(${FAKE_PAD}); return 0;`);
            expect(!empty.length, `empty sub-view(s): ${empty.join(', ')}`);
            return { views: ids.length };
        },
    },
    {
        // A switch with a warning (the force close): the item list shows its value as text and ✕ opens its subview with the warning — it is
        // not flipped in place (user decision 2026-12-06; renderer/settings/settings-toggle.js `warning`).
        name: 'Settings: a switch with a warning opens its subview instead of flipping',
        async run(win, expect) {
            const r = await ev(win, `
                openSettings(); __e2e.calls.length = 0;
                setSettingsGroupIndex(SETTINGS_GROUPS.findIndex((g) => g.id === 'devices')); setSettingsZone('items'); setSettingsView(null);
                setSettingsItemsButtonStates({}); setSettingsMenuFocusIndex(groupItems(settingsGroupIndex).findIndex((m) => m.id === 'force-close-combo'));
                renderCategoryList(); renderCategoryItems();
                const row = document.querySelector('#settingsContent .settings-row.focused');
                const isSwitch = !!(row && row.querySelector('.settings-switch'));
                handleSettingsInput(${padFrame(0)}); handleSettingsInput(${padFrame()});
                await new Promise((res) => setTimeout(res, 60));
                const out = { isSwitch, view: settingsView, flips: __e2e.calls.filter((c) => c.name === 'setPref').length,
                              subhead: (document.querySelector('#settingsContent .settings-subhead') || {}).textContent || '' };
                closeSettings(${FAKE_PAD});
                return out;`);
            expect(!r.isSwitch && r.view === 'force-close-combo' && r.flips === 0, `force close row: ${JSON.stringify(r)}`);
            expect(/PS \+ Select/.test(r.subhead), `warning: ${r.subhead}`);
            return r;
        },
    },
    {
        // A sub-view whose query REJECTS (an invoke that timed out / failed — renderer/settings/settings.js `runSubviewOpen`, a list
        // subview's own catch in settings-list-subview.js): the error state in place and a log line, NOT the fatal overlay (the rejection used to reach the global `unhandledrejection` handler).
        name: 'Settings: a sub-view whose query rejects shows the error state, not the fatal overlay',
        async run(win, expect) {
            const r = await ev(win, `
                const n = __e2e.errors.length;
                __e2e.overrides.readLog = () => { throw new Error('ipc timeout'); };
                openSettings(); openSettingsView('log');
                await new Promise((res) => setTimeout(res, 150));
                delete __e2e.overrides.readLog;
                const fatal = document.getElementById('fatalOverlay');
                const out = { content: document.getElementById('settingsContent').textContent,
                              fatalShown: !!fatal && getComputedStyle(fatal).display !== 'none',
                              logged: __e2e.errors.slice(n) };
                __e2e.errors.length = n; // the forwarded log line is expected here
                closeSettings(${FAKE_PAD});
                return out;`);
            expect(!r.fatalShown, 'the fatal overlay came up');
            // the view's own failure text (the list subview's `errorKey`, sv.logFailed)
            expect(/A napló olvasása nem sikerült|Could not read the log/.test(r.content), `content: ${r.content}`);
            expect(r.logged.length === 1 && /settings:log: ipc timeout/.test(r.logged[0]), `logged: ${JSON.stringify(r.logged)}`);
            return r;
        },
    },
    {
        // The TV's speaker appears seconds after a switch to the TV (renderer/settings/output/settings-audio.js `startSinkRefresh`): the open
        // list takes it in without reopening the view, and the focused row stays the same device.
        name: 'Startup display and audio: an audio device appearing meanwhile joins the open list, the focus stays on its device',
        async run(win, expect) {
            await ev(win, `openSettings(); openSettingsView('startup-output'); return 0;`);
            await waitFor(win, `settingsView === 'startup-output' && startupSinks.length === 2`);
            await ev(win, `
                setStartupFocusIndex(startupMonitors.length + 1); renderStartupOutput(); // the 2nd device (USB headphones)
                __e2e.overrides.listAudioSinks = () => ({ ok: true, items: [
                    { name: 'alsa_output.hdmi', description: 'HDMI / TV' },
                    { name: 'alsa_output.hdmi-extra2', description: 'TV speaker' },
                    { name: 'alsa_output.usb', description: 'USB headphones' },
                ] });
                return 0;`);
            await waitFor(win, `document.getElementById('settingsContent').textContent.includes('TV speaker')`, 6000);
            const r = await ev(win, `
                delete __e2e.overrides.listAudioSinks;
                const f = document.querySelector('#settingsContent .settings-item.focused');
                const out = { focused: f && f.textContent.trim(), sinks: startupSinks.length };
                closeSettings(${FAKE_PAD});
                return out;`);
            expect(r.sinks === 3, `devices in the list: ${r.sinks}`);
            expect(/USB headphones/.test(r.focused || ''), `the focus left its device: ${r.focused}`);
            return r;
        },
    },
    {
        name: 'BT pairing: the code-comparison block fits the card under the found device, ✕ answers yes',
        async run(win, expect) {
            await ev(win, `openSettings(); openSettingsView('bt-controller'); return 0;`);
            await waitFor(win, `settingsView === 'bt-controller' && !!document.querySelector('#settingsContent .settings-item')`);
            const r = await ev(win, `
                const st = btState.controller;
                st.found = [{ mac: 'AA:BB:CC:DD:EE:99', name: 'Old Pad', icon: 'input-gaming' }];
                st.busyMac = 'AA:BB:CC:DD:EE:99';
                __e2e.emit('onBtPairRequest', { kind: 'controller', mac: 'AA:BB:CC:DD:EE:99', type: 'confirm', code: '004213' });
                const el = document.querySelector('#settingsContent .bt-pair-prompt');
                const b = el && el.getBoundingClientRect();
                const c = document.getElementById('settingsContent').getBoundingClientRect();
                return { text: el ? el.textContent.replace(/\\s+/g, ' ') : '', box: b && { left: b.left, right: b.right, h: b.height },
                         card: { left: c.left, right: c.right } };`);
            expect(r.text.includes('004213') && r.text.includes('Old Pad'), `the question block: ${JSON.stringify(r.text)}`);
            expect(!!r.box && r.box.left >= r.card.left - 1 && r.box.right <= r.card.right + 1 && r.box.h > 0, `outside the card: ${JSON.stringify(r)}`);
            await shot(win, '02b-bt-pair-confirm');
            const answered = await ev(win, `
                const before = __e2e.calls.length;
                const pad = { buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === BTN.cross, value: i === BTN.cross ? 1 : 0 })), axes: [0, 0, 0, 0] };
                btState.controller.buttonStates = {};
                handleBtDeviceInput(pad, 'controller');
                const call = __e2e.calls.slice(before).find((c) => c.name === 'btPairRespond');
                return { args: call ? call.args.slice(0, 2) : null, prompt: btState.controller.prompt,
                         block: !!document.querySelector('#settingsContent .bt-pair-prompt') };`);
            expect(JSON.stringify(answered.args) === '["AA:BB:CC:DD:EE:99",true]', `btPairRespond: ${JSON.stringify(answered.args)}`);
            expect(!answered.prompt && !answered.block, 'the answered question stayed on screen');
            await ev(win, `btState.controller.busyMac = null; btState.controller.found = []; closeSettings(${FAKE_PAD}); return 0;`);
            return { text: r.text };
        },
    },
    {
        // The DOM stays bounded however long the list is: the panel renders a window of `VIRT_HALF_WINDOW` (120) items on each side of the
        // focus (renderer/games-panel/games-panel-virtual.js) — counted in items, so the screen size does not change it. Walking back up
        // must replace the window, never pile rows up.
        name: 'Games panel: 16 000 RetroArch ROMs, virtualized list, deep focus is visible, the DOM stays bounded (list + grid, deep + back)',
        async run(win, expect) {
            await ev(win, `setGamesPanelMemory(null); openGamesPanel(); return 0;`);
            await waitFor(win, `gamesPanelRetroUnified && gamesPanelRetroUnified.length > 15000`);
            await sleep(300);
            const panelEls = `document.querySelectorAll('#gamesOverlay *').length`;
            const frames = `await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));`;
            const r1 = await ev(win, `
                return { rows: gamesPanelVisibleRows.length, els: ${panelEls},
                         dom: document.querySelectorAll('#gamesPanelContent .settings-item, #gamesPanelContent .game-cell').length };`);
            expect(r1.rows > 16000, `visible rows: ${r1.rows}`);
            expect(r1.dom < 800, `not virtualized: ${r1.dom} DOM rows`);
            const t0 = Date.now();
            const r2 = await ev(win, `
                setGamesPanelFocusIndex(12000); renderGamesPanel(); ${frames}
                renderGamesPanel(); ${frames}
                const c = document.getElementById('gamesPanelContent').getBoundingClientRect();
                const f = document.querySelector('#gamesPanelContent .focused');
                if (!f) return { found: false };
                const fr = f.getBoundingClientRect();
                return { found: true, inView: fr.top >= c.top - 1 && fr.bottom <= c.bottom + 1, fTop: fr.top, cTop: c.top, cBottom: c.bottom,
                         els: ${panelEls} };`);
            const ms = Date.now() - t0;
            expect(r2.found, 'no focused row in the DOM');
            expect(r2.inView, `the focused row is not visible: ${JSON.stringify(r2)}`);
            await shot(win, '03-games-deep');
            // Back up from deep in the list, a render per 250 items, then the same in the grid (a cover cell is ~4 elements).
            const walkBack = `for (let i = 12000; i >= 0; i -= 250) { setGamesPanelFocusIndex(i); renderGamesPanel(); }
                ${frames} renderGamesPanel(); ${frames} return ${panelEls};`;
            const listBack = await ev(win, walkBack);
            const grid = await ev(win, `
                setGamesViewModeMap({ all: 'grid' }); setGamesPanelFocusIndex(0); renderGamesPanel(); ${frames}
                const top = ${panelEls};
                setGamesPanelFocusIndex(12000); renderGamesPanel(); ${frames} renderGamesPanel(); ${frames}
                return { top, deep: ${panelEls} };`);
            const gridBack = await ev(win, walkBack);
            await ev(win, `setGamesViewModeMap({}); setGamesPanelFocusIndex(0); renderGamesPanel(); return 0;`);
            const els = { list: { top: r1.els, deep: r2.els, back: listBack }, grid: { ...grid, back: gridBack } };
            for (const [mode, counts] of Object.entries(els)) {
                for (const [where, n] of Object.entries(counts)) {
                    expect(n < GAMES_PANEL_MAX_ELEMENTS[mode], `${mode}, ${where}: ${n} elements in the panel (bound ${GAMES_PANEL_MAX_ELEMENTS[mode]})`);
                }
            }
            return { rows: r1.rows, dom: r1.dom, deepJumpMs: ms, els };
        },
    },
    {
        // ▲ from the second grid row keeps the column: a top-row cell other than the first must scroll the chip row back into view too.
        name: 'Games panel: in the ALL grid ▲ onto the top row (not its first cell) brings the chip row back into view',
        async run(win, expect) {
            await ev(win, `setGamesPanelMemory(null); openGamesPanel(); return 0;`);
            await waitFor(win, `gamesPanelRetroUnified && gamesPanelRetroUnified.length > 15000`);
            const frames = `await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));`;
            const r = await ev(win, `
                setGamesViewModeMap({ all: 'grid' }); setGamesPanelFocusIndex(0); renderGamesPanel(); ${frames}
                const cols = gamesPanelGridCols;
                setGamesPanelFocusIndex(40 * cols + 2); renderGamesPanel(); ${frames}
                setGamesPanelFocusIndex(cols + 2); renderGamesPanel(); ${frames} // row by row back up: the second row at the top edge
                const content = $('gamesPanelContent');
                const chipRow = () => document.querySelector('#gamesPanelContent .games-filter').getBoundingClientRect();
                const hiddenBefore = chipRow().bottom <= content.getBoundingClientRect().top + 1;
                const pad = (b) => ({ buttons: Object.assign([], b), axes: [] });
                handleGamesPanelInput(pad({}));
                handleGamesPanelInput(pad({ [BTN.up]: { pressed: true } })); handleGamesPanelInput(pad({}));
                ${frames}
                return { cols, hiddenBefore, focus: gamesPanelFocusIndex, scrollTop: content.scrollTop,
                    chipsShown: chipRow().top >= content.getBoundingClientRect().top - 1 };`);
            await ev(win, `setGamesViewModeMap({}); closeGamesPanel(${FAKE_PAD}); setGamesPanelMemory(null); return 0;`);
            expect(r.cols > 2, `grid columns: ${r.cols}`);
            expect(r.hiddenBefore, `the chip row was in view on the second row already: ${JSON.stringify(r)}`);
            expect(r.focus === 2, `▲ from the second row: focus ${r.focus} (expected 2)`);
            expect(r.chipsShown && r.scrollTop === 0, `the top row's third cell left the chip row out of view: ${JSON.stringify(r)}`);
            return r;
        },
    },
    {
        // Inside a RetroArch system's ROM list the panel title names the system (one line, even for a long name);
        // stepping back restores "Games".
        name: 'Games panel: the RetroArch drill-down title shows the open system',
        async run(win, expect) {
            await ev(win, `setGamesPanelMemory(null); openGamesPanel(); return 0;`);
            await waitFor(win, `gamesPanelRows.some((r) => r.type === 'retro-system')`);
            const system = await ev(win, `return gamesPanelRows.find((r) => r.type === 'retro-system').system;`);
            await ev(win, `openRetroSystem(${JSON.stringify(system)}).catch(() => {}); return 0;`);
            await waitFor(win, `gamesPanelSystemGames.length > 0`);
            const inside = await ev(win, `
                const el = document.getElementById('gamesPanelTitle');
                const lh = parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.5;
                return { text: el.textContent, oneLine: el.getBoundingClientRect().height <= lh * 1.5 };`);
            expect(inside.text.includes(system), `the title does not name the system: "${inside.text}" (expected: ${system})`);
            expect(inside.oneLine, 'the system title wraps onto several lines');
            await shot(win, '03b-games-retro-system');
            const back = await ev(win, `
                backFromRetroSystem();
                const t = document.getElementById('gamesPanelTitle').textContent;
                closeGamesPanel(${FAKE_PAD}); setGamesPanelMemory(null);
                return { t, expected: tr('games.card') };`);
            expect(back.t === back.expected, `after stepping back: "${back.t}" (expected: "${back.expected}")`);
            return { title: inside.text };
        },
    },
    {
        // A collapsed RetroArch title (lib/games/retroarch-lists.js): its details card has "Versions (n)" right under Launch, ✕ lists the
        // versions, ✕ on one switches the card to it (its own name / ROM path, the focus stays on the row).
        name: 'RetroArch versions: the details card lists the versions of a collapsed title, ✕ switches the card to one',
        async run(win, expect) {
            const NONE = '[{ pressed: false }]';
            const X = '[{ pressed: true }]';
            await ev(win, `setGamesPanelMemory(null); openGamesPanel(); return 0;`);
            await waitFor(win, `gamesPanelRows.some((r) => r.type === 'retro-system')`);
            const system = await ev(win, `return gamesPanelRows.find((r) => r.type === 'retro-system').system;`);
            await ev(win, `openRetroSystem(${JSON.stringify(system)}).catch(() => {}); return 0;`);
            await waitFor(win, `gamesPanelSystemGames.length > 0`);
            await ev(win, `setGamesPanelFocusIndex(0); renderGamesPanel(); openGameDetailsForFocused(); return 0;`);
            await waitFor(win, `gamesDetails.isOpen() && !!document.querySelector('#gamesDetailsContent .game-details-facts')`);
            // the content database's facts (lib/games/metadata/retroarch-metadata.js), "Max. players" after the year
            const facts = await ev(win, `
                return [...document.querySelectorAll('#gamesDetailsContent .game-details-facts dt')].map((dt) => [dt.textContent,
                    dt.nextElementSibling ? dt.nextElementSibling.textContent : '']);`);
            // the request carries the entry's name: main looks the RetroArch game up by its playlist label (it was missing until 2026-12-05)
            const sent = await ev(win, `
                const c = __e2e.calls.filter((x) => x.name === 'getGameDetails').pop();
                return { arg: c && c.args[0], name: gameDetailsEntry.name };`);
            expect(!!sent.name && sent.arg && sent.arg.name === sent.name, `getGameDetails without the entry's name: ${JSON.stringify(sent)}`);
            const labels = facts.map(([l]) => l);
            const players = facts.find(([l]) => l === 'Max. játékos' || l === 'Max. players');
            expect(players && players[1].startsWith('3'), `no "Max. players: 3" fact: ${JSON.stringify(facts)}`);
            expect(labels.indexOf(players[0]) === labels.indexOf(facts.find(([, v]) => v.startsWith('1993'))[0]) + 1,
                `"Max. players" is not right after the year: ${JSON.stringify(labels)}`);
            const list = await ev(win, `
                const rows = gameDetailsActions();
                setGameDetailsFocus(rows.findIndex((a) => a.id === 'variants'));
                renderGameDetails();
                handleGameDetailsInput({ buttons: ${NONE}, axes: [] });
                handleGameDetailsInput({ buttons: ${X}, axes: [] });
                return { index: rows.findIndex((a) => a.id === 'variants'), open: variantsListOpen(),
                         items: document.querySelectorAll('#gamesDetailsContent .settings-item').length,
                         name: gameDetailsEntry.name };`);
            expect(list.index === 1, `the Versions row is not right under Launch: ${list.index}`);
            expect(list.open && list.items === 2, `the version list: ${JSON.stringify(list)}`);
            await shot(win, '05c-game-versions');
            const sw = await ev(win, `
                variantsList.focus = 1;
                handleGameDetailsInput({ buttons: ${NONE}, axes: [] });
                handleGameDetailsInput({ buttons: ${X}, axes: [] });
                return { name: gameDetailsEntry.name, title: document.getElementById('gamesDetailsTitle').textContent,
                         path: gameDetailsEntry.params.path, key: gameDetailsEntry.key, open: variantsListOpen(),
                         focused: (gameDetailsActions()[gameDetailsFocus] || {}).id };`);
            expect(sw.name === `${list.name} (Europe)` && sw.title === sw.name, `the card did not switch: ${JSON.stringify(sw)}`);
            expect(sw.path.endsWith('.eu') && sw.key === `retroarch:${system}:${sw.name}`, `the switched entry: ${JSON.stringify(sw)}`);
            expect(!sw.open && sw.focused === 'variants', `after the switch: ${JSON.stringify(sw)}`);
            await ev(win, `closeGameDetails(${FAKE_PAD}); backFromRetroSystem(); closeGamesPanel(${FAKE_PAD}); setGamesPanelMemory(null); return 0;`);
            return sw;
        },
    },
    {
        // Frame generation's flow scale (renderer/games-panel/games-panel-frame-gen.js): the row sits under the multiplier only while
        // that is on; ✕ saves the next value (100% → 75%) for the game's key and the row shows it.
        name: 'Frame generation: the flow scale row appears with a multiplier on, ✕ steps it to 75%',
        async run(win, expect) {
            const NONE = '[{ pressed: false }]';
            const X = '[{ pressed: true }]';
            await ev(win, `setGamesPanelMemory(null); openGamesPanel(); return 0;`);
            await waitFor(win, `gamesPanelRows.some((r) => r.type === 'retro-system')`);
            const system = await ev(win, `return gamesPanelRows.find((r) => r.type === 'retro-system').system;`);
            await ev(win, `openRetroSystem(${JSON.stringify(system)}).catch(() => {}); return 0;`);
            await waitFor(win, `gamesPanelSystemGames.length > 0`);
            await ev(win, `setGamesPanelFocusIndex(0); renderGamesPanel(); openGameDetailsForFocused(); return 0;`);
            await waitFor(win, `gamesDetails.isOpen() && !!frameGenRow && frameGenRow.multiplier !== null`);
            const off = await ev(win, `return gameDetailsActions().map((a) => a.id);`);
            expect(off.includes('framegen') && !off.includes('framegen-flow'), `frame generation off: ${JSON.stringify(off)}`);
            const r = await ev(win, `
                frameGenRow.multiplier = 2; frameGenRow.ready = true;
                const ids = gameDetailsActions().map((a) => a.id);
                setGameDetailsFocus(ids.indexOf('framegen-flow'));
                renderGameDetails();
                handleGameDetailsInput({ buttons: ${NONE}, axes: [] });
                handleGameDetailsInput({ buttons: ${X}, axes: [] });
                return { ids, key: frameGenRow.key };`);
            expect(r.ids.indexOf('framegen-flow') === r.ids.indexOf('framegen') + 1, `the flow scale row is not under the multiplier: ${JSON.stringify(r.ids)}`);
            await waitFor(win, `frameGenRow.flowScale === 0.75`);
            const after = await ev(win, `
                const c = __e2e.calls.filter((x) => x.name === 'setFrameGenFlowScale').pop();
                const el = document.querySelector('#gamesDetailsContent .settings-item.focused');
                return { args: c && c.args, label: el ? el.textContent : '' };`);
            expect(after.args && after.args[0] === r.key && after.args[1] === 0.75, `setFrameGenFlowScale: ${JSON.stringify(after.args)}`);
            expect(after.label.includes('75%'), `the focused row: "${after.label}"`);
            await ev(win, `closeGameDetails(${FAKE_PAD}); backFromRetroSystem(); closeGamesPanel(${FAKE_PAD}); setGamesPanelMemory(null); return 0;`);
            return after;
        },
    },
    {
        // The header's download chips (renderer/home/download-status.js, the main side lib/downloads/download-activity.js): a row left
        // of the clock with the controller badge, at most 3 chips + "+N", the bar's % / the sliding segment, a broken icon → the
        // fallback icon; an empty push hides the row.
        name: 'download chips: left of the clock, 3 + "+N", the % and the sliding bar, a broken icon falls back; an empty push hides them',
        async run(win, expect) {
            const items = [
                { id: 'retroarch', kind: 'install', name: 'RetroArch', icon: 'assets/icons/retroarch.svg', pct: 42, state: 'active' },
                { id: 'pcsx2', kind: 'update', name: 'PCSX2', icon: 'assets/icons/does-not-exist.svg', pct: null, state: 'active' },
                { id: 'steam', kind: 'details', name: 'Steam', icon: 'assets/icons/steam.svg', pct: null, state: 'done' },
                { id: 'melonds', kind: 'covers', name: 'melonDS', icon: '', pct: null, state: 'active' },
            ];
            await ev(win, `__e2e.emit('onDownloadActivity', { items: ${JSON.stringify(items)} }); return 0;`);
            await sleep(400); // the icons load / fail, the bar's width transition
            await shot(win, '01b-download-chips');
            const r = await ev(win, `
                const box = document.getElementById('downloadStatus');
                const chips = [...box.querySelectorAll('.dl-chip')];
                const clock = document.getElementById('clock').getBoundingClientRect();
                const row = box.getBoundingClientRect();
                return {
                    hidden: box.hidden, ids: chips.map((c) => c.dataset.dl), more: (box.querySelector('.dl-more') || {}).textContent,
                    label: chips[0].getAttribute('aria-label'), width: chips[0].querySelector('.dl-fill').style.width,
                    sliding: chips.map((c) => c.querySelector('.dl-bar').classList.contains('sliding')),
                    done: chips[2].classList.contains('done'), brokenIcon: chips[1].querySelector('.dl-icon').src.slice(0, 5),
                    leftOfClock: row.right <= clock.left, sameLine: Math.abs((row.top + row.bottom) / 2 - (clock.top + clock.bottom) / 2) < 12,
                    visible: row.width > 0 && getComputedStyle(box).display !== 'none',
                };`);
            expect(!r.hidden && r.visible, `the row is not shown: ${JSON.stringify(r)}`);
            expect(JSON.stringify(r.ids) === JSON.stringify(['retroarch', 'pcsx2', 'steam']), `chips: ${JSON.stringify(r.ids)}`);
            expect(r.more === '+1', `"+N": ${r.more}`);
            expect(r.width === '42%' && /RetroArch/.test(r.label) && /42%/.test(r.label), `the % chip: ${r.width} / ${r.label}`);
            expect(JSON.stringify(r.sliding) === JSON.stringify([false, true, false]), `sliding bars: ${JSON.stringify(r.sliding)}`);
            expect(r.done, 'the finished chip is not marked done');
            expect(r.brokenIcon === 'data:', `a broken icon did not fall back: ${r.brokenIcon}`);
            await ev(win, `__e2e.emit('onDownloadActivity', { items: ${JSON.stringify(items)} }); return 0;`); // the next progress push
            await sleep(300);
            const again = await ev(win, `return document.querySelectorAll('#downloadStatus .dl-chip')[1].querySelector('.dl-icon').src.slice(0, 5);`);
            expect(again === 'data:', `the next push put the broken icon back: ${again}`);
            expect(r.leftOfClock && r.sameLine, `not in the clock's row, left of it: ${JSON.stringify(r)}`);
            await ev(win, `__e2e.emit('onDownloadActivity', { items: [] }); return 0;`);
            const gone = await ev(win, `const box = document.getElementById('downloadStatus');
                return { hidden: box.hidden, chips: box.querySelectorAll('.dl-chip').length, display: getComputedStyle(box).display };`);
            expect(gone.hidden && gone.chips === 0 && gone.display === 'none', `an empty push left: ${JSON.stringify(gone)}`);
            return r;
        },
    },
    {
        name: 'RetroArch card menu: "One entry per game" flips the retroOneVariant preference, its push toasts',
        async run(win, expect) {
            await ev(win, `openCardMenu('retroarch'); return 0;`);
            await waitFor(win, `cardMenu.isOpen() && cardMenuRootRows().some((r) => r.id === 'retroOneVariant')`);
            await sleep(100); // the getPref of the opening
            const r = await ev(win, `
                const row = cardMenuRootRows().find((x) => x.id === 'retroOneVariant');
                const before = __e2e.calls.length;
                selectCardMenuRow(${FAKE_PAD}, row);
                const call = __e2e.calls.slice(before).find((c) => c.name === 'setPref');
                __e2e.emit('onPrefChanged', { key: 'retroOneVariant', ok: true, value: false });
                return { label: row.label, call: call && call.args,
                         after: cardMenuRootRows().find((x) => x.id === 'retroOneVariant').label,
                         toast: document.getElementById('status') ? document.getElementById('status').textContent : '' };`);
            expect(JSON.stringify(r.call) === JSON.stringify(['retroOneVariant', false]), `setPref: ${JSON.stringify(r.call)}`);
            expect(r.label !== r.after, `the row did not follow the push: ${JSON.stringify(r)}`);
            await ev(win, `__e2e.emit('onPrefChanged', { key: 'retroOneVariant', ok: true, value: true }); closeCardMenu(${FAKE_PAD}); return 0;`);
            return r;
        },
    },
    {
        name: 'RetroArch card menu: "Download missing covers" — the estimate per system, start every system, the job push, back',
        async run(win, expect) {
            const NES = 'Nintendo - Nintendo Entertainment System';
            // anchored low, like next to a tile in the bottom row (sidebar-launcher-grid.js openAnchoredCardMenu)
            await ev(win, `const ov = $('cardMenuOverlay'); ov.style.setProperty('--pop-x', '700px'); ov.style.setProperty('--pop-y', '600px');
                ov.classList.add('anchored'); openCardMenu('retroarch'); return 0;`);
            await waitFor(win, `cardMenu.isOpen() && cardMenuRootRows().some((r) => r.id === 'retroCovers')`);
            // only the small 'actions' page stays next to the tile — the settings page opens in the middle, whole on the screen
            const root = await ev(win, `await new Promise((r) => setTimeout(r, 250)); // the entry animation (scale 0.96 → 1)
                const b = document.querySelector('#cardMenuOverlay .settings-panel').getBoundingClientRect();
                return { page: $('cardMenuOverlay').dataset.page, top: b.top, bottom: b.bottom, mid: Math.round((b.left + b.right) / 2), w: innerWidth, h: innerHeight };`);
            expect(root.page === 'root' && root.bottom <= root.h && Math.abs(root.mid - root.w / 2) <= 2,
                `the settings page is not centered / runs off the screen: ${JSON.stringify(root)}`);
            await ev(win, `selectCardMenuRow(${FAKE_PAD}, cardMenuRootRows().find((r) => r.id === 'retroCovers')); return 0;`);
            await waitFor(win, `cardMenuPage === 'covers' && retroCovers && retroCovers.items[0] && retroCovers.items[0].est && retroCovers.items[0].est.known`);
            await shot(win, '07-card-menu-covers');
            const page = await ev(win, `
                const rows = [...document.querySelectorAll('#cardMenuContent .card-covers-row')].map((el) => el.textContent);
                const asked = __e2e.calls.filter((c) => c.name === 'estimateRetroarchCovers').map((c) => c.args[0]);
                const box = document.querySelector('#cardMenuOverlay .settings-panel').getBoundingClientRect();
                return { rows, asked, ids: retroCoversRows().map((r) => r.id), box: { top: box.top, bottom: box.bottom }, fits: box.bottom <= innerHeight };`);
            expect(page.ids.length === 10 && page.ids[0] === 'all', `rows: ${JSON.stringify(page.ids)}`);
            expect(page.fits, `the panel runs off the screen: ${JSON.stringify(page.box)}`);
            expect(JSON.stringify(page.asked) === JSON.stringify([NES]), `only the system with gaps is estimated: ${JSON.stringify(page.asked)}`);
            expect(/2707/.test(page.rows[1]) && /GB/.test(page.rows[1]), `the estimate on the row: ${page.rows[1]}`);
            const run = await ev(win, `
                setCardMenuFocus(0);
                const before = __e2e.calls.length;
                selectRetroCoversRow(retroCoversRows()[0]);
                const start = __e2e.calls.slice(before).find((c) => c.name === 'startRetroarchCovers');
                __e2e.emit('onRetroarchCoversState', { current: { system: '${NES}', done: 5, total: 2707, got: 5 }, queue: [], finished: null });
                const running = document.querySelectorAll('#cardMenuContent .card-covers-row')[1].textContent;
                const top = retroCoversRows()[0].id;
                __e2e.emit('onRetroarchCoversState', { current: null, queue: [],
                    finished: { seq: 1, system: '${NES}', got: 2700, total: 2707, outcome: 'done' } });
                const toasts = [$('status').textContent, ..._toastQueue.map((q) => q.msg)];
                return { start: start && start.args, running, top, toast: toasts.find((m) => /2700/.test(m)) || toasts.join(' | '),
                         after: retroCovers.items[0].missing };`);
            expect(run.start && run.start[0] === null, `start every system: ${JSON.stringify(run.start)}`);
            expect(/5 \/ 2707/.test(run.running), `the running row: ${run.running}`);
            expect(run.top === 'cancel', `the top row while running: ${run.top}`);
            expect(/2700/.test(run.toast), `the finished toast: ${run.toast}`);
            expect(run.after === 111, `the missing count after the run: ${run.after}`);
            // ○ = the page's onBack (handleRetroCoversInput)
            const back = await ev(win, `setRetroCoversGen(retroCoversGen + 1); cardMenuBackToRoot('retroCovers');
                return { page: cardMenuPage, row: cardMenuRootRows()[cardMenuFocus].id };`);
            expect(back.page === 'root' && back.row === 'retroCovers', `back: ${JSON.stringify(back)}`);
            await ev(win, `closeCardMenu(${FAKE_PAD}); setToastQueue([]); dismissStatus($('status').textContent); return 0;`);
            return { page, run, back };
        },
    },
    {
        name: 'Games search: docked keyboard, filtering, the list above the keyboard',
        async run(win, expect) {
            await ev(win, `if (!gamesPanel.isOpen()) { setGamesPanelMemory(null); openGamesPanel(); } return 0;`);
            await waitFor(win, `gamesPanel.isOpen() && gamesPanelRows.length > 0`);
            await ev(win, `setGamesPanelFocusIndex(0); renderGamesPanel(); openGamesSearch(); return 0;`);
            await waitFor(win, `keyboardPanel.isOpen()`);
            await ev(win, `for (const ch of 'zelda') kbKey(ch); return 0;`);
            await sleep(400);
            const r = await ev(win, `
                const kb = document.querySelector('#keyboardOverlay .keyboard-panel') || document.querySelector('#keyboardOverlay > *');
                const k = kb.getBoundingClientRect();
                const c = document.getElementById('gamesPanelContent').getBoundingClientRect();
                const bar = document.querySelector('.games-search');
                return { query: gamesPanelQuery, rows: gamesPanelVisibleRows.length,
                         docked: document.getElementById('gamesOverlay').classList.contains('kb-docked'),
                         kbTop: k.top, kbBottom: k.bottom, listBottom: c.bottom,
                         barText: bar ? bar.textContent : '' };`);
            expect(r.query === 'zelda', `query: ${r.query}`);
            expect(r.rows > 0 && r.rows < 16000, `filtered rows: ${r.rows}`);
            expect(r.docked, 'the panel did not get the kb-docked class');
            expect(r.kbBottom <= HEIGHT + 1, `the keyboard sticks out: ${r.kbBottom}`);
            expect(r.listBottom <= r.kbTop + 2, `the list extends below the keyboard (${r.listBottom} > ${r.kbTop})`);
            // Search v2: every chip carries its match count, the active one = the list, a chip without a match is dimmed.
            const chipsOf = `return [...document.querySelectorAll('#gamesPanelContent .games-filter-chip')].map((c) => ({
                label: c.firstChild ? c.firstChild.textContent : '', count: c.querySelector('.games-filter-count') ? c.querySelector('.games-filter-count').textContent : null,
                dim: c.classList.contains('no-match'), active: c.classList.contains('active') }));`;
            const chips = await ev(win, chipsOf);
            const active = chips.find((c) => c.active);
            expect(chips.length > 1 && chips.every((c) => c.count !== null), `a chip without a count: ${JSON.stringify(chips)}`);
            expect(active && Number(active.count) === r.rows, `active chip count ${active && active.count} ≠ ${r.rows} rows`);
            expect(chips.some((c) => c.dim && c.count === '0'), `no dimmed 0 chip: ${JSON.stringify(chips)}`);
            expect(chips.every((c) => c.dim === (c.count === '0')), `dimmed ≠ zero: ${JSON.stringify(chips)}`);
            await shot(win, '04-games-search');
            // live mode: Esc keeps the text (closes the keyboard); then the search is cleared
            await ev(win, `kbKey('cancel'); return 0;`);
            await waitFor(win, `!keyboardPanel.isOpen()`);
            await ev(win, `setGamesQuery(''); return 0;`);
            await sleep(100);
            const cleared = await ev(win, chipsOf);
            expect(cleared.every((c) => c.count === null && !c.dim), `counts stay after the search is cleared: ${JSON.stringify(cleared)}`);
            await ev(win, `closeGamesPanel(${FAKE_PAD}); return 0;`);
            return { ...r, chips };
        },
    },
    {
        name: 'Games filters: △ opens Filters, ▶ picks SNES — ALL narrows to its ROMs (the chip row back in view), the bar + chip count follow; ✕ on "Clear" resets; late data shows up',
        async run(win, expect) {
            await ev(win, `setGamesPanelMemory(null); storeGamesFacetFilter(FACET_FILTER_NONE); openGamesPanel(); return 0;`);
            await waitFor(win, `gamesPanel.isOpen() && !!gamesPanelRetroUnified && gamesPanelRetroUnified.length > 15000 && !!gamesFacetData`);
            const tapJs = `const pad = (b) => ({ buttons: Object.assign([], b), axes: [] });
                const tap = (h, b) => { h(pad({ [b]: { pressed: true } })); h(pad({})); };`;
            const all = await ev(win, `return gamesPanelVisibleRows.length;`);
            // From a scrolled-down list (the filter resets the focus to the first row — the chip row must come back into view).
            await ev(win, `setGamesPanelFocusIndex(400); renderGamesPanel();
                await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))); return 0;`);
            const r1 = await ev(win, `${tapJs}
                handleGamesPanelInput(pad({}));
                tap(handleGamesPanelInput, BTN.triangle);
                const open = gamesFilter.isOpen();
                handleGamesFilterInput(pad({})); // the entering △ released
                for (let i = 0; i < 12 && gamesFacetFilter.platform !== 'snes'; i++) tap(handleGamesFilterInput, BTN.right);
                const f = document.querySelector('#gamesFilterContent .settings-item.focused');
                const panel = document.querySelector('#gamesFilterOverlay .settings-panel').getBoundingClientRect();
                return { open, rows: gamesFilterRows.map((x) => x.dim || x.id || x.kind), platform: gamesFacetFilter.platform,
                    value: f && f.querySelector('.settings-row-value') ? f.querySelector('.settings-row-value').textContent : '',
                    count: f && f.querySelector('.games-facet-count') ? Number(f.querySelector('.games-facet-count').textContent) : -1,
                    fits: panel.bottom <= window.innerHeight + 1 };`);
            await shot(win, '04b-games-filters');
            const r2 = await ev(win, `${tapJs}
                tap(handleGamesFilterInput, BTN.circle); // ○ closes the popup, not the panel
                await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
                const bar = document.querySelector('#gamesPanelContent .games-facet-bar');
                const chip = document.querySelector('#gamesPanelContent .games-filter-chip.active .games-filter-count');
                const top = $('gamesPanelContent').getBoundingClientRect().top;
                const chipRow = document.querySelector('#gamesPanelContent .games-filter').getBoundingClientRect();
                const focused = document.querySelector('#gamesPanelContent .focused');
                return { closed: !gamesFilter.isOpen(), panelOpen: gamesPanel.isOpen(), visible: gamesPanelVisibleRows.length,
                    snesOnly: gamesPanelVisibleRows.every((x) => x.retroSystem === 'Nintendo - Super Nintendo Entertainment System'),
                    bar: bar ? bar.textContent : '', chip: chip ? Number(chip.textContent) : -1,
                    chipsShown: chipRow.top >= top - 1,
                    focusClear: !!focused && !!bar && focused.getBoundingClientRect().top >= bar.getBoundingClientRect().bottom - 1 };`);
            await shot(win, '04c-games-filtered');
            const r3 = await ev(win, `${tapJs}
                openGamesFilter();
                handleGamesFilterInput(pad({}));
                setGamesFilterFocusIndex(gamesFilterRows.findIndex((x) => x.kind === 'clear'));
                const hadClear = gamesFilterFocusIndex >= 0;
                tap(handleGamesFilterInput, BTN.cross);
                const clearGone = !gamesFilterRows.some((x) => x.kind === 'clear');
                closeGamesFilter(pad({}));
                return { hadClear, clearGone, active: isFacetFilterActive(gamesFacetFilter), visible: gamesPanelVisibleRows.length,
                    bar: !!document.querySelector('#gamesPanelContent .games-facet-bar') };`);
            // Data arriving while the panel is open (the first run's Steam store prefetch): main's push → the open list refetches.
            const before = await ev(win, `setGamesFacetFilter({ ...FACET_FILTER_NONE, players: 2 }); renderGamesPanel();
                const data = structuredClone(gamesFacetData);
                for (const k of Object.keys(data.keys)) data.keys[k].players = 2;
                __e2e.overrides.getGameFacets = () => ({ ok: true, ...data });
                return gamesPanelVisibleRows.length;`);
            await ev(win, `__e2e.emit('onGameFacetsChanged'); return 0;`);
            await waitFor(win, `gamesPanelVisibleRows.length !== ${before}`);
            const after = await ev(win, `delete __e2e.overrides.getGameFacets; const n = gamesPanelVisibleRows.length;
                setGamesFacetFilter(FACET_FILTER_NONE); refreshGameFacetsInBackground(); return n;`);
            await ev(win, `closeGamesPanel(${FAKE_PAD}); return 0;`);
            expect(r1.open && r1.rows.slice(0, 4).join() === 'platform,genre,players,unplayed', `popup: ${JSON.stringify(r1)}`);
            expect(r1.platform === 'snes' && r1.value === 'SNES' && r1.fits, `platform row: ${JSON.stringify(r1)}`);
            expect(r2.closed && r2.panelOpen, `○: ${JSON.stringify(r2)}`);
            expect(r2.visible > 0 && r2.visible < all && r2.snesOnly, `ALL under SNES: ${r2.visible} of ${all}`);
            expect(r1.count === r2.visible && r2.chip === r2.visible, `counts: popup ${r1.count}, chip ${r2.chip}, rows ${r2.visible}`);
            expect(/SNES/.test(r2.bar), `bar: ${r2.bar}`);
            expect(r2.chipsShown && r2.focusClear, `after filtering a scrolled list: chip row shown ${r2.chipsShown}, first row clear of the bar ${r2.focusClear}`);
            expect(r3.hadClear && r3.clearGone && !r3.active && !r3.bar && r3.visible === all, `clear: ${JSON.stringify(r3)}`);
            expect(before > 0 && after > before, `late data: 2+ players ${before} → ${after} after game-facets-changed`);
            return { all, snes: r2.visible, players2: `${before} → ${after}` };
        },
    },
    {
        name: 'Games panel input: the left stick steps, a held □ pins, a short □ opens the details card (fits, ○ closes without launching)',
        async run(win, expect) {
            await ev(win, `setGamesPanelMemory(null); openGamesPanel(); return 0;`);
            await waitFor(win, `gamesPanelVisibleRows.some((r) => r.type === 'unified')`);
            const SQ = '[{ pressed: false }, { pressed: false }, { pressed: true }]';
            // The real input path: a released frame (resetting the opening state), then the left stick down / up — through
            // `foldLeftStick` like pollGamepad (the stick arrives as D-pad buttons).
            const stick = await ev(win, `
                const start = gamesPanelVisibleRows.findIndex((r) => r.type === 'unified');
                setGamesPanelFocusIndex(start);
                renderGamesPanel();
                const frame = (x, y) => handleGamesPanelInput(foldLeftStick({ buttons: [{ pressed: false }], axes: [x, y] }));
                frame(0, 0);
                frame(0, 0.9);
                const down = gamesPanelFocusIndex;
                frame(0, 0);
                frame(0, -0.9);
                const back = gamesPanelFocusIndex;
                frame(0, 0);
                return { start, down, back };`);
            expect(stick.down > stick.start && stick.back === stick.start, `left stick ▼▲: ${JSON.stringify(stick)}`);
            // □ held > HOLD_MS = favorite (no details card on the release). A spy on the IPC call, answering "nothing changed": the real
            // answer's toast would linger into the later scenarios, and the stub keeps no favorites state.
            await ev(win, `
                window.__e2ePins = [];
                __e2e.overrides.toggleFavoriteGame = (e) => { window.__e2ePins.push(e && e.key); return null; };
                handleGamesPanelInput({ buttons: ${SQ}, axes: [] }); return 0;`);
            await sleep(HOLD_WAIT_MS);
            const pin = await ev(win, `
                handleGamesPanelInput({ buttons: ${SQ}, axes: [] });
                handleGamesPanelInput({ buttons: [], axes: [] });
                delete __e2e.overrides.toggleFavoriteGame;
                return { pins: window.__e2ePins, details: gamesDetails.isOpen() };`);
            expect(pin.pins.length === 1 && !!pin.pins[0], `held □ → favorite toggles: ${JSON.stringify(pin.pins)}`);
            expect(!pin.details, 'the held □ opened the details card');
            // A short □ = details card, on the release.
            await ev(win, `
                handleGamesPanelInput({ buttons: ${SQ}, axes: [] });
                handleGamesPanelInput({ buttons: [], axes: [] });
                return 0;`);
            await waitFor(win, `gamesDetails.isOpen() && !!document.querySelector('#gamesDetailsContent .game-details-facts')`);
            await sleep(300); // the panel's entry animation
            const r = await ev(win, `
                const p = document.querySelector('#gamesDetailsOverlay .settings-panel').getBoundingClientRect();
                const text = document.getElementById('gamesDetailsContent').textContent;
                return { launching: isLaunching, bottom: p.bottom, right: p.right,
                         facts: document.querySelectorAll('#gamesDetailsContent .game-details-facts dt').length,
                         actions: document.querySelectorAll('#gamesDetailsContent .game-details-actions .settings-item').length,
                         hasSuggestion: text.includes('covers/steam/1.png'),
                         coverOrigin: [...document.querySelectorAll('#gamesDetailsContent .game-details-facts dt')]
                             .filter((dt) => dt.textContent === tr('games.detailsCover'))
                             .map((dt) => [dt.nextElementSibling.firstChild.textContent,
                                 (dt.nextElementSibling.querySelector('.game-details-sub') || {}).textContent]).pop(),
                         coverOriginWant: tr('games.artSourceVia', { source: 'RetroArch', service: 'libretro-thumbnails' }),
                         frameGen: [...document.querySelectorAll('#gamesDetailsContent .game-details-actions .settings-item')]
                             .some((el) => el.textContent.startsWith(tr('games.detailsFrameGen'))),
                         mangohud: [...document.querySelectorAll('#gamesDetailsContent .game-details-actions .settings-item')]
                             .some((el) => el.textContent.startsWith(tr('games.detailsMangohud'))) };`);
            expect(!r.launching, 'the □ launched the game');
            expect(r.bottom <= HEIGHT + 1 && r.right <= WIDTH + 1, `the card sticks out: ${JSON.stringify(r)}`);
            expect(r.facts >= 3, `few fact rows: ${r.facts}`);
            expect(r.actions === 9, `actions: ${r.actions}`); // launch, pin, collections, launch options, frame generation, overlay, cover, hide, back
            expect(r.frameGen, 'the frame-generation row is missing from the details card');
            expect(r.mangohud, 'the performance-overlay row is missing from the details card');
            expect(r.hasSuggestion, 'the cover-override path is not on the card');
            expect(r.coverOrigin && r.coverOrigin[0] === r.coverOriginWant
                && r.coverOrigin[1].endsWith('Named_Boxarts/x.png'), `the cover's origin / file: ${JSON.stringify(r.coverOrigin)}`);
            await shot(win, '05-game-details');
            const r2 = await ev(win, `
                handleGameDetailsInput({ buttons: [{ pressed: false }], axes: [] });
                handleGameDetailsInput({ buttons: [{ pressed: false }, { pressed: true }], axes: [] });
                return { details: gamesDetails.isOpen(), panel: gamesPanel.isOpen(), launching: isLaunching };`);
            expect(!r2.details && r2.panel && !r2.launching, `after ○: ${JSON.stringify(r2)}`);
            await ev(win, `closeGamesPanel(${FAKE_PAD}); return 0;`);
            return r;
        },
    },
    {
        name: 'Game details of a Heroic game: the Proton row opens its switch list, ✕ steps a switch, ○ returns to the card',
        async run(win, expect) {
            const X = '[{ pressed: true }]';
            const UP = '[{ pressed: false }]';
            await ev(win, `gamesDetails.open({ key: 'heroic-game-abc', name: 'Heroic Game', kind: 'heroic',
                params: { appName: 'abc', runner: 'legendary' } }); return 0;`);
            await waitFor(win, `!!protonRow && !!protonRow.info`);
            const row = await ev(win, `
                const actions = gameDetailsActions();
                setGameDetailsFocus(actions.findIndex((a) => a.id === 'proton'));
                renderGameDetails();
                return { focus: gameDetailsFocus, label: actions[gameDetailsFocus] && actions[gameDetailsFocus].label };`);
            expect(row.focus >= 0, 'no Proton row on a Heroic game');
            expect(/Wayland/.test(row.label) && /FSR4/.test(row.label), `the row should list the active switches: ${row.label}`);
            const list = await ev(win, `
                handleGameDetailsInput({ buttons: ${UP}, axes: [] });
                handleGameDetailsInput({ buttons: ${X}, axes: [] });
                handleGameDetailsInput({ buttons: ${UP}, axes: [] });
                const rows = document.querySelectorAll('#gamesDetailsContent .settings-row').length;
                const text = document.getElementById('gamesDetailsContent').textContent;
                return { open: protonListOpen(), rows, runner: text.includes('GE-Proton10-34'), heroicNote: text.includes(tr('games.protonInHeroic', { value: tr('settings.valueOn') })),
                         zink: text.includes(tr('proton.sw.zink')) };`);
            expect(list.open && list.rows === 14 && list.zink, `the switch list (+ 2 value rows): ${JSON.stringify(list)}`);
            expect(list.runner && list.heroicNote, `runner / Heroic note missing: ${JSON.stringify(list)}`);
            await shot(win, '05b-game-details-proton');
            await ev(win, `
                protonRow.list.focus = protonListItems(protonRow.info).findIndex((it) => it.id === 'fsr4');
                handleGameDetailsInput({ buttons: ${X}, axes: [] });
                handleGameDetailsInput({ buttons: ${UP}, axes: [] });
                return 0;`);
            await waitFor(win, `protonRow.info.switches.find((sw) => sw.id === 'fsr4').mode === 'on'`);
            const set = await ev(win, `return __e2e.calls.filter((c) => c.name === 'setProtonGame').map((c) => c.args);`);
            expect(set.length === 1 && set[0][0] === 'heroic-game-abc' && set[0][1] === 'fsr4' && set[0][2] === 'on',
                `setProtonGame calls: ${JSON.stringify(set)}`);
            // a value row (indented under its switch): ✕ steps automatic → the first choice
            const valueRow = await ev(win, `
                protonRow.list.focus = protonListItems(protonRow.info).findIndex((it) => it.id === 'waylandMonitor');
                renderProtonList();
                const f = document.querySelector('#gamesDetailsContent .settings-item.focused');
                const indented = parseFloat(getComputedStyle(f.querySelector('.settings-row-label')).paddingLeft) > 0;
                handleGameDetailsInput({ buttons: ${X}, axes: [] });
                handleGameDetailsInput({ buttons: ${UP}, axes: [] });
                return { value: f.classList.contains('proton-value-row'), indented, auto: f.textContent.includes(tr('proton.valAuto.waylandMonitor')) };`);
            expect(valueRow.value && valueRow.indented && valueRow.auto, `the value row: ${JSON.stringify(valueRow)}`);
            await waitFor(win, `protonRow.info.values.find((v) => v.id === 'waylandMonitor').value === 'DP-3'`);
            const setValue = await ev(win, `return __e2e.calls.filter((c) => c.name === 'setProtonGameValue').map((c) => c.args);`);
            expect(setValue.length === 1 && setValue[0][1] === 'waylandMonitor' && setValue[0][2] === 'DP-3',
                `setProtonGameValue calls: ${JSON.stringify(setValue)}`);
            const shown = await ev(win, `return document.getElementById('gamesDetailsContent').textContent.includes('DP-3 — 2560×1080');`);
            expect(shown, 'the chosen monitor\'s label should show');
            const back = await ev(win, `
                handleGameDetailsInput({ buttons: [{ pressed: false }, { pressed: true }], axes: [] });
                handleGameDetailsInput({ buttons: ${UP}, axes: [] });
                return { list: protonListOpen(), details: gamesDetails.isOpen(),
                         card: !!document.querySelector('#gamesDetailsContent .game-details-actions') };`);
            expect(!back.list && back.details && back.card, `○ should return to the card: ${JSON.stringify(back)}`);
            await ev(win, `closeGameDetails(${FAKE_PAD}); return 0;`);
            return { row, list };
        },
    },
    {
        name: 'Game details: the env rows under an "Advanced" heading; only the rows scroll (the cover stays), the focused row in view, the first row scrolls back up',
        async run(win, expect) {
            const DOWN = '[{ pressed: false }]';
            await ev(win, `gamesDetails.open({ key: 'heroic-game-abc', name: 'Heroic Game', kind: 'heroic',
                params: { appName: 'abc', runner: 'legendary' } }); return 0;`);
            await waitFor(win, `!!protonRow && !!protonRow.info && !!mangohudRow && mangohudRow.mode !== null`);
            const layout = await ev(win, `
                const ids = gameDetailsActions().map((a) => a.id);
                const head = document.querySelector('#gamesDetailsContent .game-details-group');
                const next = head && head.nextElementSibling;
                return { ids, head: head && head.textContent, firstAdvanced: next && next.textContent };`);
            expect(layout.head === await ev(win, `return tr('games.detailsAdvanced');`), `the heading: ${JSON.stringify(layout)}`);
            expect(layout.ids.indexOf('hide') < layout.ids.indexOf('mangohud') && layout.ids.indexOf('proton') < layout.ids.indexOf('back'),
                `basics → advanced → back: ${layout.ids}`);
            // step to the last row with the d-pad (button 13 = down), one render per step
            const seen = await ev(win, `
                const box = $('gamesDetailsContent');
                box.style.maxHeight = '32.5rem'; // a short box at any window size (rem: 520 px at 1080p, the UI scales with it): the rows must scroll
                const rowsBox = box.querySelector('.game-details-actions');
                const cover = () => box.querySelector('.game-details-cover').getBoundingClientRect().top;
                const coverTop = cover();
                const out = [];
                const n = gameDetailsActions().length;
                for (let i = 0; i < n - 1; i++) {
                    const pad = { buttons: Array.from({ length: 17 }, (_, b) => ({ pressed: b === 13 })), axes: [0, 0, 0, 0] };
                    handleGameDetailsInput(pad);
                    handleGameDetailsInput({ buttons: Array.from({ length: 17 }, () => ({ pressed: false })), axes: [0, 0, 0, 0] });
                    const f = box.querySelector('.game-details-actions .settings-item.focused');
                    const r = f.getBoundingClientRect(), l = box.querySelector('.game-details-actions').getBoundingClientRect();
                    const b = box.getBoundingClientRect();
                    out.push({ focus: gameDetailsFocus, inView: r.top >= l.top - 1 && r.bottom <= l.bottom + 1 && l.bottom <= b.bottom + 1 });
                }
                const rows = box.querySelector('.game-details-actions');
                return { out, scrolled: rows.scrollTop, overflows: rows.scrollHeight > rows.clientHeight,
                         outer: box.scrollTop, coverMoved: Math.abs(cover() - coverTop) };`);
            expect(seen.out.length && seen.out[seen.out.length - 1].focus === layout.ids.length - 1, `reached the last row: ${JSON.stringify(seen.out)}`);
            expect(seen.overflows && seen.scrolled > 100 && seen.out.every((o) => o.inView), `every focused row in view: ${JSON.stringify(seen)}`);
            expect(seen.outer === 0 && seen.coverMoved < 1, `the cover + facts stay put: ${JSON.stringify(seen)}`);
            await shot(win, '05e-game-details-advanced');
            const top = await ev(win, `setGameDetailsFocus(0); renderGameDetails(); const t = document.querySelector('#gamesDetailsContent .game-details-actions').scrollTop;
                $('gamesDetailsContent').style.maxHeight = ''; return t;`);
            expect(top === 0, `the first row scrolls back to the top: ${top}`);
            await ev(win, `closeGameDetails(${FAKE_PAD}); return 0;`);
            return { layout, seen };
        },
    },
    {
        name: 'Game details of a Steam game: the launch-option row says the wrapper is missing, ✕ copies the line + shows it; the env rows show',
        async run(win, expect) {
            const X = '[{ pressed: true }]';
            const UP = '[{ pressed: false }]';
            await ev(win, `gamesDetails.open({ key: 'steam-game-1', name: 'Portal 2', kind: 'steam', params: { appid: '1' } }); return 0;`);
            await waitFor(win, `!!steamEnvRow && !!steamEnvRow.info && !!mangohudRow && mangohudRow.mode !== null`);
            const row = await ev(win, `
                const actions = gameDetailsActions();
                setGameDetailsFocus(actions.findIndex((a) => a.id === 'steam-env'));
                renderGameDetails();
                return { focus: gameDetailsFocus, label: actions[gameDetailsFocus] && actions[gameDetailsFocus].label,
                         ids: actions.map((a) => a.id), missing: tr('games.steamEnvMissing') };`);
            expect(row.focus >= 0 && row.label.includes(row.missing), `the Steam row: ${JSON.stringify(row)}`);
            expect(row.ids.includes('mangohud') && row.ids.includes('framegen'), `the env rows of a Steam game: ${row.ids}`);
            await shot(win, '05c-game-details-steam-env');
            await ev(win, `
                handleGameDetailsInput({ buttons: ${UP}, axes: [] });
                handleGameDetailsInput({ buttons: ${X}, axes: [] });
                handleGameDetailsInput({ buttons: ${UP}, axes: [] });
                return 0;`);
            await waitFor(win, `__e2e.calls.some((c) => c.name === 'copySteamLaunchOption')`);
            const copied = await ev(win, `return __e2e.calls.filter((c) => c.name === 'copySteamLaunchOption').map((c) => c.args[0]);`);
            expect(copied.length === 1 && copied[0] === 'steam-game-1', `copySteamLaunchOption calls: ${JSON.stringify(copied)}`);
            // the row says it is on the clipboard, a note under the actions shows the line + where it goes
            await waitFor(win, `!!document.querySelector('#gamesDetailsContent .steam-env-line')`);
            const after = await ev(win, `
                const a = gameDetailsActions().find((x) => x.id === 'steam-env');
                const line = document.querySelector('#gamesDetailsContent .steam-env-line');
                const box = line.getBoundingClientRect(), view = $('gamesDetailsContent').getBoundingClientRect();
                return { label: a && a.label, onClip: tr('games.steamEnvOnClipboard'), line: line.textContent,
                         inside: box.width > 0 && box.right <= view.right + 1 };`);
            expect(after.label.includes(after.onClip) && /steam-env\.sh %command%$/.test(after.line) && after.inside,
                `after ✕: ${JSON.stringify(after)}`);
            await shot(win, '05d-game-details-steam-env-copied');
            // the 8 s "paste it in Steam" toast must not reach the next scenarios
            await waitFor(win, `$('status').textContent === tr('toast.steamEnvCopied')`);
            await ev(win, `dismissStatus(tr('toast.steamEnvCopied')); return 0;`);
            await waitFor(win, `!_toastActive`, 20000);
            await ev(win, `closeGameDetails(${FAKE_PAD}); return 0;`);
            return { row };
        },
    },
    {
        name: 'Cover badges: Proton / overlay / duck in one row at the bottom right, small, the title makes room',
        async run(win, expect) {
            await waitFor(win, `mangohudBadgeData.games['pcsx2-game-SLUS-0'] === true && protonBadgeData.games.size === 1`);
            const pure = await ev(win, `return {
                heroic: gameCoverBadges('heroic-game-gog0'), steamDefault: (mangohudBadgeData.defaultOn = true, mangohudBadge('steam-game-1')),
                pcsx2Default: mangohudBadge('pcsx2-game-SLUS-5'), pcsx2Off: mangohudBadge('pcsx2-game-SLUS-1'),
                none: gameCoverBadges('pcsx2-game-SLUS-9'),
            };`);
            await ev(win, `mangohudBadgeData.defaultOn = false; return 0;`);
            expect(/proton-badge\.svg/.test(pure.heroic), `Heroic game: no Proton badge: ${pure.heroic}`);
            expect(pure.steamDefault === '' && /mangohud-badge/.test(pure.pcsx2Default) && pure.pcsx2Off === '',
                `the overlay default: only games that take it, an own "off" wins: ${JSON.stringify(pure)}`);
            const r = await ev(win, `
                setGamesPanelMemory(null); openGamesPanel('pcsx2');
                await new Promise((res) => setTimeout(res, 600));
                const row = document.querySelector('#gamesPanelContent .game-cell .cover-badges');
                const cell = row && row.closest('.game-cell');
                const c = cell && cell.getBoundingClientRect(), b = row && row.getBoundingClientRect();
                const imgs = row ? [...row.querySelectorAll('img')].map((i) => ({ cls: i.className, w: i.getBoundingClientRect().width })) : [];
                const title = cell && cell.querySelector('.game-cell-title');
                return { imgs, inside: !!b && b.right <= c.right && b.bottom <= c.bottom && b.width < c.width / 2,
                         pad: title ? parseFloat(getComputedStyle(title).paddingRight) : 0, rem: parseFloat(getComputedStyle(document.documentElement).fontSize) };`);
            await shot(win, '08e-cover-badges');
            await ev(win, `closeGamesPanel(${FAKE_PAD}); return 0;`);
            expect(r.imgs.length === 2 && /mh-badge|cover-badge/.test(r.imgs[0].cls) && /fg-duck/.test(r.imgs[1].cls),
                `PS2 game: overlay + duck, duck rightmost: ${JSON.stringify(r.imgs)}`);
            expect(r.imgs.every((i) => i.w > 10 && i.w < 60) && r.inside, `badge size / place: ${JSON.stringify(r)}`);
            expect(r.pad > 2.5 * r.rem, `the title leaves room for two badges: ${JSON.stringify(r)}`);
            return r;
        },
    },
    {
        name: 'Setup wizard: the button layout fits without scrolling, "Done" reports the missing one',
        async run(win, expect) {
            await ev(win, `openSetupWizard(true); return 0;`);
            await waitFor(win, `wizChoices.selftest.length > 0`);
            await ev(win, `setWizStep(WIZ_SEQ.indexOf('controls')); renderWizStep(); return 0;`);
            await sleep(300);
            const r1 = await ev(win, `
                const p = document.querySelector('#setupOverlay .settings-panel').getBoundingClientRect();
                const c = document.getElementById('setupContent');
                return { rows: document.querySelectorAll('#setupContent .controls-help-row').length,
                         bottom: p.bottom, right: p.right, overflow: c.scrollHeight > c.clientHeight + 1 };`);
            expect(r1.rows >= 16, `button-layout rows: ${r1.rows}`);
            // No focusable row on the step — whatever does not fit is unreachable with a controller.
            expect(!r1.overflow, 'the button layout would fit only with scrolling');
            expect(r1.bottom <= HEIGHT + 1 && r1.right <= WIDTH + 1, `the panel sticks out: ${JSON.stringify(r1)}`);
            await shot(win, '06-wizard-controls');
            await ev(win, `setWizStep(WIZ_SEQ.indexOf('done')); renderWizStep(); return 0;`);
            const r2 = await ev(win, `return { text: document.getElementById('setupContent').textContent };`);
            expect(r2.text.includes('kscreen-doctor'), 'the "Done" step does not report the missing command');
            await shot(win, '07-wizard-done');
            await ev(win, `closeSetupWizard(${FAKE_PAD}); return 0;`);
            return r1;
        },
    },
    {
        name: 'Setup wizard keyboard step: the focused layout is previewed, ✕ saves it and moves on; the next keyboard uses it',
        async run(win, expect) {
            await ev(win, `openSetupWizard(true); setWizStep(WIZ_SEQ.indexOf('keyboard')); setWizFocus(0); renderWizStep(); return 0;`);
            const preview = () => ev(win, `const p = document.querySelector('#setupContent .keyboard-preview');
                return p ? { stagger: !!p.querySelector('.keyboard-grid-stagger'),
                    row1: [...p.querySelectorAll('.keyboard-row')[1].querySelectorAll('.keyboard-key')].map((k) => k.textContent).join(''),
                    bottom: p.getBoundingClientRect().bottom, scroll: p.scrollWidth > p.clientWidth + 1 } : null;`);
            const r1 = await preview();
            expect(r1 && !r1.stagger && r1.row1 === 'abcdefghij', `abc preview: ${JSON.stringify(r1)}`);
            await ev(win, `setWizFocus(1); renderWizStep(); return 0;`);
            const r2 = await preview();
            expect(r2 && r2.stagger && r2.row1 === 'qwertyuiop', `qwerty preview: ${JSON.stringify(r2)}`);
            expect(r2.bottom <= HEIGHT + 1 && !r2.scroll, `the preview sticks out: ${JSON.stringify(r2)}`);
            await shot(win, '06a-wizard-keyboard');
            const r3 = await ev(win, `__e2e.calls.length = 0; wizRows()[1].onSelect();
                return { step: WIZ_SEQ[wizStep], layout: kbLayoutId,
                         call: (__e2e.calls.find((c) => c.name === 'setPref') || {}).args };`);
            expect(r3.step === 'launchers' && r3.layout === 'qwerty', `after ✕: ${JSON.stringify(r3)}`);
            expect(JSON.stringify(r3.call) === JSON.stringify(['keyboardLayout', 'qwerty']), `setPref: ${JSON.stringify(r3.call)}`);
            await ev(win, `closeSetupWizard(${FAKE_PAD}); openKeyboard({ title: 'x', initial: '', onConfirm() {}, onCancel() {} }); return 0;`);
            await waitFor(win, `keyboardPanel.isOpen()`);
            const r4 = await ev(win, `const g = document.getElementById('keyboardGrid');
                const row = (i) => g.querySelectorAll('.keyboard-row')[i];
                const x = (i) => row(i).querySelector('.keyboard-key').getBoundingClientRect().left;
                return { stagger: g.classList.contains('keyboard-grid-stagger'),
                         row2: [...row(2).querySelectorAll('.keyboard-key')].map((k) => k.textContent).join(''),
                         shift2: x(2) - x(1), shift3: x(3) - x(1), keyW: row(1).querySelector('.keyboard-key').getBoundingClientRect().width,
                         overflow: Math.max(...[...g.querySelectorAll('.keyboard-key')].map((k) => k.getBoundingClientRect().right))
                             - g.getBoundingClientRect().right };`);
            expect(r4.stagger && r4.row2 === 'asdfghjkl', `qwerty keyboard: ${JSON.stringify(r4)}`);
            // the A row starts half a key, the Z row one and a half keys further in (key width + gap = the step)
            expect(r4.shift2 > r4.keyW * 0.4 && r4.shift2 < r4.keyW * 0.7 && r4.shift3 > r4.keyW * 1.4 && r4.shift3 < r4.keyW * 1.8,
                `row indents: ${JSON.stringify(r4)}`);
            expect(r4.overflow <= 1, `a key sticks out of the grid: ${JSON.stringify(r4)}`);
            await shot(win, '06a-keyboard-qwerty');
            await ev(win, `closeKeyboard(${FAKE_PAD}); openSettings(); openSettingsView('keyboard-layout'); return 0;`);
            const r5 = await ev(win, `const p = document.querySelector('#settingsContent .keyboard-preview');
                return { rows: document.querySelectorAll('#settingsContent .settings-item').length, preview: !!p,
                         stagger: !!(p && p.querySelector('.keyboard-grid-stagger')),
                         bottom: p ? p.getBoundingClientRect().bottom : 0 };`);
            expect(r5.rows === 3 && r5.preview && r5.bottom <= HEIGHT + 1, `Settings → Keyboard layout: ${JSON.stringify(r5)}`);
            await shot(win, '06a-settings-keyboard-layout');
            await ev(win, `closeSettings(${FAKE_PAD}); setKeyboardLayout('abc'); return 0;`);
            return r4;
        },
    },
    {
        name: 'Setup wizard launchers: a not installed row offers both — installed at the end, or □ = the path of one already elsewhere',
        async run(win, expect) {
            await ev(win, `openSetupWizard(true); return 0;`);
            await waitFor(win, `wizChoices.catalog.length > 0`);
            await ev(win, `
                const i = wizChoices.catalog.findIndex((c) => c.id === 'cemu');
                wizChoices.catalog[i] = { ...wizChoices.catalog[i], installed: false, active: false };
                wizData.addLaunchers = [...wizData.addLaunchers.filter((x) => x !== 'cemu'), 'cemu'];
                setWizStep(WIZ_SEQ.indexOf('launchers')); setWizFocus(i); renderWizStep(); return 0;`);
            const r1 = await ev(win, `
                const f = document.querySelector('#setupContent .settings-item.focused');
                return { row: f ? f.textContent : '', hint: document.getElementById('setupPanelHint').textContent,
                         note: document.querySelector('#setupContent .changelog-para').textContent,
                         atEnd: tr('wizard.installAtEnd'), setPath: tr('wizard.hintSetPath'),
                         havePath: tr('wizard.altHavePath', { alt: btnGlyph('alt') }) };`);
            expect(r1.row.includes(r1.atEnd) && r1.row.includes(r1.havePath), `the focused row: ${JSON.stringify(r1)}`);
            expect(r1.hint.includes(r1.setPath), `the hint bar: ${r1.hint}`);
            expect(!/[{}]/.test(r1.note), `the step note's placeholder: ${r1.note}`);
            await shot(win, '06b-wizard-launcher-path');
            // "Done": the not installed one + the tip back to the path
            await ev(win, `setWizStep(WIZ_SEQ.indexOf('done')); renderWizStep(); return 0;`);
            const r2 = await ev(win, `return { text: document.getElementById('setupContent').textContent,
                tip: tr('wizard.checkHavePath', { back: btnGlyph('back'), alt: btnGlyph('alt') }) };`);
            expect(r2.text.includes(r2.tip), `the "Done" step's tip: ${r2.text}`);
            // □ on the row → the folder browser of the shared path flow, in the wizard's own panel
            await ev(win, `setWizStep(WIZ_SEQ.indexOf('launchers')); setWizFocus(wizChoices.catalog.findIndex((c) => c.id === 'cemu'));
                renderWizStep(); wizAlt(); return 0;`);
            await waitFor(win, `wizPathFlow && wizPathFlow.isOpen()`);
            await ev(win, `wizPathFlow.reset(); renderWizStep(); return 0;`);
            // saved → checked, and its NATIVE variant chosen (with the flatpak also there the default would ignore the path)
            await ev(win, `wizData.addLaunchers = wizData.addLaunchers.filter((x) => x !== 'cemu'); await wizReloadCatalog('cemu'); return 0;`);
            const r3 = await ev(win, `return { variant: wizData.launcherVariants.cemu, checked: wizData.addLaunchers.includes('cemu') };`);
            expect(r3.variant === 'native' && r3.checked, `after the path: ${JSON.stringify(r3)}`);
            await ev(win, `closeSetupWizard(${FAKE_PAD}); return 0;`);
            return r3;
        },
    },
    {
        name: 'Emulator setup: the actions, then one row per emulator with its checklist lines; the wizard\'s game folder step only with an emulator',
        async run(win, expect) {
            await ev(win, `openSettings(); openSettingsView('emu-setup'); return 0;`);
            await waitFor(win, `settingsView === 'emu-setup' && emuSetupData && emuSetupData.ok`);
            await sleep(200);
            const r1 = await ev(win, `
                const c = document.getElementById('settingsContent');
                return { rows: c.querySelectorAll('.settings-item').length, emus: c.querySelectorAll('.emu-row').length,
                         checks: c.querySelectorAll('.emu-check').length, todo: c.querySelectorAll('.emu-check-todo').length,
                         text: c.textContent };`);
            // fixtures.js getEmuSetup: game folder set → folder, BIOS folder, copy BIOS, RetroArch scan + 3 emulators with 3 + 3 + 1 lines
            expect(r1.emus === 3 && r1.rows === 7, `rows: ${JSON.stringify(r1)}`);
            expect(r1.checks === 7 && r1.todo === 2, `checklist lines: ${JSON.stringify(r1)}`);
            expect(!/\b(emu|sv|toast)\.[a-zA-Z]+/.test(r1.text), `an untranslated key: ${r1.text}`);
            await shot(win, '07c-emu-setup');
            await ev(win, `closeSettings(${FAKE_PAD}); return 0;`);
            await ev(win, `openSetupWizard(true); return 0;`);
            await waitFor(win, `wizChoices.emuSetup !== null`);
            await ev(win, `wizData.addLaunchers = ['steam']; setWizStep(WIZ_SEQ.indexOf('launchers')); wizNext(); return 0;`);
            const skipped = await ev(win, `return WIZ_SEQ[wizStep];`);
            expect(skipped === 'monitor', `no emulator chosen → the game folder step is skipped, got: ${skipped}`);
            await ev(win, `wizData.addLaunchers = ['steam', 'pcsx2']; setWizStep(WIZ_SEQ.indexOf('launchers')); wizNext(); return 0;`);
            const r2 = await ev(win, `return { step: WIZ_SEQ[wizStep], title: document.getElementById('setupPanelTitle').textContent,
                rows: [...document.querySelectorAll('#setupContent .settings-item')].map((e) => e.textContent) };`);
            expect(r2.step === 'games' && r2.rows.length === 3, `game folder step: ${JSON.stringify(r2)}`);
            expect(r2.title.includes('4 / 7'), `counter: ${r2.title}`);
            await shot(win, '07d-wizard-games');
            await ev(win, `closeSetupWizard(${FAKE_PAD}); return 0;`);
            return { settings: r1.rows, wizard: r2.rows.length };
        },
    },
    {
        name: 'Screen reader: the label of the focused tile / list item goes into the live region',
        async run(win, expect) {
            await ev(win, `setFeedbackState({ ...feedbackState, screenReader: true }); applyScreenReaderPref();
                sbState.section = 'launchers'; sbState.menuOpen = false; renderSidebar(); sidebarViewFor('launchers').move(1, 0); renderSidebarView(); return 0;`);
            await sleep(400);
            const r1 = await ev(win, `
                const card = document.querySelector('#sbView .focused');
                return { said: document.getElementById('srAnnounce').textContent, label: card && card.getAttribute('aria-label'),
                         lang: document.documentElement.lang };`);
            expect(r1.label && r1.said === r1.label, `tile: ${JSON.stringify(r1)}`);
            expect(r1.lang === 'hu', `<html lang>: ${r1.lang}`);
            await ev(win, `openSettingsView('accessibility'); return 0;`);
            await sleep(300);
            await ev(win, `handleSettingsInput({ buttons: [], axes: [] }); handleSettingsInput({ buttons: Object.assign([], { 13: { pressed: true } }), axes: [] }); return 0;`);
            await sleep(400);
            const r2 = await ev(win, `
                const f = document.querySelector('#settingsContent .settings-item.focused');
                return { said: document.getElementById('srAnnounce').textContent, text: f && f.textContent.replace(/\\s+/g, ' ').trim() };`);
            expect(r2.text && r2.said === r2.text, `list item: ${JSON.stringify(r2)}`);
            await ev(win, `closeSettings({ buttons: [], axes: [] }); setFeedbackState({ ...feedbackState, screenReader: false }); applyScreenReaderPref();
                delete sbGridFocus.launchers; sbState.section = 'games'; renderSidebar(); return 0;`);
            return { card: r1.said, item: r2.said };
        },
    },
    {
        // The emulator sections are built from the registry (melonDS is `background`
        // → the panel opens without it, its rows pop in later), the launch goes over the one `launch-game` IPC.
        name: 'Games panel: registry-driven emulator sections + the launch-game IPC with the emulator kind',
        async run(win, expect) {
            await ev(win, `setGamesPanelMemory(null); openGamesPanel(); return 0;`);
            await waitFor(win, `gamesPanelRows.some((r) => r.type === 'melonds-game')`);
            const r = await ev(win, `
                const count = (src) => { setGamesPanelSource(src); setGamesPanelFocusIndex(0); renderGamesPanel();
                    return { rows: gamesPanelVisibleRows.length, types: [...new Set(gamesPanelVisibleRows.map((x) => x.type))] }; };
                const pcsx2 = count('pcsx2');
                const melonds = count('melonds');
                const sources = availableSources();
                __e2e.calls.length = 0;
                startGameLaunch({ ...EMULATOR_SOURCE_BY_TYPE['melonds-game'].launch(gamesPanelVisibleRows[0]), name: 'x', fromPanel: true });
                const call = __e2e.calls.find((c) => c.name === 'launchGame');
                const launched = isLaunching;
                endLaunching(); hideLoading();
                return { pcsx2, melonds, sources, payload: call && call.args[0], launched };`);
            expect(r.pcsx2.rows === 30 && r.pcsx2.types.join() === 'pcsx2-game', `PCSX2: ${JSON.stringify(r.pcsx2)}`);
            expect(r.melonds.rows === 10 && r.melonds.types.join() === 'melonds-game', `melonDS: ${JSON.stringify(r.melonds)}`);
            expect(r.sources.includes('pcsx2') && r.sources.includes('melonds'), `chips: ${r.sources}`);
            expect(r.payload && r.payload.kind === 'melonds' && r.payload.path === '/nds/0.nds', `payload: ${JSON.stringify(r.payload)}`);
            expect(r.launched, 'startGameLaunch did not start');
            return { pcsx2: r.pcsx2.rows, melonds: r.melonds.rows };
        },
    },
    {
        // A launch held because Heroic already runs (MangoHud / frame generation): the panel closed for the launch reopens on the held
        // game, so the confirming ✕ sends the SAME game with `closeRunning` — not the home screen's focused one (2026-12-08, user test).
        name: 'Games panel: a held launch (launcher restart) reopens the panel on the held game, ✕ there confirms it',
        async run(win, expect) {
            await ev(win, `setGamesPanelMemory(null); openGamesPanel(); return 0;`);
            await waitFor(win, `gamesPanelRows.some((r) => r.source === 'gog')`);
            const tap = `const pad = (b) => ({ buttons: Object.assign([], b), axes: [] });
                __e2e.calls.length = 0;
                handleGamesPanelInput(pad({})); handleGamesPanelInput(pad({ [BTN.cross]: { pressed: true } })); handleGamesPanelInput(pad({}));
                const call = __e2e.calls.find((c) => c.name === 'launchGame');`;
            const first = await ev(win, `
                setGamesPanelSource('gog'); setGamesPanelFocusIndex(3); renderGamesPanel();
                const key = gamesRowKey(gamesPanelVisibleRows[3]);
                ${tap}
                return { key, closed: !gamesPanel.isOpen(), payload: call && call.args[0] };`);
            const held = { appId: first.key, launcherId: 'heroic', name: 'Heroic', appName: first.payload && first.payload.appName };
            await ev(win, `__e2e.emit('onLauncherRestartNeeded', ${JSON.stringify(held)}); return 0;`);
            await waitFor(win, `gamesPanel.isOpen() && gamesRowKey(gamesPanelVisibleRows[gamesPanelFocusIndex]) === ${JSON.stringify(first.key)}`);
            const second = await ev(win, `
                const toast = document.getElementById('status').textContent;
                ${tap}
                endLaunching(); hideLoading(); setGamesPanelMemory(null);
                const queued = _toastQueue.map((t) => t.msg);
                setToastQueue([]); dismissStatus(document.getElementById('status').textContent);
                return { toast, queued, closed: !gamesPanel.isOpen(), payload: call && call.args[0] };`);
            await waitFor(win, `!_toastActive`, 5000);
            expect(first.closed && first.payload && first.payload.kind === 'heroic' && first.payload.closeRunning === false,
                `first launch: ${JSON.stringify(first)}`);
            expect(/HEROIC/.test(second.toast), `the restart toast: ${second.toast}`);
            expect(second.closed && second.payload && second.payload.appName === first.payload.appName && second.payload.closeRunning === true,
                `the confirming launch: ${JSON.stringify(second.payload)}`);
            return { key: first.key, queued: second.queued };
        },
    },
    {
        // The card menu's "Remove" first arms, only the 2nd ✕ deletes; afterwards △
        // undoes it instead of opening the Games panel (undo-remove-launcher).
        name: 'card menu: removal with confirmation + △ undo',
        async run(win, expect) {
            const cross = `{ buttons: Object.assign([], { 0: { pressed: true } }), axes: [] }`;
            const r = await ev(win, `
                __e2e.calls.length = 0;
                openCardMenu('heroic');
                setCardMenuFocus(cardMenuRootRows().findIndex((row) => row.id === 'remove'));
                handleCardMenuInput(${FAKE_PAD});
                handleCardMenuInput(${cross});
                const armedLabel = document.querySelector('#cardMenuContent .armed') ? 'armed' : 'none';
                const removedAfterFirst = __e2e.calls.some((c) => c.name === 'removeLauncher');
                handleCardMenuInput(${FAKE_PAD});
                handleCardMenuInput(${cross});
                const removed = __e2e.calls.find((c) => c.name === 'removeLauncher');
                const pending = launcherUndoPending();
                const toast = document.getElementById('status').textContent;
                undoLauncherRemoval();
                const undo = __e2e.calls.find((c) => c.name === 'undoRemoveLauncher');
                return { armedLabel, removedAfterFirst, removed: removed && removed.args[0], pending, toast,
                         undo: undo && undo.args[0], open: cardMenu.isOpen(), after: launcherUndoPending() };`);
            expect(r.armedLabel === 'armed' && !r.removedAfterFirst, `the first ✕ did not only arm: ${JSON.stringify(r)}`);
            expect(r.removed === 'heroic' && !r.open, `the second ✕ did not delete: ${JSON.stringify(r)}`);
            expect(r.pending && /VISSZAVONÁS|UNDO/.test(r.toast), `no undo toast: ${r.toast}`);
            expect(r.undo === 'heroic' && !r.after, `the undo did not go out: ${JSON.stringify(r)}`);
            // Let the "RESTORED" toast finish — the next scenario reads its own toast.
            await waitFor(win, `!_toastActive`);
            return { toast: r.toast };
        },
    },
    {
        // A single stray ✕ on an active row once removed launchers instantly (2026-12-02: Steam/Heroic/RetroArch gone).
        name: 'Settings → Launchers: removal needs an armed ✕, moving disarms, △ undoes',
        async run(win, expect) {
            await ev(win, `openSettings(); openSettingsView('launchers'); return 0;`);
            await waitFor(win, `settingsView === 'launchers' && launchersViewRows.some((r) => r.id === 'steam' && r.type === 'active')`);
            const r = await ev(win, `
                const pad = (b) => ({ buttons: Object.assign([], b), axes: [] });
                const step = (b) => { handleSettingsInput(pad(b)); handleSettingsInput(pad({})); };
                const removes = () => __e2e.calls.filter((c) => c.name === 'removeLauncher').map((c) => c.args[0]);
                __e2e.calls.length = 0;
                handleSettingsInput(pad({}));   // releasing the entering ✕
                const at = (id) => launchersViewRows.findIndex((row) => row.id === id);
                setLaunchersViewFocusIndex(at('steam')); renderLaunchersList();
                step({ 0: { pressed: true } });                 // 1st ✕ → armed only
                const armed = !!document.querySelector('#settingsContent .settings-item.focused.armed');
                const afterFirst = removes();
                step({ 13: { pressed: true } });                // ▼ → disarms
                step({ 12: { pressed: true } });                // ▲ back onto Steam
                step({ 0: { pressed: true } });                 // ✕ arms again (not a removal)
                const afterMove = removes();
                step({ 0: { pressed: true } });                 // 2nd ✕ → removes
                const afterSecond = removes();
                const pending = launcherUndoPending();
                const toast = document.getElementById('status').textContent;
                step({ 3: { pressed: true } });                 // △ → undo
                const undo = __e2e.calls.find((c) => c.name === 'undoRemoveLauncher');
                return { armed, afterFirst, afterMove, afterSecond, pending, toast, undo: undo && undo.args[0],
                         after: launcherUndoPending() };`);
            await ev(win, `closeSettings(${FAKE_PAD}); return 0;`);
            expect(r.armed && r.afterFirst.length === 0, `the first ✕ did not only arm: ${JSON.stringify(r)}`);
            expect(r.afterMove.length === 0, `moving did not disarm: ${JSON.stringify(r)}`);
            expect(r.afterSecond.join() === 'steam', `the second ✕ did not remove: ${JSON.stringify(r)}`);
            expect(r.pending && /VISSZAVONÁS|UNDO/.test(r.toast), `no undo toast: ${r.toast}`);
            expect(r.undo === 'steam' && !r.after, `△ did not undo: ${JSON.stringify(r)}`);
            await waitFor(win, `!_toastActive`);
            return { toast: r.toast };
        },
    },
    {
        // After closing (○ or launch) the panel reopens at the same place — source +
        // focused item by KEY; opening the card menu for a specific source starts from the top.
        name: 'Games panel: place memory (source + focus) after closing',
        async run(win, expect) {
            await ev(win, `setGamesPanelMemory(null); openGamesPanel(); return 0;`);
            await waitFor(win, `gamesPanelRows.some((r) => r.type === 'pcsx2-game')`);
            const before = await ev(win, `
                setGamesPanelSource('pcsx2'); setGamesPanelFocusIndex(7); renderGamesPanel();
                const key = gamesRowKey(gamesPanelVisibleRows[7]);
                closeGamesPanel(${FAKE_PAD});
                return key;`);
            await ev(win, `openGamesPanel(); return 0;`);
            await waitFor(win, `gamesPanelRows.some((r) => r.type === 'pcsx2-game')`);
            const r = await ev(win, `
                const out = { source: gamesPanelSource, key: gamesRowKey(gamesPanelVisibleRows[gamesPanelFocusIndex]),
                              focusedEl: !!document.querySelector('#gamesPanelContent .focused') };
                closeGamesPanel(${FAKE_PAD});
                return out;`);
            expect(before && r.source === 'pcsx2' && r.key === before, `back: ${JSON.stringify(r)} (expected: ${before})`);
            expect(r.focusedEl, 'no focused element on the restored panel');
            await ev(win, `openGamesPanel('pcsx2'); return 0;`);
            await waitFor(win, `gamesPanelRows.some((r) => r.type === 'pcsx2-game')`);
            const fresh = await ev(win, `const i = gamesPanelFocusIndex; closeGamesPanel(${FAKE_PAD}); setGamesPanelMemory(null); return i;`);
            expect(fresh === 0, `opening with a specific source did not start from the beginning: ${fresh}`);
            return { key: before };
        },
    },
    {
        name: 'failed launch: the specific reason in the toast + Select → Log',
        async run(win, expect) {
            const r = await ev(win, `
                __e2e.emit('onAppError', { appId: 'pcsx2-game-x', error: 'x', errorKey: 'err.flatpakNotInstalled', params: { app: 'net.pcsx2.PCSX2' } });
                await new Promise((res) => setTimeout(res, 50));
                const toast = document.getElementById('status').textContent;
                const jumpArmed = performance.now() - launchErrorAt < LOG_JUMP_MS;
                openSettingsView('log');
                await new Promise((res) => setTimeout(res, 150));
                const out = { toast, jumpArmed, view: settingsView, zone: settingsZone,
                              title: document.getElementById('settingsPanelTitle').textContent };
                closeSettings(${FAKE_PAD});
                return out;`);
            expect(/net\.pcsx2\.PCSX2/.test(r.toast) && /NAPLÓ/.test(r.toast), `toast: ${r.toast}`);
            expect(r.jumpArmed, 'the jump to the Log did not arm');
            expect(r.view === 'log' && r.zone === 'content', `view: ${r.view}/${r.zone}`);
            return r;
        },
    },
    {
        // Diagnostics: the bug-report row is first and focused; ✕ saves the package with the device lists the view shows (Ú18).
        name: 'Diagnostics: the first row saves the bug-report package with the shown device lists, the toast names the file',
        async run(win, expect) {
            await ev(win, `__e2e.calls.length = 0; openSettings(); openSettingsView('diagnostics'); return 0;`);
            await waitFor(win, `settingsView === 'diagnostics' && !!diagDevices`);
            await shot(win, '07b-diagnostics');
            const r = await ev(win, `
                const first = document.querySelector('#settingsContent .settings-item.focused');
                const rowTexts = [...document.querySelectorAll('#settingsContent .settings-item')].map((el) => el.textContent.trim());
                const execRow = rowTexts.find((t) => t.startsWith(tr('sv.diagExecRate')));
                const copiesRow = [...document.querySelectorAll('#settingsContent .settings-item')]
                    .find((el) => el.textContent.trim().startsWith(tr('sv.diagInstalledCopies')));
                const copies = copiesRow && { text: copiesRow.textContent.trim(), warn: !!copiesRow.querySelector('.tag-warn'),
                    fix: rowTexts.find((t) => t.startsWith(tr('sv.copyWatcherScript')) && t.includes('sudo cp')) };
                const pad = (b) => ({ buttons: Object.assign([], b), axes: [] });
                handleSettingsInput(pad({}));                      // releasing the entering ✕
                handleSettingsInput(pad({ 0: { pressed: true } })); // ✕ on the first row
                await new Promise((res) => setTimeout(res, 150));
                const call = __e2e.calls.find((c) => c.name === 'exportBugReport');
                return { first: first && first.textContent.trim(), label: tr('sv.diagBugReport'), execRow, copies, devices: call && Object.keys(call.args[0].devices),
                         monitors: call && call.args[0].devices.monitors.items.length };`);
            // the toast queue (a previous scenario's error toast may still be up) runs with the offscreen frames
            await waitFor(win, `document.getElementById('status').textContent.includes('bug-report-')`, 20000);
            r.toast = await ev(win, `const t = document.getElementById('status').textContent; closeSettings(${FAKE_PAD}); return t;`);
            expect(r.first === r.label, `the focused first row: ${r.first}`);
            expect(r.devices && ['monitors', 'sinks', 'headsets', 'controllers', 'catalog', 'romAccess'].every((k) => r.devices.includes(k)),
                `exportBugReport devices: ${JSON.stringify(r.devices)}`);
            expect(r.monitors > 0, 'the device lists went without their items');
            // the spawn counts of `get-app-info` (fixture: 240 in 20 min) as one Version row
            expect(/12/.test(r.execRow || '') && /ps, flatpak ps, pactl list/.test(r.execRow || ''), `the external-commands row: ${r.execRow}`);
            // the installed copies (fixture: the /usr/local/bin watcher differs) — a warning badge + the row with its copy command
            expect(r.copies && r.copies.warn && r.copies.fix && /\/usr\/local\/bin\/$/.test(r.copies.fix),
                `the installed-copies rows: ${JSON.stringify(r.copies)}`);
            expect(/bug-report-2026-12-04_120000\.zip/.test(r.toast), `toast: ${r.toast}`);
            return r;
        },
    },
    {
        // The "＋ Add another program…" wizard with real button presses —
        // source → installed app → preview → add; the payload carries the selected flatpak.
        name: '"＋ Add launcher" wizard: installed app → preview → add-launcher',
        async run(win, expect) {
            await ev(win, `openSettingsView('launchers'); return 0;`);
            await waitFor(win, `launchersViewRows.some((r) => r.type === 'add-wizard')`);
            const press = (btn) => `
                handleLaunchersInput({ buttons: [], axes: [] });
                handleLaunchersInput({ buttons: Object.assign([], { ${btn}: { pressed: true } }), axes: [] });`;
            await ev(win, `
                setLaunchersViewFocusIndex(launchersViewRows.findIndex((r) => r.type === 'add-wizard'));
                handleLaunchersInput({ buttons: [], axes: [] });
                ${press(0)}
                return 0;`);
            const r1 = await ev(win, `return { open: launcherAddFlow.isOpen(), title: document.getElementById('settingsPanelTitle').textContent };`);
            expect(r1.open, 'the wizard did not open');
            await ev(win, `${press(0)} return 0;`); // "Installed application"
            await waitFor(win, `document.querySelectorAll('#settingsContent .launcher-icon-thumb').length === 2`);
            const r2 = await ev(win, `return { rows: document.querySelectorAll('#settingsContent .settings-item').length };`);
            await ev(win, `${press(0)} return 0;`); // the first app (by name: Bar Game)
            await waitFor(win, `!!document.querySelector('#settingsContent .launcher-add-preview')`);
            await shot(win, '07-launcher-add-preview');
            const r3 = await ev(win, `
                __e2e.calls.length = 0;
                ${press(0)}
                const call = __e2e.calls.find((c) => c.name === 'addLauncher');
                const out = { payload: call && call.args[0], open: launcherAddFlow.isOpen(), view: settingsView };
                closeSettings(${FAKE_PAD});
                return out;`);
            expect(r2.rows === 2, `app rows: ${r2.rows}`);
            expect(r3.payload && r3.payload.id === 'flatpak-org-foo-bar' && r3.payload.cmd === 'flatpak'
                && r3.payload.args.join(' ') === 'run org.foo.Bar', `payload: ${JSON.stringify(r3.payload)}`);
            expect(!r3.open && r3.view === 'launchers', `after adding: ${JSON.stringify(r3)}`);
            return { title: r1.title, payload: r3.payload.id };
        },
    },
    {
        name: 'Performance overlay (MangoHud): rows + preview; ◀▶ steps the layout, the custom element list; the docked summary',
        async run(win, expect) {
            await ev(win, `openSettings(); openSettingsView('mangohud'); return 0;`);
            await waitFor(win, `!!mangohudData && document.querySelectorAll('#settingsContent .mh-rows .settings-item').length > 0`);
            await sleep(300);
            const rowsOf = `[...document.querySelectorAll('#settingsContent .mh-rows .settings-item')].map((e) => e.textContent.trim())`;
            const r1 = await ev(win, `
                const scr = document.querySelector('#settingsContent .mh-screen').getBoundingClientRect();
                const hud = document.querySelector('#settingsContent .mh-hud').getBoundingClientRect();
                const rows = document.querySelector('#settingsContent .mh-rows').getBoundingClientRect();
                return { rows: ${rowsOf}, hudInside: hud.left >= scr.left && hud.right <= scr.right + 1 && hud.top >= scr.top && hud.bottom <= scr.bottom + 1,
                    beside: rows.right <= scr.left + 1, hudRows: document.querySelectorAll('#settingsContent .mh-hud .mh-row').length,
                    horizontal: !!document.querySelector('#settingsContent .mh-hud.mh-horizontal') };`);
            await shot(win, '08f-mangohud-settings');
            const r2 = await ev(win, `
                const pad = (b) => ({ buttons: Object.assign([], b), axes: [] });
                handleSettingsInput(pad({}));                         // releasing the entering ✕
                handleSettingsInput(pad({ 13: { pressed: true } }));   // ▼ to "Layout"
                handleSettingsInput(pad({}));
                for (let i = 0; i < 3; i++) { handleSettingsInput(pad({ 15: { pressed: true } })); handleSettingsInput(pad({})); } // ▶▶▶ → Custom
                await new Promise((res) => setTimeout(res, 100));
                return { preset: mangohudData.settings.preset, ids: mangohudViewRows(mangohudData, 'main').map((r) => r.id), rows: ${rowsOf} };`);
            const r3 = await ev(win, `
                const pad = (b) => ({ buttons: Object.assign([], b), axes: [] });
                setMangohudFocus(mangohudViewRows(mangohudData, 'main').findIndex((r) => r.id === 'elements'));
                handleSettingsInput(pad({ 0: { pressed: true } })); handleSettingsInput(pad({})); // ✕ → the element list
                const mode = mangohudMode;
                setMangohudFocus(mangohudViewRows(mangohudData, 'elements').findIndex((r) => r.element === 'ram'));
                handleSettingsInput(pad({ 0: { pressed: true } })); handleSettingsInput(pad({})); // RAM on
                await new Promise((res) => setTimeout(res, 100));
                return { mode, elements: mangohudData.settings.elements, ram: !!document.querySelector('#settingsContent .mh-hud .mh-ram') };`);
            await shot(win, '08g-mangohud-elements');
            const r4 = await ev(win, `
                const pad = (b) => ({ buttons: Object.assign([], b), axes: [] });
                handleSettingsInput(pad({ 1: { pressed: true } })); handleSettingsInput(pad({})); // ○ → back to the main list
                return { mode: mangohudMode, focused: (mangohudViewRows(mangohudData, 'main')[mangohudFocus] || {}).id };`);
            await ev(win, `closeSettings(${FAKE_PAD}); return 0;`);
            expect(r1.rows.some((t) => /PCSX2/.test(t) && /25\.08/.test(t)) && r1.rows.some((t) => /RetroArch .*OpenGL → Vulkan/.test(t)), `rows: ${JSON.stringify(r1.rows)}`);
            expect(r1.hudInside && r1.beside && r1.hudRows > 0 && r1.horizontal, `preview: ${JSON.stringify(r1)}`);
            expect(r2.preset === 'custom' && r2.ids.includes('elements') && r2.rows.length === r2.ids.length, `layout step: ${JSON.stringify(r2)}`);
            expect(r3.mode === 'elements' && r3.elements.includes('ram') && r3.ram, `elements: ${JSON.stringify(r3)}`);
            expect(r4.mode === 'main' && r4.focused === 'elements', `back: ${JSON.stringify(r4)}`);
            return { preset: r2.preset, elements: r3.elements.length };
        },
    },
    {
        name: 'Frame generation: the setup wizard opens on the first open step, ◀▶ moves; the duck badge on the covers',
        async run(win, expect) {
            await ev(win, `openSettings(); openSettingsView('frame-gen'); return 0;`);
            await waitFor(win, `!!frameGenData && document.querySelectorAll('#settingsContent .settings-item').length > 0`);
            await sleep(300);
            const r1 = await ev(win, `return { step: frameGenStep,
                heads: [...document.querySelectorAll('#settingsContent .settings-subhead')].map((e) => e.textContent),
                rows: [...document.querySelectorAll('#settingsContent .settings-item')].map((e) => e.textContent.trim()) };`);
            await shot(win, '08b-frame-gen-wizard');
            const r2 = await ev(win, `
                const pad = (b) => ({ buttons: Object.assign([], b), axes: [] });
                handleSettingsInput(pad({}));                       // releasing the entering ✕
                handleSettingsInput(pad({ 14: { pressed: true } })); // ◀ to step 2
                handleSettingsInput(pad({}));
                return { step: frameGenStep, rows: [...document.querySelectorAll('#settingsContent .settings-item')].map((e) => e.textContent.trim()) };`);
            await ev(win, `closeSettings(${FAKE_PAD}); return 0;`);
            await waitFor(win, `document.querySelectorAll('.sb-tile .fg-duck').length > 0`);
            await shot(win, '08c-frame-gen-duck-strip');
            const r3 = await ev(win, `
                setGamesPanelMemory(null); openGamesPanel('pcsx2');
                await new Promise((res) => setTimeout(res, 600));
                const duckEls = document.querySelectorAll('#gamesPanelContent .game-cell .fg-duck');
                // a badge, not a cover: the cover rule \`.game-cell img\` once stretched it over the whole cell
                const d = duckEls[0] && duckEls[0].getBoundingClientRect(), c = duckEls[0] && duckEls[0].closest('.game-cell').getBoundingClientRect();
                const small = !!d && d.width < c.width / 3 && Math.abs(d.right - c.right) < 20 && Math.abs(d.bottom - c.bottom) < 20;
                return { ducks: duckEls.length, small, strip: document.querySelectorAll('.sb-tile .fg-duck').length };`);
            await shot(win, '08d-frame-gen-duck-grid');
            await ev(win, `closeGamesPanel(${FAKE_PAD}); return 0;`);
            // fixture: lsfg-vk 2.x + the beta DLL are there, RetroArch/PCSX2 are not on Vulkan yet → step 3
            expect(r1.step === 2, `opening step: ${r1.step}`);
            expect(/1\. lsfg-vk ✓/.test(r1.heads[0]) && /3\/3/.test(r1.heads[1]), `heads: ${JSON.stringify(r1.heads)}`);
            expect(r1.rows.some((t) => /RetroArch .*OpenGL → Vulkan/.test(t)), `rows: ${JSON.stringify(r1.rows)}`);
            expect(r2.step === 1 && r2.rows.some((t) => /lsfg-vk/.test(t)), `after ◀: ${JSON.stringify(r2)}`);
            expect(r3.ducks === 1 && r3.small && r3.strip === 1, `ducks: ${JSON.stringify(r3)}`);
            // the launcher menu's "Frame generation" row → the wizard of THAT emulator (step 3: only PCSX2)
            await ev(win, `openCardMenu('pcsx2'); return 0;`);
            await waitFor(win, `cardMenuRootRows().some((r) => r.id === 'frameGen')`);
            const r4 = await ev(win, `
                const rows = cardMenuRootRows();
                setCardMenuFocus(rows.findIndex((r) => r.id === 'frameGen'));
                const label = rows[cardMenuFocus].label;
                handleCardMenuInput(${padFrame()}); handleCardMenuInput(${padFrame(0)});
                return { label, open: cardMenu.isOpen(), view: settingsView, scope: frameGenScope };`);
            await waitFor(win, `document.querySelectorAll('#settingsContent .settings-item').length > 0`);
            const r5 = await ev(win, `return { heads: [...document.querySelectorAll('#settingsContent .settings-subhead')].map((e) => e.textContent),
                rows: [...document.querySelectorAll('#settingsContent .settings-item')].map((e) => e.textContent.trim()) };`);
            await shot(win, '08e-frame-gen-wizard-scoped');
            await ev(win, `closeSettings(${FAKE_PAD}); return 0;`);
            expect(/PCSX2|Lossless/.test(r4.label) && !r4.open && r4.view === 'frame-gen' && r4.scope === 'pcsx2', `card menu → wizard: ${JSON.stringify(r4)}`);
            expect(/3\/3 · PCSX2/.test(r5.heads[1] || '') && !r5.rows.some((t) => /RetroArch/.test(t)) && r5.rows.some((t) => /PCSX2/.test(t)),
                `scoped wizard: ${JSON.stringify(r5)}`);
            return { step: r1.step, ducks: r3.ducks };
        },
    },
    {
        name: 'Wi-Fi: list + ✕ on an unsaved password-protected network → masked keyboard (deferred 1.1)',
        async run(win, expect) {
            await ev(win, `wifiState.loaded = false; openSettings(); openSettingsView('wifi'); return 0;`);
            await waitFor(win, `wifiState.loaded`);
            await sleep(400);
            await shot(win, '08-wifi');
            const r = await ev(win, `
                const items = [...document.querySelectorAll('#settingsContent .settings-item')].map((e) => e.textContent.replace(/\\s+/g, ' ').trim());
                const pad = (b) => ({ buttons: Object.assign([], b), axes: [] });
                handleSettingsInput(pad({}));                       // releasing the entering ✕
                handleSettingsInput(pad({ 13: { pressed: true } })); // ▼ to the 2nd network
                handleSettingsInput(pad({}));
                handleSettingsInput(pad({ 0: { pressed: true } }));  // ✕
                await new Promise((res) => setTimeout(res, 200));
                return { items, kb: keyboardPanel.isOpen(), masked: !!(kbConfig && kbConfig.masked),
                         title: document.getElementById('keyboardOverlay').textContent.includes('Neighbor 5G') };`);
            await sleep(300); // the keyboard overlay's transition
            await shot(win, '09-wifi-password');
            await ev(win, `closeKeyboard(${FAKE_PAD}); closeSettings(${FAKE_PAD}); return 0;`);
            expect(r.items.length === 4, `rows: ${JSON.stringify(r.items)}`);
            expect(/Home/.test(r.items[0]) && /AKTÍV/.test(r.items[0]), `active row: ${r.items[0]}`);
            expect(r.kb && r.masked && r.title, `keyboard: ${JSON.stringify(r)}`);
            return { rows: r.items.length, kb: r.kb };
        },
    },
    {
        name: 'TV mode close list: flatpak / native / command groups, ＋ Add program → keyboard, △ twice removes, a refused name toasts',
        async run(win, expect) {
            // An earlier scenario's toast must not sit in front of this one's (the toasts queue).
            await waitFor(win, `!_toastActive`, 20000);
            await ev(win, `openSettings(); openSettingsView('tv-mode'); return 0;`);
            await waitFor(win, `settingsView === 'tv-mode' && tvModeState.loaded`);
            await sleep(300);
            await shot(win, '09b-tv-mode-close');
            const r = await ev(win, `
                const pad = (b) => ({ buttons: Object.assign([], b), axes: [] });
                const step = async (b) => { handleSettingsInput(pad(b)); handleSettingsInput(pad({})); await new Promise((res) => setTimeout(res, 60)); };
                const items = () => [...document.querySelectorAll('#settingsContent .settings-item')].map((e) => e.textContent.replace(/\\s+/g, ' ').trim());
                const heads = [...document.querySelectorAll('#settingsContent .settings-subhead')].map((e) => e.textContent.trim());
                const rows = items();
                handleSettingsInput(pad({}));        // releasing the entering ✕
                await step({ 13: { pressed: true } }); // ▼ firefox
                await step({ 13: { pressed: true } }); // ▼ soffice.bin
                await step({ 3: { pressed: true } });  // △ arms
                const armed = (document.querySelector('#settingsContent .settings-item.armed') || {}).textContent || '';
                const before = __e2e.calls.length;
                await step({ 3: { pressed: true } });  // △ again removes
                const removeCall = __e2e.calls.slice(before).find((c) => c.name === 'setTvMode');
                const afterRemove = items();
                // The focus is now on "＋ Add program" (the removed row's place) → ✕ opens the keyboard.
                await step({ 0: { pressed: true } });
                const kb = keyboardPanel.isOpen();
                closeKeyboard(pad({}));
                __e2e.emit('onTvModeChanged', { closeFlatpak: ['com.spotify.Client'], closeNative: [], preCommands: ['ssh nas sleep'], ok: true,
                    rejected: [{ name: 'plasmashell', reason: 'protected' }] });
                const toast = document.getElementById('status').textContent;
                return { rows, heads, armed, removeCall, afterRemove, kb, toast };`);
            await ev(win, `dismissStatus(document.getElementById('status').textContent); closeSettings(${FAKE_PAD}); return 0;`);
            expect(r.rows.length === 5, `rows: ${JSON.stringify(r.rows)}`);
            expect(/firefox/.test(r.rows[1]) && /FUT/.test(r.rows[1]) && /☑/.test(r.rows[0]), `flatpak rows: ${JSON.stringify(r.rows)}`);
            expect(/soffice\.bin/.test(r.rows[2]) && /＋/.test(r.rows[3]) && /ssh nas sleep/.test(r.rows[4]), `groups: ${JSON.stringify(r.rows)}`);
            expect(r.heads.length === 3, `subheads: ${JSON.stringify(r.heads)}`);
            expect(/soffice\.bin/.test(r.armed) && /TÖRLÉS/.test(r.armed), `armed: ${r.armed}`);
            expect(r.removeCall && JSON.stringify(r.removeCall.args[0]) === '{"closeNative":[]}', `remove call: ${JSON.stringify(r.removeCall)}`);
            expect(!r.afterRemove.some((t) => /soffice/.test(t)), `after remove: ${JSON.stringify(r.afterRemove)}`);
            expect(r.kb, 'the ＋ row opens the on-screen keyboard');
            expect(/plasmashell/.test(r.toast) && /RENDSZERFOLYAMAT/.test(r.toast), `toast: ${r.toast}`);
            return { rows: r.rows.length };
        },
    },
    {
        name: 'Launchers: □ menu → "Enter folder manually" → folder browser → ✓ → set-launcher-path (native-11 round 3)',
        async run(win, expect) {
            await ev(win, `openSettings(); openSettingsView('launchers'); return 0;`);
            await waitFor(win, `settingsView === 'launchers' && launchersViewRows.some((r) => r.id === 'ryujinx')`);
            const r = await ev(win, `
                const pad = (b) => ({ buttons: Object.assign([], b), axes: [] });
                const step = async (b) => { handleSettingsInput(pad(b)); handleSettingsInput(pad({})); await new Promise((res) => setTimeout(res, 60)); };
                const items = () => [...document.querySelectorAll('#settingsContent .settings-item')].map((e) => e.textContent.replace(/\\s+/g, ' ').trim());
                handleSettingsInput(pad({}));   // releasing the entering ✕
                setLaunchersViewFocusIndex(launchersViewRows.findIndex((row) => row.id === 'ryujinx'));
                renderLaunchersList();
                const hint = document.getElementById('settingsPanelHint').textContent;
                await step({ 2: { pressed: true } });          // □ → menu
                const menu = items();
                await step({ 0: { pressed: true } });          // ✕ "Set folder manually…"
                await new Promise((res) => setTimeout(res, 150));
                const browser = items();
                await step({});                                // releasing the browser's entering ✕
                await step({ 0: { pressed: true } });          // ✕ "✓ choose this folder"
                await new Promise((res) => setTimeout(res, 250));
                const calls = __e2e.calls.filter((c) => c.name === 'findLauncherExecutables' || c.name === 'setLauncherPath')
                    .map((c) => ({ name: c.name, args: c.args }));
                return { hint, menu, browser, calls, back: document.getElementById('settingsPanelTitle').textContent };`);
            await shot(win, '10-launcher-path');
            await ev(win, `closeSettings(${FAKE_PAD}); return 0;`);
            expect(/Továbbiak/.test(r.hint), `help line: ${r.hint}`);
            expect(r.menu.some((t) => /Mappa megadása kézzel/.test(t)), `menu: ${JSON.stringify(r.menu)}`);
            expect(r.browser.some((t) => /ezt a mappát választom/i.test(t)), `browser: ${JSON.stringify(r.browser)}`);
            expect(r.calls.length === 2 && r.calls[1].args[0].path === '/opt/ryujinx/Ryujinx' && r.calls[1].args[0].apply === true,
                `calls: ${JSON.stringify(r.calls)}`);
            return { menu: r.menu.length, back: r.back };
        },
    },
    {
        // melonDS's ROM folders are a per-launcher setting: no Settings menu item, the launcher menu's row runs the flow in Launchers.
        name: 'melonDS ROM folders: launcher menu row → Launchers □ → ROM folders → ＋ → browser → ✓ → setMelondsRomDirs, ○○ back to the list',
        async run(win, expect) {
            const rows = await ev(win, `setCardMenuLauncherId('melonds'); const ids = cardMenuRootRows().map((x) => x.id); setCardMenuLauncherId(null);
                return { ids, inMenu: SETTINGS_MENU.some((m) => m.id === 'melonds-rom-dirs') };`);
            await ev(win, `__e2e.calls.length = 0; openLauncherRowAction('melonds', 'romDirs'); return 0;`);
            await waitFor(win, `!!launcherRomDirsFlow && launcherRomDirsFlow.isOpen() && !!document.querySelector('#settingsContent .settings-item.focused')`);
            const r = await ev(win, `
                const pad = (b) => ({ buttons: Object.assign([], b), axes: [] });
                const step = async (b) => { handleSettingsInput(pad(b)); handleSettingsInput(pad({})); await new Promise((res) => setTimeout(res, 60)); };
                const items = () => [...document.querySelectorAll('#settingsContent .settings-item')].map((e) => e.textContent.replace(/\\s+/g, ' ').trim());
                const title = document.getElementById('settingsPanelTitle').textContent;
                const list = items();
                handleSettingsInput(pad({}));                  // releasing the entering ✕
                await step({ 0: { pressed: true } });          // ✕ "＋ Add folder" → the folder browser
                await new Promise((res) => setTimeout(res, 150));
                const browser = items();
                await step({});                                // releasing the browser's entering ✕
                await step({ 0: { pressed: true } });          // ✕ "✓ choose this folder"
                const calls = __e2e.calls.filter((c) => c.name === 'setMelondsRomDirs').map((c) => c.args[0]);
                await step({ 1: { pressed: true } });          // ○ browser → folder list
                const after = items();
                await step({ 1: { pressed: true } });          // ○ folder list → the Launchers list
                return { title, list, browser, calls, after, view: settingsView, flowOpen: launcherRomDirsFlow.isOpen(),
                         backTitle: document.getElementById('settingsPanelTitle').textContent };`);
            await ev(win, `closeSettings(${FAKE_PAD}); return 0;`);
            expect(rows.ids.includes('romDirs') && !rows.inMenu, `launcher menu rows / Settings menu: ${JSON.stringify(rows)}`);
            expect(/melonDS/.test(r.title) && r.list.some((t) => /＋/.test(t)), `flow: ${JSON.stringify(r)}`);
            expect(r.browser.some((t) => /ezt a mappát választom/i.test(t)), `browser: ${JSON.stringify(r.browser)}`);
            expect(r.calls.length === 1 && r.calls[0].length === 1 && r.calls[0][0] === '/home', `calls: ${JSON.stringify(r.calls)}`);
            expect(r.after.includes('/home'), `list after the choice: ${JSON.stringify(r.after)}`);
            expect(!r.flowOpen && r.view === 'launchers' && r.backTitle === 'Launcherek', `back: ${JSON.stringify(r)}`);
            return { rows: r.after.length };
        },
    },
    {
        name: 'UI size "large": no horizontal overflow, the Settings fit',
        async run(win, expect) {
            await ev(win, `applyUiScale('large'); openSettings(); return 0;`);
            await sleep(400);
            const r = await ev(win, `
                const p = document.querySelector('#settingsOverlay .settings-panel').getBoundingClientRect();
                return { overflowX: document.documentElement.scrollWidth - innerWidth, right: p.right, bottom: p.bottom };`);
            await ev(win, `closeSettings(${FAKE_PAD}); applyUiScale('normal'); return 0;`);
            expect(r.overflowX <= 0, `overflow: ${r.overflowX}`);
            expect(r.right <= WIDTH && r.bottom <= HEIGHT, `the panel sticks out: ${JSON.stringify(r)}`);
            return r;
        },
    },
];

// The sidebar home screen's own scenarios (run after the boot + the shared-infra ones above). A pad frame with the given button indices
// pressed (BTN of renderer/controller/controller-edge.js).
const padFrame = (...idx) => `{ buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: [${idx.join(',')}].includes(i), value: 0 })), axes: [0, 0, 0, 0] }`;

const SIDEBAR_SCENARIOS = [
    {
        name: 'sidebar: boot — collapsed rail with the active section (Games, under the top Favorites row), the games strip, hints, clock',
        async run(win, expect) {
            await waitFor(win, `homeView && document.querySelectorAll('#sbMenu .sb-item').length === 6`);
            await waitFor(win, `!document.getElementById('bootSplash')`, 15000);
            await ev(win, `await document.fonts.ready; await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))); return 0;`);
            await sleep(300);
            const r = await ev(win, `
                const rail = document.getElementById('sbMenu').getBoundingClientRect();
                const tile = document.querySelector('#sbView .sb-tile.focused');
                const clock = document.getElementById('clock').getBoundingClientRect();
                const title = document.getElementById('sbTitle').getBoundingClientRect();
                const hints = document.getElementById('sbHints').getBoundingClientRect();
                return {
                    railW: rail.width, rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
                    active: document.querySelector('#sbMenu .sb-item.active') && document.querySelector('#sbMenu .sb-item.active').getAttribute('aria-label'),
                    first: document.querySelector('#sbMenu .sb-item').getAttribute('aria-label'),
                    tile: !!tile, tileLeft: tile ? tile.getBoundingClientRect().left : 0,
                    title: document.getElementById('sbTitle').textContent,
                    clockDy: Math.abs((clock.top + clock.height / 2) - (title.top + title.height / 2)),
                    hintsRight: innerWidth - hints.right, hintsN: document.querySelectorAll('#sbHints .sb-hint').length,
                    ...(function () { ${LAYOUT_OK} })(),
                };`);
            expect(Math.abs(r.railW - 6.5 * r.rem) < 2, `rail width ${r.railW} (expected 6.5rem = ${6.5 * r.rem})`);
            expect(r.active === 'Játékok', `active menu item: ${r.active}`);
            expect(r.first === 'Kedvencek', `top menu row: ${r.first}`);
            expect(r.tile && r.tileLeft > r.railW, 'the "All games" tile is not focused / overlaps the rail');
            expect(r.title === 'Játékok', `title: ${r.title}`);
            expect(r.clockDy < 6, `the clock is not in the header row (dy=${r.clockDy})`);
            expect(r.hintsN >= 3 && r.hintsRight > 0, `hints: ${r.hintsN}, right gap ${r.hintsRight}`);
            expect(r.overflowX <= 0, `horizontal overflow: ${r.overflowX}px`);
            expect(!r.fatalShown, 'the fatal overlay is visible');
            await shot(win, 'sidebar-01-games');
            return r;
        },
    },
    {
        name: 'sidebar: the hold-○ TV-exit bar is a card in the hint row\'s place, the hints step back',
        async run(win, expect) {
            await ev(win, `updateExitProgress(0.6); return 0;`);
            await sleep(250); // the 0.15 s opacity transition
            const r = await ev(win, `
                const card = document.getElementById('exitProgress').getBoundingClientRect();
                const fill = document.getElementById('exitProgressFill').getBoundingClientRect();
                const track = fill.width / document.querySelector('.exit-progress-track').getBoundingClientRect().width;
                return {
                    rightGap: innerWidth - card.right, bottomGap: innerHeight - card.bottom,
                    radius: parseFloat(getComputedStyle(document.getElementById('exitProgress')).borderRadius),
                    ratio: track, hintsOpacity: getComputedStyle(document.getElementById('sbHints')).opacity,
                };`);
            expect(r.rightGap > 0 && r.bottomGap > 0, `the card is off screen: right ${r.rightGap}, bottom ${r.bottomGap}`);
            expect(r.radius > 0, 'the card is not rounded (the sidebar style is missing)');
            expect(Math.abs(r.ratio - 0.6) < 0.02, `fill ratio ${r.ratio}`);
            expect(r.hintsOpacity === '0', `the hint row is still visible under the bar (opacity ${r.hintsOpacity})`);
            await shot(win, 'sidebar-01b-tv-exit-hold');
            await ev(win, `hideExitProgress(); return 0;`);
            return r;
        },
    },
    {
        name: 'sidebar: the "Shutting down" screen is the layout\'s blurred scrim with a power badge, no uppercase neon',
        async run(win, expect) {
            await ev(win, `showExitLabel(); return 0;`);
            await sleep(350); // the 0.2 s opacity transition
            const r = await ev(win, `
                const el = document.getElementById('exitLabel');
                const cs = getComputedStyle(el);
                const badge = getComputedStyle(el, '::before');
                return { opacity: cs.opacity, transform: cs.textTransform, shadow: cs.textShadow, blur: cs.backdropFilter,
                    font: cs.fontFamily, badgeW: parseFloat(badge.width), badgeImg: badge.backgroundImage.startsWith('url("data:') };`);
            expect(r.opacity === '1', `not visible (opacity ${r.opacity})`);
            expect(r.transform === 'none', `the label is still transformed: ${r.transform}`);
            expect(r.shadow === 'none', `the neon text-shadow is still on: ${r.shadow}`);
            expect(r.blur.startsWith('blur('), `no blurred scrim: ${r.blur}`);
            expect(r.font.includes('Space Grotesk'), `font: ${r.font}`);
            expect(r.badgeW > 0 && r.badgeImg, 'the power badge is missing');
            await shot(win, 'sidebar-01c-shutting-down');
            await ev(win, `document.getElementById('exitLabel').classList.remove('visible'); return 0;`);
            await sleep(350);
            return r;
        },
    },
    {
        name: 'sidebar: a short ○ opens the widened menu, ▼ + ✕ opens Launchers, L2/R2 cycle the sections',
        async run(win, expect) {
            await ev(win, `setButtonStates({}); handleHomeCircle(${padFrame(1)}); handleHomeCircle(${padFrame()}); return 0;`);
            await animationsDone(win, '#sbMenu'); // the width transition
            const open = await ev(win, `return { open: sbState.menuOpen, w: document.getElementById('sbMenu').getBoundingClientRect().width,
                rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
                label: getComputedStyle(document.querySelector('#sbMenu .sb-item.focused .sb-item-label')).display };`);
            expect(open.open, 'a short ○ did not open the menu');
            expect(Math.abs(open.w - 25 * open.rem) < 3, `widened menu width ${open.w} (expected 25rem)`);
            expect(open.label !== 'none', 'the labels are hidden in the widened menu');
            await shot(win, 'sidebar-02-menu');
            await ev(win, `
                homeView.handleInput(${padFrame(13)}); homeView.handleInput(${padFrame()});
                homeView.handleInput(${padFrame(0)}); homeView.handleInput(${padFrame()});
                return 0;`);
            const sec = await ev(win, `return { s: sbState.section, open: sbState.menuOpen, title: document.getElementById('sbTitle').textContent };`);
            expect(sec.s === 'launchers' && !sec.open, `after ▼ ✕: ${JSON.stringify(sec)}`);
            expect(sec.title === 'Launcherek', `title: ${sec.title}`);
            await ev(win, `homeView.handleInput(${padFrame(7)}); homeView.handleInput(${padFrame()}); return 0;`);
            const r2 = await ev(win, `return sbState.section;`);
            expect(r2 === 'media', `R2 → ${r2}`);
            await ev(win, `homeView.handleInput(${padFrame(6)}); homeView.handleInput(${padFrame()});
                homeView.handleInput(${padFrame(6)}); homeView.handleInput(${padFrame()}); return 0;`);
            const l2 = await ev(win, `return sbState.section;`);
            expect(l2 === 'games', `L2 L2 → ${l2}`);
            return { open, sec, r2, l2 };
        },
    },
    {
        name: 'sidebar: Settings from the menu — docked next to the rail, values + quick ◀▶ / ✕ in the item list, R2 switches the category',
        async run(win, expect) {
            await ev(win, `openSidebarMenu(); sbState.menuFocus = sidebarItems().findIndex((it) => it.id === 'settings'); sidebarMenuActivate(); return 0;`);
            await waitFor(win, `settingsPanel.isOpen()`);
            const look = await ev(win, `return groupItems(SETTINGS_GROUPS.findIndex((g) => g.id === 'look')).map((m) => m.id);`);
            expect(!look.some((id) => ['ui-layout', 'theme', 'background'].includes(id)), `look: ${look}`);
            // Docked: the panel fills the area right of the rail; the rail stays visible with Settings marked.
            await animationsDone(win, '#sbMenu'); // the rail narrowing back as the menu closes
            const dock = await ev(win, `
                const p = document.querySelector('#settingsOverlay .settings-panel').getBoundingClientRect();
                const rail = document.getElementById('sbMenu').getBoundingClientRect();
                return { left: p.left, right: p.right, bottom: p.bottom, railRight: rail.right,
                         railItem: getComputedStyle(document.querySelector('#sbMenu .sb-item-bottom')).color,
                         cats: document.querySelectorAll('#settingsMenuList .settings-cat svg').length,
                         counts: [...document.querySelectorAll('#settingsMenuList .settings-cat-count')].map((e) => e.textContent) };`);
            expect(Math.abs(dock.left - dock.railRight) < 2 && dock.right <= WIDTH + 1 && dock.bottom <= HEIGHT + 1, `docked panel: ${JSON.stringify(dock)}`);
            expect(dock.cats === 9 && dock.counts.length === 8, `category icons / counts: ${JSON.stringify(dock)}`);
            // The item list shows values; ◀▶ steps a pref select (volume step 5 → 10), ✕ flips a switch (always on top) — without a subview.
            await ev(win, `__e2e.calls.length = 0; setSettingsGroupIndex(SETTINGS_GROUPS.findIndex((g) => g.id === 'sound')); setSettingsZone('items');
                setSettingsItemsButtonStates({}); setSettingsMenuFocusIndex(groupItems(settingsGroupIndex).findIndex((m) => m.id === 'volume-step'));
                renderCategoryList(); renderCategoryItems();
                handleSettingsInput(${padFrame(15)}); handleSettingsInput(${padFrame()}); return 0;`);
            await shot(win, 'sidebar-03-settings-items');
            const quick = await ev(win, `
                const row = document.querySelector('#settingsContent .settings-row.focused');
                const out = { view: settingsView, zone: settingsZone, value: row && row.querySelector('.settings-row-value') && row.querySelector('.settings-row-value').textContent,
                              calls: __e2e.calls.filter((c) => c.name === 'setPref' && c.args[0] === 'volumeStep').map((c) => c.args[1]),
                              hint: document.getElementById('settingsPanelHint').textContent };
                setSettingsGroupIndex(SETTINGS_GROUPS.findIndex((g) => g.id === 'tv'));
                setSettingsMenuFocusIndex(groupItems(settingsGroupIndex).findIndex((m) => m.id === 'always-on-top'));
                renderCategoryItems();
                return out;`);
            expect(quick.view === null && quick.zone === 'items', `◀▶ left the item list: ${JSON.stringify(quick)}`);
            expect(quick.calls.length === 1 && quick.calls[0] === 10 && quick.value === '10%', `▶ on volume step: ${JSON.stringify(quick)}`);
            // A yes/no row shows an on/off switch (loaded lazily — `.pending` until the value arrives), ✕ flips it in place.
            await waitFor(win, `!!document.querySelector('#settingsContent .settings-row.focused .settings-switch:not(.pending)')`);
            const swBefore = await ev(win, `return document.querySelector('#settingsContent .settings-row.focused .settings-switch').classList.contains('on');`);
            await ev(win, `__e2e.calls.length = 0; handleSettingsInput(${padFrame(0)}); handleSettingsInput(${padFrame()}); return 0;`);
            const flip = await ev(win, `return { view: settingsView, calls: __e2e.calls.filter((c) => c.name === 'setPref' && c.args[0] === 'alwaysOnTop').map((c) => c.args[1]),
                on: document.querySelector('#settingsContent .settings-row.focused .settings-switch').classList.contains('on') };`);
            expect(flip.view === null && flip.calls.length === 1 && flip.calls[0] === !swBefore && flip.on === !swBefore, `✕ on a switch: ${JSON.stringify({ swBefore, ...flip })}`);
            const cat = await ev(win, `const before = settingsGroupIndex; handleSettingsInput(${padFrame(7)}); handleSettingsInput(${padFrame()});
                return { before, after: settingsGroupIndex, focus: settingsMenuFocusIndex };`);
            expect(cat.after === cat.before + 1 && cat.focus === 0, `R2 category switch: ${JSON.stringify(cat)}`);
            await shot(win, 'sidebar-03-settings');
            // The ○ that closes the panel must not count as a home-screen tap (no menu opening behind it).
            await ev(win, `closeSettings(${padFrame(1)}); handleHomeCircle(${padFrame(1)}); handleHomeCircle(${padFrame()}); return 0;`);
            const menuOpen = await ev(win, `return sbState.menuOpen;`);
            expect(!menuOpen, 'the ○ that closed Settings opened the menu');
            return { look };
        },
    },
    {
        // The real input path: a fake pad behind navigator.getGamepads, read by the running pollGamepad loop. Settings has no stick code
        // of its own — the stick works there only because controller-read.js folds it into the D-pad (docs/dev/renderer/input.md#left-stick).
        name: 'left stick in the real poll loop: ▼ steps the Settings item list, an askew ▼ does not also step ◀▶ (dominant axis)',
        async run(win, expect) {
            await ev(win, `
                window.__e2eAxes = [0, 0];
                window.__e2eGetGamepads = navigator.getGamepads;
                navigator.getGamepads = () => [{ index: 0, connected: true, buttons: [], axes: window.__e2eAxes,
                    id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)' }];
                openSettings();
                setSettingsGroupIndex(SETTINGS_GROUPS.findIndex((g) => g.id === 'sound')); setSettingsZone('items');
                setSettingsMenuFocusIndex(groupItems(settingsGroupIndex).findIndex((m) => m.id === 'volume-step'));
                renderCategoryList(); renderCategoryItems();
                return 0;`);
            await sleep(200); // released frames: the edge state settles
            const start = await ev(win, `__e2e.calls.length = 0; return { focus: settingsMenuFocusIndex, n: groupItems(settingsGroupIndex).length };`);
            expect(start.focus >= 0 && start.focus < start.n - 1, `volume-step is not a middle row: ${JSON.stringify(start)}`);
            // ▼ with ▶ past the threshold too, but ▼ dominant: one step down, the volume step value untouched.
            await ev(win, `window.__e2eAxes = [0.6, 0.85]; return 0;`);
            await waitFor(win, `settingsMenuFocusIndex !== ${start.focus}`, 2000);
            await ev(win, `window.__e2eAxes = [0, 0]; return 0;`);
            await sleep(200);
            const res = await ev(win, `
                const out = { focus: settingsMenuFocusIndex, view: settingsView, zone: settingsZone,
                    steps: __e2e.calls.filter((c) => c.name === 'setPref' && c.args[0] === 'volumeStep').length };
                navigator.getGamepads = window.__e2eGetGamepads;
                closeSettings(${FAKE_PAD});
                return out;`);
            expect(res.focus === start.focus + 1 && res.view === null && res.zone === 'items', `stick ▼ in Settings: ${JSON.stringify({ start, res })}`);
            expect(res.steps === 0, `the askew ▼ also stepped the value: ${JSON.stringify(res)}`);
        },
    },
    {
        name: 'sidebar: games view — recent strip, the selected game landscape + backdrop, details, ▼ buttons, □ details overlay, △ Games panel',
        async run(win, expect) {
            await ev(win, `sbState.section = 'games'; sbState.menuOpen = false; sbGamesView.state.zone = 'strip';
                sbGamesView.state.focus = sbGamesView.tiles().findIndex((t) => t.type === 'game' && t.entry.key === 'steam-game-2'); homeView.render(); return 0;`);
            // The details arrive lazily (debounced get-game-details) — wait for their description.
            await waitFor(win, `!!document.querySelector('#sbView .sb-game-desc') && document.getElementById('sbBackdrop').classList.contains('active')`);
            const r = await ev(win, `
                const sel = document.querySelector('#sbView .sb-tile.selected').getBoundingClientRect();
                const other = document.querySelector('#sbView .sb-tile-game:not(.selected)').getBoundingClientRect();
                return {
                    landscape: sel.width > sel.height, portrait: other.height > other.width,
                    title: document.querySelector('.sb-game-title').textContent, sub: document.querySelector('.sb-game-sub').textContent,
                    desc: !!document.querySelector('.sb-game-desc'), buttons: [...document.querySelectorAll('.sb-btn')].map((b) => b.textContent),
                    stats: [...document.querySelectorAll('.sb-stat-value')].map((e) => e.textContent),
                    ach: (document.querySelector('.sb-stat-count') || {}).textContent, shots: document.querySelectorAll('.sb-shot').length,
                    more: (document.querySelector('.sb-shot-more') || {}).textContent,
                    // the buttons stay above the hint row (no overlap at 1080 high, the design's height)
                    gap: document.getElementById('sbHints').getBoundingClientRect().top - document.querySelector('.sb-game-actions').getBoundingClientRect().bottom,
                    ...(function () { ${LAYOUT_OK} })() };`);
            expect(r.landscape && r.portrait, `tile shapes: ${JSON.stringify(r)}`);
            expect(r.title === 'Ashen Frontier' && r.sub === 'Steam · Akció · Szerepjáték · 2023 · Ember Forge' && r.desc, `details: ${JSON.stringify(r)}`);
            expect(r.ach === '38 / 52' && r.shots === 4 && r.more === '+23', `achievements / screenshots: ${JSON.stringify(r)}`);
            expect(r.buttons.length === 2 && /Steam megnyitása/.test(r.buttons[1]), `buttons: ${r.buttons}`);
            expect(r.stats.length === 2 && r.stats[0] === '142h 0m' && r.stats[1] === 'Tegnap', `stats: ${r.stats}`);
            expect(r.overflowX <= 0, `horizontal overflow: ${r.overflowX}px`);
            // The text-less hero's title art in the name's place: loaded, bottom-left inside the card; a broken file → the name again.
            await waitFor(win, `(document.querySelector('#sbView .sb-tile.selected .sb-tile-logo') || {}).naturalWidth > 0`);
            const logo = await ev(win, `
                const tile = document.querySelector('#sbView .sb-tile.selected');
                const t = tile.getBoundingClientRect(), l = tile.querySelector('.sb-tile-logo').getBoundingClientRect();
                return { inside: l.left >= t.left && l.right <= t.right && l.top >= t.top && l.bottom <= t.bottom,
                    leftHalf: l.left < t.left + t.width / 2, lowerHalf: l.bottom > t.top + t.height / 2,
                    nameShown: getComputedStyle(tile.querySelector('.sb-tile-name')).display !== 'none' };`);
            expect(logo.inside && logo.leftHalf && logo.lowerHalf && !logo.nameShown, `card logo: ${JSON.stringify(logo)}`);
            expect(r.gap > 0, `the buttons overlap the hint row (gap ${r.gap}px)`);
            await shot(win, 'sidebar-08-games');
            // a broken logo file → the name again
            await ev(win, `document.querySelector('#sbView .sb-tile.selected .sb-tile-logo').src = 'file:///nonexistent/logo.png'; return 0;`);
            await waitFor(win, `!document.querySelector('#sbView .sb-tile-logo') && getComputedStyle(document.querySelector('#sbView .sb-tile.selected .sb-tile-name')).display !== 'none'`);
            await ev(win, `__e2e.calls.length = 0;
                homeView.handleInput(${padFrame(13)}); homeView.handleInput(${padFrame()});
                homeView.handleInput(${padFrame(15)}); homeView.handleInput(${padFrame()});
                return 0;`);
            const zone = await ev(win, `return { zone: sbGamesView.state.zone, action: sbGamesView.state.action, focused: document.querySelector('.sb-btn.focused') && document.querySelector('.sb-btn.focused').textContent };`);
            expect(zone.zone === 'actions' && zone.action === 1 && /Steam/.test(zone.focused), `buttons zone: ${JSON.stringify(zone)}`);
            await ev(win, `homeView.handleInput(${padFrame(0)}); homeView.handleInput(${padFrame()}); return 0;`);
            const launched = await ev(win, `const c = __e2e.calls.find((x) => x.name === 'launch'); const out = c && c.args[0]; endLaunching(); hideLoading(); return out;`);
            expect(launched === 'steam', `the launcher button launched: ${launched}`);
            await ev(win, `sbGamesView.state.zone = 'strip'; homeView.render(); homeView.handleInput(${padFrame(2)}); homeView.handleInput(${padFrame()}); return 0;`);
            await waitFor(win, `gamesDetails.isOpen()`);
            await ev(win, `closeGameDetails(${padFrame(1)}); handleHomeCircle(${padFrame(1)}); handleHomeCircle(${padFrame()}); return 0;`);
            const after = await ev(win, `return { details: gamesDetails.isOpen(), menu: sbState.menuOpen };`);
            expect(!after.details && !after.menu, `after closing the details with ○: ${JSON.stringify(after)}`);
            // △ = the full game list (the Games panel), not the details.
            await ev(win, `setGamesPanelMemory(null); homeView.handleInput(${padFrame(3)}); homeView.handleInput(${padFrame()}); return 0;`);
            await waitFor(win, `gamesPanel.isOpen()`);
            const tri = await ev(win, `const o = { details: gamesDetails.isOpen() }; closeGamesPanel(${padFrame()}); return o;`);
            expect(!tri.details, `△ opened the details too: ${JSON.stringify(tri)}`);
            await waitFor(win, `!_toastActive`, 20000);
            return r;
        },
    },
    {
        // A refresh after a game's end (session / running / recent-list pushes) must not blank the selected game's details while they are
        // fetched again: the cleared cache flashed the hero, the description and the playtime away for ~150 ms, a few times per return
        // (caught on a live screencast, 2026-12-03).
        name: 'sidebar: games view — a refresh keeps the selected game\'s details on screen while they are fetched again',
        async run(win, expect) {
            await ev(win, `sbState.section = 'games'; sbState.menuOpen = false; sbGamesView.state.zone = 'strip';
                sbGamesView.state.focus = sbGamesView.tiles().findIndex((t) => t.type === 'game' && t.entry.key === 'steam-game-2'); homeView.render(); return 0;`);
            await waitFor(win, `!!document.querySelector('#sbView .sb-game-desc')`);
            const seen = await ev(win, `
                const shown = () => ({ desc: !!document.querySelector('#sbView .sb-game-desc'), stats: document.querySelectorAll('#sbView .sb-stat').length });
                const out = [];
                homeView.refreshRunning(); out.push(shown());
                await new Promise((res) => setTimeout(res, 50)); out.push(shown()); // the re-fetch is still pending (150 ms debounce)
                homeView.onSessionChanged(); out.push(shown());
                return out;`);
            expect(seen.every((s) => s.desc && s.stats === 2), `the details blanked during the refresh: ${JSON.stringify(seen)}`);
            return { checks: seen.length };
        },
    },
    {
        name: 'sidebar: games view screenshots — ▶ past the buttons focuses them, ✕ zooms, ◀▶ steps over all of them (a deleted file → a note), ○ closes',
        async run(win, expect) {
            const press = (b) => `homeView.handleInput(${padFrame(b)}); homeView.handleInput(${padFrame()});`;
            const vpress = (b) => `handleShotViewerInput(${padFrame(b)}); handleShotViewerInput(${padFrame()});`;
            await ev(win, `sbState.section = 'games'; sbState.menuOpen = false; sbGamesView.state.zone = 'strip';
                sbGamesView.state.focus = sbGamesView.tiles().findIndex((t) => t.type === 'game' && t.entry.key === 'steam-game-2'); homeView.render(); return 0;`);
            await waitFor(win, `document.querySelectorAll('#sbView .sb-shot').length === 4`);
            // ▼ buttons, ▶ ▶ past the second button = the first screenshot, ▶ the second one.
            await ev(win, `${press(13)} ${press(15)} ${press(15)} ${press(15)} return 0;`);
            const z = await ev(win, `const f = document.querySelector('#sbView .sb-shot.focused');
                return { zone: sbGamesView.state.zone, shot: sbGamesView.state.shot, focused: f && f.getAttribute('src'), hints: $('sbHints').textContent };`);
            expect(z.zone === 'shots' && z.shot === 1 && /carbon/.test(z.focused) && /Nagyítás/.test(z.hints), `shots zone: ${JSON.stringify(z)}`);
            await ev(win, `${press(0)} return 0;`);
            await waitFor(win, `shotViewer.isOpen() && $('sbShotImg').complete && $('sbShotImg').naturalWidth > 0`);
            const v = await ev(win, `const i = $('sbShotImg').getBoundingClientRect();
                return { src: $('sbShotImg').getAttribute('src'), counter: $('sbShotCounter').textContent, title: $('sbShotTitle').textContent,
                    w: i.width, h: i.height, right: i.right, bottom: i.bottom, bar: document.querySelector('.sb-shot-bar').getBoundingClientRect().top };`);
            expect(/carbon/.test(v.src) && v.counter === '2 / 26' && v.title === 'Ashen Frontier', `viewer: ${JSON.stringify(v)}`);
            expect(v.w > WIDTH * 0.5 && v.right <= WIDTH && v.bottom <= v.bar, `the zoomed image does not fit: ${JSON.stringify(v)}`);
            await shot(win, 'sidebar-11-screenshot-viewer');
            // ▶ ▶ ▶ = index 4 (beyond the thumbnails); ▶ = index 5 → the file no longer loads → a note instead of the image.
            await ev(win, `${vpress(15)} ${vpress(15)} ${vpress(15)} return 0;`);
            await waitFor(win, `/forest/.test($('sbShotImg').getAttribute('src') || '')`);
            await ev(win, `${vpress(15)} return 0;`);
            await waitFor(win, `$('sbShotImg').hidden && $('sbShotStatus').textContent === tr('sidebar.shotFailed')`);
            const step = await ev(win, `return $('sbShotCounter').textContent;`);
            expect(step === '6 / 26', `counter: ${step}`);
            // ○ closes the viewer; the same ○ is not a home-screen tap (the menu stays closed); the focus is still on the screenshot.
            await ev(win, `handleShotViewerInput(${padFrame(1)}); handleHomeCircle(${padFrame(1)}); handleHomeCircle(${padFrame()}); return 0;`);
            const after = await ev(win, `return { open: shotViewer.isOpen(), menu: sbState.menuOpen, zone: sbGamesView.state.zone, visible: $('sbShotOverlay').classList.contains('visible') };`);
            expect(!after.open && !after.visible && !after.menu && after.zone === 'shots', `after ○: ${JSON.stringify(after)}`);
            // "+23" opens at the 4th one; ◀ from the first thumbnail goes back to the last button.
            await ev(win, `${press(15)} ${press(15)} ${press(0)} return 0;`);
            await waitFor(win, `shotViewer.isOpen()`);
            const more = await ev(win, `const c = $('sbShotCounter').textContent; handleShotViewerInput(${padFrame(0)}); return c;`);
            expect(more === '4 / 26', `"+N" opened at: ${more}`);
            // (the ✕ above is still the opening press for the viewer — close it, or every later scenario runs under it)
            await ev(win, `if (shotViewer.isOpen()) shotViewer.close(${FAKE_PAD}); return 0;`);
            await ev(win, `homeView.handleInput(${padFrame()}); sbGamesView.state.shot = 0; homeView.render(); ${press(14)} return 0;`);
            const back = await ev(win, `return { zone: sbGamesView.state.zone, action: sbGamesView.state.action };`);
            expect(back.zone === 'actions' && back.action === 1, `◀ from the first screenshot: ${JSON.stringify(back)}`);
            await ev(win, `sbGamesView.state.zone = 'strip'; homeView.render(); return 0;`);
            return v;
        },
    },
    {
        name: 'sidebar: screenshot viewer — □ = the shown screenshot as the cover, △ = as the background (the game\'s entry goes to main); a format main does not take → no chips',
        async run(win, expect) {
            const vpress = (b) => `handleShotViewerInput(${padFrame(b)}); handleShotViewerInput(${padFrame()});`;
            const png = path.join(root, 'assets', 'logo', 'logo-512.png');
            const svg = path.join(root, 'test', 'fixtures', 'e2e-images', 'dusk.svg');
            await ev(win, `const tile = sbGamesView.tiles().find((t) => t.type === 'game' && t.entry.key === 'steam-game-2');
                openShotViewer({ name: tile.entry.name, full: [${JSON.stringify(png)}, ${JSON.stringify(svg)}], index: 0, entry: tile.entry });
                handleShotViewerInput(${padFrame()}); return 0;`);
            await waitFor(win, `shotViewer.isOpen() && $('sbShotImg').complete && $('sbShotImg').naturalWidth > 0`);
            const hints = await ev(win, `const t = $('sbShotHint').textContent;
                return { cover: t.includes(tr('sidebar.hintShotCover')), hero: t.includes(tr('sidebar.hintShotHero')), t };`);
            expect(hints.cover && hints.hero, `hints: ${JSON.stringify(hints)}`);
            await shot(win, 'sidebar-11b-screenshot-as-art');
            const before = await ev(win, `return __e2e.calls.length;`);
            await ev(win, `${vpress(2)} return 0;`);
            await waitFor(win, `__e2e.calls.slice(${before}).some((c) => c.name === 'getContinueGames')`);
            await ev(win, `${vpress(3)} return 0;`);
            await waitFor(win, `__e2e.calls.slice(${before}).filter((c) => c.name === 'setArtFromScreenshot').length === 2`);
            const sent = await ev(win, `return __e2e.calls.slice(${before}).filter((c) => c.name === 'setArtFromScreenshot').map((c) => c.args[0]);`);
            expect(sent[0].target === 'cover' && sent[1].target === 'hero' && sent.every((p) => p.key === 'steam-game-2' && p.kind === 'steam'
                && p.path === png && p.params && p.name === 'Ashen Frontier'), `sent: ${JSON.stringify(sent)}`);
            // the dest of a background set again under the same name gets a fresh URL
            const url = await ev(win, `return fileUrl('/home/e2e/Pictures/launchers-launcher/heroes/x.png');`);
            expect(/\?v=\d+$/.test(url), `the rewritten file's URL: ${url}`);
            // ▶ the SVG: viewable, but not a cover format → no □ / △ chips, □ sends nothing
            await ev(win, `${vpress(15)} return 0;`);
            await waitFor(win, `/dusk/.test($('sbShotImg').getAttribute('src') || '')`);
            const svgHints = await ev(win, `const t = $('sbShotHint').textContent; return { cover: t.includes(tr('sidebar.hintShotCover')), t };`);
            expect(!svgHints.cover, `svg hints: ${JSON.stringify(svgHints)}`);
            const n = await ev(win, `${vpress(2)} return __e2e.calls.filter((c) => c.name === 'setArtFromScreenshot').length;`);
            expect(n === 2, `□ on an SVG sent a request: ${n}`);
            await ev(win, `if (shotViewer.isOpen()) shotViewer.close(${FAKE_PAD}); homeView.handleInput(${padFrame()}); return 0;`);
            return { sent: sent.length };
        },
    },
    {
        // lib/launcher-list/launcher-install-state.js: main pushes `running-changed` with `missing: true` for a launcher whose program is gone.
        name: 'sidebar: a launcher whose program is gone — "Not installed" tile, ✕ popup starts with its fix rows, Install opens the installer',
        async run(win, expect) {
            await ev(win, `__e2e.emit('onRunningChanged', launchers.map((l) => (l.id === 'pcsx2' ? { ...l, missing: true } : l))); return 0;`);
            await ev(win, `sbState.section = 'launchers'; sbState.menuOpen = false; homeView.render();
                const lines = sidebarGridLines([{ category: 'launcher' }, { category: 'emulator' }], launchers);
                lines.forEach((ln, line) => ln.tiles.forEach((t, col) => { if (t.launcher && t.launcher.id === 'pcsx2') sbGridFocus.launchers = { line, col }; }));
                homeView.render(); return 0;`);
            await ev(win, `await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))); return 0;`);
            const tile = await ev(win, `
                const c = document.querySelector('#sbView .sb-card.focused');
                const icon = c && c.querySelector('.sb-card-icon');
                return { missing: !!c && c.classList.contains('missing'), sub: c && c.querySelector('.sb-card-sub').textContent, text: tr('card.notInstalled'),
                         label: c && c.getAttribute('aria-label'), opacity: icon ? parseFloat(getComputedStyle(icon).opacity) : 1,
                         others: document.querySelectorAll('#sbView .sb-card.missing').length };`);
            expect(tile.missing && tile.sub === tile.text && tile.others === 1, `the tile: ${JSON.stringify(tile)}`);
            expect(tile.opacity < 0.6 && /PCSX2/.test(tile.label) && tile.label.includes(tile.text), `faded icon / label: ${JSON.stringify(tile)}`);
            await ev(win, `sidebarViewFor('launchers').activate(); return 0;`);
            await waitFor(win, `cardMenu.isOpen() && cardMenuActionRows()[0].id === 'installFlathub'`);
            const rows = await ev(win, `return { page: cardMenuPage, rows: cardMenuActionRows().map((r) => r.id), focus: cardMenuFocus };`);
            expect(rows.page === 'actions' && rows.rows.join() === 'installFlathub,setPath,launch,games,settings' && rows.focus === 0,
                `fix rows first, Launch kept: ${JSON.stringify(rows)}`);
            await shot(win, 'sidebar-06b-missing-launcher');
            await ev(win, `handleCardMenuInput(${padFrame()}); handleCardMenuInput(${padFrame(0)}); return 0;`);
            const inst = await ev(win, `return { menu: cardMenu.isOpen(), open: launcherInstall.isOpen(), entry: liEntry };`);
            expect(!inst.menu && inst.open && inst.entry && inst.entry.id === 'pcsx2' && inst.entry.flathubId === 'net.pcsx2.PCSX2',
                `the installer: ${JSON.stringify(inst)}`);
            await ev(win, `launcherInstall.close(${FAKE_PAD});
                __e2e.emit('onRunningChanged', launchers.map((l) => { const { missing, ...rest } = l; return rest; })); return 0;`);
            const after = await ev(win, `return document.querySelectorAll('#sbView .sb-card.missing').length;`);
            expect(after === 0, `still marked after the push without missing: ${after}`);
            return { tile, rows: rows.rows };
        },
    },
    {
        name: 'sidebar: Launchers grid (launchers + emulators) → ✕ popup → Settings ▸ → Category ▸ → set-launcher-category',
        async run(win, expect) {
            await ev(win, `sbState.section = 'launchers'; sbState.menuOpen = false; sbGridFocus.launchers = { line: 0, col: 0 }; homeView.render(); return 0;`);
            await ev(win, `await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))); return 0;`);
            const grid = await ev(win, `
                const labels = [...document.querySelectorAll('#sbView .sb-section-label')].map((e) => e.textContent);
                const names = [...document.querySelectorAll('#sbView .sb-card .sb-card-name')].map((e) => e.textContent);
                const adds = document.querySelectorAll('#sbView .sb-card-add').length;
                const f = document.querySelector('#sbView .sb-card.focused');
                const cards = [...document.querySelectorAll('#sbView .sb-grid')[0].children].map((c) => c.getBoundingClientRect().top);
                return { labels, names, adds, focused: f && f.getAttribute('aria-label'), sameRow: new Set(cards.map(Math.round)).size,
                         ...(function () { ${LAYOUT_OK} })() };`);
            expect(grid.labels.length === 2, `group labels: ${grid.labels}`);
            expect(grid.names.includes('Steam') && grid.names.includes('PCSX2'), `cards: ${grid.names}`);
            expect(grid.adds === 2, `"＋" tiles: ${grid.adds}`);
            expect(grid.focused === 'Steam', `focused: ${grid.focused}`);
            expect(grid.sameRow === 1, `the first group's cards are not in one row (${grid.sameRow} rows)`);
            expect(grid.overflowX <= 0, `horizontal overflow: ${grid.overflowX}px`);
            await shot(win, 'sidebar-05-launchers');
            await ev(win, `sidebarViewFor('launchers').activate(); return 0;`);
            await waitFor(win, `cardMenu.isOpen()`);
            const actions = await ev(win, `return { page: cardMenuPage, rows: cardMenuActionRows().map((r) => r.id) };`);
            expect(actions.page === 'actions' && actions.rows.join() === 'launch,games,settings', `popup: ${JSON.stringify(actions)}`);
            await shot(win, 'sidebar-06-launcher-popup');
            await ev(win, `
                __e2e.calls.length = 0;
                setCardMenuFocus(cardMenuActionRows().findIndex((r) => r.id === 'settings'));
                handleCardMenuInput(${padFrame()}); handleCardMenuInput(${padFrame(0)});
                setCardMenuFocus(cardMenuRootRows().findIndex((r) => r.id === 'category'));
                handleCardMenuInput(${padFrame()}); handleCardMenuInput(${padFrame(0)});
                return 0;`);
            const cat = await ev(win, `return { page: cardMenuPage, rows: cardMenuCategoryRows().map((r) => r.id) };`);
            expect(cat.page === 'category' && cat.rows.join() === 'launcher,emulator,media', `category page: ${JSON.stringify(cat)}`);
            await ev(win, `
                setCardMenuFocus(2);
                handleCardMenuInput(${padFrame()}); handleCardMenuInput(${padFrame(0)});
                return 0;`);
            const sent = await ev(win, `return { call: (__e2e.calls.find((c) => c.name === 'setLauncherCategory') || {}).args, open: cardMenu.isOpen() };`);
            expect(sent.call && sent.call[0].id === 'steam' && sent.call[0].category === 'media' && !sent.open, `set-launcher-category: ${JSON.stringify(sent)}`);
            // □ on a tile = straight to its settings page.
            await ev(win, `sidebarViewFor('launchers').square(); return 0;`);
            const alt = await ev(win, `const p = cardMenuPage; closeCardMenu(${FAKE_PAD}); return p;`);
            expect(alt === 'root', `□ → page ${alt}`);
            await waitFor(win, `!_toastActive`, 20000); // the toast queue runs with the offscreen frames (slow at 4K)
            return { grid, actions, cat };
        },
    },
    {
        name: 'sidebar: the "＋" tile opens the add wizard with the group\'s category preset',
        async run(win, expect) {
            await ev(win, `sbState.section = 'launchers'; sbGridFocus.launchers = { line: 1, col: 3 }; homeView.render(); return 0;`);
            const tile = await ev(win, `const f = document.querySelector('#sbView .sb-card.focused'); return f && f.classList.contains('sb-card-add');`);
            expect(tile, 'the emulators "＋" tile is not focused');
            await ev(win, `sidebarViewFor('launchers').activate(); return 0;`);
            await waitFor(win, `settingsView === 'launchers' && launcherAddFlow && launcherAddFlow.isOpen()`);
            await ev(win, `launcherAddFlow._show({ step: 'preview', draft: { kind: 'custom', name: 'X', cmd: 'x', args: [], iconFile: null, useOwnIcon: false, builtinIcon: '', accent: null, category: 'emulator' }, focus: 3 }); return 0;`);
            const row = await ev(win, `return document.querySelectorAll('#settingsContent .settings-item')[3].textContent;`);
            expect(/Emulátorok/.test(row), `category row: ${row}`);
            await ev(win, `launcherAddFlow.reset(); closeSettings(${FAKE_PAD}); return 0;`);
            return { row };
        },
    },
    {
        name: 'sidebar: "＋ Custom section" → name (keyboard) → Create → the new section is in the menu and on screen',
        async run(win, expect) {
            await ev(win, `openSidebarMenu(); sbState.menuFocus = sidebarItems().findIndex((it) => it.id === 'add'); sidebarMenuActivate(); return 0;`);
            await waitFor(win, `keyboardPanel.isOpen() && sectionPopup.isOpen()`);
            await ev(win, `const cfg = kbConfig; keyboardPanel.reset(); cfg.onConfirm('Retró'); return 0;`);
            await shot(win, 'sidebar-07-section-form');
            await ev(win, `
                __e2e.calls.length = 0;
                secPopup.focus = sectionFormRows().indexOf('save');
                handleSectionPopupInput(${padFrame()}); handleSectionPopupInput(${padFrame(0)});
                return 0;`);
            await waitFor(win, `sbState.section === 'section-e2e'`);
            const r = await ev(win, `return {
                call: (__e2e.calls.find((c) => c.name === 'saveCustomSection') || {}).args,
                popup: sectionPopup.isOpen(), title: document.getElementById('sbTitle').textContent,
                inMenu: [...document.querySelectorAll('#sbMenu .sb-item')].some((e) => e.getAttribute('aria-label') === 'Retró'),
                add: !!document.querySelector('#sbView .sb-card-add.focused') };`);
            expect(r.call && r.call[0].name === 'Retró' && r.call[0].icon === 'star', `save call: ${JSON.stringify(r.call)}`);
            expect(!r.popup && r.title === 'Retró' && r.inMenu && r.add, `after create: ${JSON.stringify(r)}`);
            // The toast queue (moved-to + created) runs with the offscreen frames — slow on a 4K run.
            await waitFor(win, `!_toastActive`, 20000);
            await ev(win, `setCustomSections([]); sbState.section = 'games'; homeView.render(); return 0;`);
            return r;
        },
    },
    {
        name: 'sidebar: the "All games" tile opens the Games panel',
        async run(win, expect) {
            await ev(win, `sbState.section = 'games'; sbGamesView.state.zone = 'strip'; sbGamesView.state.focus = sbGamesView.tiles().length - 1; homeView.render(); sidebarViewFor('games').activate(); return 0;`);
            await waitFor(win, `gamesPanel.isOpen()`);
            await shot(win, 'sidebar-04-games-panel');
            await ev(win, `closeGamesPanel(${FAKE_PAD}); return 0;`);
            return {};
        },
    },
    {
        name: 'sidebar: Favorites — empty note, pinning from the details (□ on the recent strip) shows the game there',
        async run(win, expect) {
            await ev(win, `setGamesPanelFavorites([]); sbState.section = 'favorites'; sbState.menuOpen = false; homeView.render(); return 0;`);
            const empty = await ev(win, `return { title: document.getElementById('sbTitle').textContent, note: !!document.querySelector('#sbView .sb-empty'),
                tiles: document.querySelectorAll('#sbView .sb-tile').length, active: document.querySelector('#sbMenu .sb-item.active').getAttribute('aria-label') };`);
            expect(empty.title === 'Kedvencek' && empty.note && empty.tiles === 1 && empty.active === 'Kedvencek', `empty favorites: ${JSON.stringify(empty)}`);
            await shot(win, 'sidebar-09-favorites-empty');
            await ev(win, `sbState.section = 'games'; sbGamesView.state.zone = 'strip'; sbGamesView.state.focus = 0; homeView.render();
                sidebarViewFor('games').square(); return 0;`);
            await waitFor(win, `gamesDetails.isOpen()`);
            await ev(win, `
                setGameDetailsFocus(gameDetailsActions().findIndex((a) => a.id === 'pin'));
                handleGameDetailsInput(${padFrame()}); handleGameDetailsInput(${padFrame(0)}); handleGameDetailsInput(${padFrame()});
                return 0;`);
            await waitFor(win, `gamesPanelFavorites.length === 1`);
            const pinned = await ev(win, `return gameDetailsActions().find((a) => a.id === 'pin').label;`);
            await ev(win, `closeGameDetails(${padFrame(1)}); handleHomeCircle(${padFrame(1)}); handleHomeCircle(${padFrame()});
                sbState.section = 'favorites'; homeView.render(); return 0;`);
            const r = await ev(win, `return { names: [...document.querySelectorAll('#sbView .sb-tile-name')].map((e) => e.textContent),
                note: !!document.querySelector('#sbView .sb-empty'), title: (document.querySelector('.sb-game-title') || {}).textContent };`);
            expect(pinned === 'Levétel a kedvencek közül', `the details pin row did not flip: ${pinned}`);
            expect(r.names.includes('Portal 2') && !r.note && r.title === 'Portal 2', `favorites after pinning: ${JSON.stringify(r)}`);
            await shot(win, 'sidebar-10-favorites');
            await waitFor(win, `!_toastActive`, 20000);
            await ev(win, `setGamesPanelFavorites([]); sbState.section = 'games'; homeView.render(); return 0;`);
            return r;
        },
    },
    {
        name: 'sidebar: Favorites order — held □ picks a game up (only Move / Drop / Cancel hints), ▶ moves it, L2 locked, ✕ saves; a short □ = details on release',
        async run(win, expect) {
            const press = (b) => `homeView.handleInput(${padFrame(b)}); homeView.handleInput(${padFrame()});`;
            const names = `[...document.querySelectorAll('#sbView .sb-tile-game .sb-tile-name')].map((e) => e.textContent)`;
            await ev(win, `
                const fav = (k, n) => ({ key: 'steam-game-' + k, name: n, cover: null, kind: 'steam', params: { appid: k } });
                setGamesPanelFavorites([fav('1', 'Portal 2'), fav('2', 'Ashen Frontier'), fav('3', 'Hades')]);
                setButtonStates({}); sbState.section = 'favorites'; sbState.menuOpen = false;
                sbFavoritesView.state.zone = 'strip'; sbFavoritesView.state.focus = 0; homeView.render(); homeView.renderHints(); return 0;`);
            // Held □: pressed, then still pressed past HOLD_MS → picked up (the release is no tap → no details).
            await ev(win, `homeView.handleInput(${padFrame(2)}); return 0;`);
            await sleep(700);
            await ev(win, `homeView.handleInput(${padFrame(2)}); homeView.handleInput(${padFrame()}); return 0;`);
            const up = await ev(win, `const t = document.querySelector('#sbView .sb-tile.moving');
                return { moving: !!t, focused: !!t && t.classList.contains('focused'), label: t && t.getAttribute('aria-label'),
                    hints: $('sbHints').textContent, chips: $('sbHints').children.length, details: gamesDetails.isOpen() };`);
            expect(up.moving && up.focused && /^Portal 2 — áthelyezés/.test(up.label) && up.chips === 3 && /Mégse/.test(up.hints) && !up.details,
                `picked up: ${JSON.stringify(up)}`);
            await shot(win, 'sidebar-10b-favorites-move');
            // ▶ ▶ ▶ (the third one at the end does nothing), L2 does not switch the section.
            await ev(win, `${press(15)} ${press(15)} ${press(15)} ${press(6)} return 0;`);
            const moved = await ev(win, `return { section: sbState.section, names: ${names}, still: !!document.querySelector('#sbView .sb-tile.moving') };`);
            expect(moved.section === 'favorites' && moved.still && moved.names.join() === 'Ashen Frontier,Hades,Portal 2', `moved: ${JSON.stringify(moved)}`);
            // ✕ = drop + save.
            await ev(win, `${press(0)} return 0;`);
            const saved = await ev(win, `return { keys: gamesPanelFavorites.map((f) => f.key).join(), moving: !!document.querySelector('#sbView .sb-tile.moving'),
                hints: $('sbHints').textContent, launched: typeof isLaunching !== 'undefined' && isLaunching };`);
            expect(saved.keys === 'steam-game-2,steam-game-3,steam-game-1' && !saved.moving && /Menü/.test(saved.hints) && !saved.launched,
                `dropped: ${JSON.stringify(saved)}`);
            // A short □ still opens the details — on the release.
            await ev(win, `homeView.handleInput(${padFrame(2)}); return 0;`);
            const onPress = await ev(win, `return gamesDetails.isOpen();`);
            await ev(win, `homeView.handleInput(${padFrame()}); return 0;`);
            await waitFor(win, `gamesDetails.isOpen()`);
            expect(!onPress, 'a short □ opened the details on the press, not on the release');
            await ev(win, `closeGameDetails(${padFrame(1)}); handleHomeCircle(${padFrame(1)}); handleHomeCircle(${padFrame()});
                setGamesPanelFavorites([]); sbState.section = 'games'; homeView.render(); return 0;`);
            return { up, moved, saved };
        },
    },
    {
        // A regression: the details opened from the strip (□) worked on a never-loaded hidden Set — the game stayed on the strip and the
        // save would have wiped the already hidden ones.
        name: 'sidebar: details → Hide drops the game from the strip and keeps the already hidden ones',
        async run(win, expect) {
            await ev(win, `
                applyHiddenGamesFromMain(['steam-game-99']);
                sbState.section = 'games'; sbGamesView.state.zone = 'strip'; sbGamesView.state.focus = 0; homeView.render();
                sidebarViewFor('games').square();
                return 0;`);
            await waitFor(win, `gamesDetails.isOpen()`);
            await ev(win, `
                __e2e.calls.length = 0;
                setGameDetailsFocus(gameDetailsActions().findIndex((a) => a.id === 'hide'));
                handleGameDetailsInput(${padFrame()}); handleGameDetailsInput(${padFrame(0)}); handleGameDetailsInput(${padFrame()});
                return 0;`);
            await waitFor(win, `!gamesDetails.isOpen()`);
            const r = await ev(win, `return {
                saved: ((__e2e.calls.find((c) => c.name === 'setPref' && c.args[0] === 'hiddenGames') || {}).args || []).slice(1),
                strip: sbGamesView.tiles().map((t) => t.type === 'game' ? t.entry.key : t.type),
                names: [...document.querySelectorAll('#sbView .sb-tile-name')].map((e) => e.textContent) };`);
            const saved = r.saved && r.saved[0];
            expect(Array.isArray(saved) && saved.includes('steam-game-1') && saved.includes('steam-game-99'), `saved list: ${JSON.stringify(saved)}`);
            expect(!r.strip.includes('steam-game-1'), `the hidden game is still on the strip: ${JSON.stringify(r.strip)}`);
            expect(!r.names.includes('Portal 2'), `the hidden game is still drawn: ${JSON.stringify(r.names)}`);
            await waitFor(win, `!_toastActive`, 20000);
            await ev(win, `applyHiddenGamesFromMain([]); homeView.render(); return 0;`);
            return r;
        },
    },
    {
        name: 'sidebar: details → Collections → ＋ New collection → the game is in it; its menu row after Games, its strip, its Games panel chip',
        async run(win, expect) {
            await ev(win, `
                applyGameCollections([]);
                sbState.section = 'games'; sbGamesView.state.zone = 'strip'; sbGamesView.state.focus = 0; homeView.render();
                sidebarViewFor('games').square();
                return 0;`);
            await waitFor(win, `gamesDetails.isOpen()`);
            const before = await ev(win, `return (gameDetailsActions().find((a) => a.id === 'collections') || {}).label;`);
            expect(before === 'Gyűjtemények: egyikben sem', `the row before: ${before}`);
            const rowsOf = `[...document.querySelectorAll('#gamesDetailsContent .settings-item')].map((e) => e.textContent.trim())`;
            await ev(win, `
                setGameDetailsFocus(gameDetailsActions().findIndex((a) => a.id === 'collections'));
                handleGameDetailsInput(${padFrame()}); handleGameDetailsInput(${padFrame(0)}); handleGameDetailsInput(${padFrame()});
                return 0;`);
            const list = await ev(win, `return { open: collectionsListOpen(), rows: ${rowsOf} };`);
            expect(list.open && list.rows.length === 1 && /Új gyűjtemény/.test(list.rows[0]), `the empty checklist: ${JSON.stringify(list)}`);
            await ev(win, `__e2e.calls.length = 0; handleGameDetailsInput(${padFrame(0)}); handleGameDetailsInput(${padFrame()}); return 0;`);
            await waitFor(win, `keyboardPanel.isOpen()`);
            await ev(win, `const cfg = kbConfig; keyboardPanel.reset(); cfg.onConfirm('Kanapé co-op'); return 0;`);
            await waitFor(win, `gameCollections.length === 1 && collectionsListOpen()`);
            await shot(win, 'sidebar-12-collections-checklist');
            const made = await ev(win, `return {
                call: (__e2e.calls.find((c) => c.name === 'saveGameCollection') || {}).args,
                rows: ${rowsOf},
                menu: sidebarItems().map((it) => it.id).slice(0, 4) };`);
            const call = made.call && made.call[0];
            expect(call && call.name === 'Kanapé co-op' && call.game && call.game.key === 'steam-game-1', `save call: ${JSON.stringify(made.call)}`);
            expect(made.rows[0] === '☑ Kanapé co-op' && /Új gyűjtemény/.test(made.rows[1]), `the checklist after: ${JSON.stringify(made.rows)}`);
            expect(made.menu.join() === 'favorites,games,collection-e2e,launchers', `menu rows: ${made.menu}`);
            // ○ closes the checklist (back to the card, the row names the collection), a second ○ the details.
            await ev(win, `handleGameDetailsInput(${padFrame(1)}); handleGameDetailsInput(${padFrame()}); return 0;`);
            const after = await ev(win, `return { open: collectionsListOpen(), row: (gameDetailsActions().find((a) => a.id === 'collections') || {}).label };`);
            expect(!after.open && after.row === 'Gyűjtemények: Kanapé co-op', `back on the card: ${JSON.stringify(after)}`);
            await ev(win, `closeGameDetails(${FAKE_PAD}); return 0;`);
            await waitFor(win, `!gamesDetails.isOpen()`);
            await ev(win, `sbState.section = 'collection-e2e'; homeView.render(); return 0;`);
            await shot(win, 'sidebar-13-collection-view');
            const view = await ev(win, `return {
                title: document.getElementById('sbTitle').textContent, glow: document.body.dataset.sbSection,
                active: (document.querySelector('#sbMenu .sb-item.active') || { getAttribute: () => null }).getAttribute('aria-label'),
                names: [...document.querySelectorAll('#sbView .sb-tile-name')].map((e) => e.textContent) };`);
            expect(view.title === 'Kanapé co-op' && view.glow === 'collection' && view.active === 'Kanapé co-op', `the view: ${JSON.stringify(view)}`);
            expect(view.names.includes('Portal 2'), `the strip: ${JSON.stringify(view.names)}`);
            await ev(win, `setGamesPanelMemory(null); openGamesPanel(); return 0;`);
            await waitFor(win, `gamesPanel.isOpen() && gamesPanelRows.length > 0`);
            const panel = await ev(win, `
                const sources = availableSources();
                setGamesPanelSource('collection-e2e'); setGamesPanelFocusIndex(0); renderGamesPanel();
                const chip = (document.querySelector('#gamesPanelContent .games-filter-chip.active') || {}).textContent;
                return { sources: sources.slice(0, 3), filterable: filterableSources().includes('collection-e2e'), chip,
                    rows: gamesPanelVisibleRows.map((x) => x.key) };`);
            expect(panel.sources[0] === 'all' && panel.sources[1] === 'collection-e2e', `chips (the collection right after ALL / ★): ${panel.sources}`);
            expect(!panel.filterable && panel.chip === 'KANAPÉ CO-OP' && panel.rows.join() === 'steam-game-1', `the chip: ${JSON.stringify(panel)}`);
            await ev(win, `closeGamesPanel(${FAKE_PAD}); return 0;`);
            await waitFor(win, `!_toastActive`, 20000);
            await ev(win, `applyGameCollections([]); sbState.section = 'games'; homeView.render(); return 0;`);
            return { menu: made.menu, chip: panel.chip };
        },
    },
    {
        // Settings → Appearance → "Game strip at the bottom" (`gameStripBottom`, renderer/sidebar/sidebar-game-page.js): the strip at the
        // bottom with only the art above it; □ = the game's page (title art, buttons, stats card); ▼ = the details docked under it (no
        // Launch / Back rows), ▲ on its first row = back up; ○ = back to the strip on the same game.
        name: 'sidebar: game strip at the bottom — only the art + the game\'s name above the strip, □ = the game page, ▼ = the docked details, ▲ / ○ back',
        async run(win, expect) {
            const press = (b) => `homeView.handleInput(${padFrame(b)}); homeView.handleInput(${padFrame()});`;
            await ev(win, `__e2e.emit('onPrefChanged', { key: 'gameStripBottom', ok: true, value: true });
                sbState.section = 'games'; sbState.menuOpen = false; setButtonStates({}); sbGamesView.state.zone = 'strip';
                sbGamesView.state.focus = sbGamesView.tiles().findIndex((t) => t.type === 'game' && t.entry.key === 'steam-game-2'); homeView.render(); return 0;`);
            await waitFor(win, `document.querySelector('#sbView .sb-tile.selected.has-logo')`);
            const strip = await ev(win, `const r = document.querySelector('#sbView .sb-strip').getBoundingClientRect();
                const tile = document.querySelector('#sbView .sb-tile.selected'), cap = document.querySelector('#sbView .sb-tile-caption');
                const t = tile.getBoundingClientRect(), c = cap.getBoundingClientRect(), bs = getComputedStyle(tile).boxShadow;
                const sh = bs.match(/(-?[\\d.]+)px (-?[\\d.]+)px ([\\d.]+)px ([\\d.]+)px/);
                return { layout: document.body.dataset.sbLayout, info: !!document.querySelector('#sbView .sb-game-info'), top: r.top, bottom: r.bottom,
                    caption: cap.textContent, above: c.bottom <= t.top && Math.abs(c.left - t.left) < 1 && Math.abs(c.width - t.width) < 1 && c.top >= r.top,
                    nameOnArt: getComputedStyle(tile.querySelector('.sb-tile-name')).display !== 'none',
                    glow: !!sh && +sh[1] === 0 && +sh[2] === 0 && +sh[3] >= 12 && !bs.includes('px, '),
                    hints: $('sbHints').textContent, down: (sbGamesView.move(0, 1) === null) && sbGamesView.state.zone === 'strip' };`);
            expect(strip.layout === 'strip-bottom' && !strip.info && strip.top > HEIGHT * 0.5 && strip.bottom < HEIGHT - 80 && strip.down
                && strip.caption === 'Ashen Frontier' && strip.above && !strip.nameOnArt && strip.glow
                && /Játék oldala/.test(strip.hints), `the strip at the bottom: ${JSON.stringify(strip)}`);
            await shot(win, 'sidebar-15-strip-bottom');
            // □ = the page: the title art, the two buttons, the stats card (playtime + last played, achievements, screenshots).
            await ev(win, `${press(2)} return 0;`);
            await waitFor(win, `document.querySelector('#sbView .sb-page .sb-game-stats') && document.querySelectorAll('#sbView .sb-shot').length === 4`);
            const page = await ev(win, `const main = document.querySelector('.sb-page-main').getBoundingClientRect();
                const stats = document.querySelector('.sb-page .sb-game-stats').getBoundingClientRect();
                return { layout: document.body.dataset.sbLayout, title: $('sbTitle').textContent, logo: !!document.querySelector('.sb-page-logo'),
                    buttons: [...document.querySelectorAll('.sb-page .sb-btn')].map((b) => b.textContent.trim()), focused: !!document.querySelector('.sb-page .sb-btn.focused'),
                    stats: document.querySelectorAll('.sb-page .sb-stat').length, mainBottom: main.bottom, statsLeft: stats.left, mainRight: main.right,
                    statsBottom: stats.bottom, hints: $('sbHints').textContent, more: (document.querySelector('.sb-page-more') || {}).textContent };`);
            expect(page.layout === 'game-page' && page.title === 'Játékok' && page.logo && page.buttons.length === 2 && page.focused && page.stats === 2,
                `the page: ${JSON.stringify(page)}`);
            expect(page.statsLeft >= page.mainRight && page.mainBottom < HEIGHT - 80 && page.statsBottom < HEIGHT - 80
                && /Beállítások és részletek/.test(page.hints) && /Beállítások és részletek/.test(page.more), `the page layout: ${JSON.stringify(page)}`);
            await shot(win, 'sidebar-16-game-page');
            // ▶ ▶ = the first screenshot; ✕ = the zoomed viewer, as under the classic strip.
            await ev(win, `${press(15)} ${press(15)} ${press(0)} return 0;`);
            await waitFor(win, `shotViewer.isOpen()`);
            await ev(win, `shotViewer.close(${FAKE_PAD}); homeView.handleInput(${padFrame()}); return 0;`);
            // ▼ = the docked details: no Launch / Back rows, the first row focused, the facts on the right; the first screen moved away.
            await ev(win, `${press(13)} return 0;`);
            await waitFor(win, `gamesDetails.isOpen() && gameDetailsDocked && document.querySelector('#gamesDetailsContent .game-details-facts')`);
            await animationsDone(win, '#gamesDetailsOverlay .settings-panel');
            await animationsDone(win, '.sb-main');
            const docked = await ev(win, `const box = $('gamesDetailsOverlay').getBoundingClientRect();
                const rows = document.querySelector('#gamesDetailsContent > .game-details-actions').getBoundingClientRect();
                const facts = document.querySelector('#gamesDetailsContent > .game-details').getBoundingClientRect();
                return { ids: gameDetailsActions().map((a) => a.id), focus: gameDetailsFocus, left: box.left, rail: $('sbMenu').getBoundingClientRect().right,
                    rowsRight: rows.right, factsLeft: facts.left, factsBottom: facts.bottom, view: getComputedStyle(document.querySelector('.sb-main')).opacity };`);
            expect(!docked.ids.includes('launch') && !docked.ids.includes('back') && docked.ids[0] === 'pin' && docked.focus === 0,
                `the docked rows: ${JSON.stringify(docked)}`);
            expect(Math.abs(docked.left - docked.rail) <= 2 && docked.factsLeft >= docked.rowsRight && docked.factsBottom <= HEIGHT && docked.view === '0',
                `the docked layout: ${JSON.stringify(docked)}`);
            await shot(win, 'sidebar-17-game-page-details');
            // ▲ on the first row = back up to the page; the held ▲ is not a home press.
            await ev(win, `handleGameDetailsInput(${padFrame(12)}); homeView.handleInput(${padFrame(12)}); homeView.handleInput(${padFrame()}); return 0;`);
            const up = await ev(win, `return { open: gamesDetails.isOpen(), page: sidebarGamePageOpen(), layout: document.body.dataset.sbLayout };`);
            expect(!up.open && up.page && up.layout === 'game-page', `▲ back up: ${JSON.stringify(up)}`);
            // ○ = back to the strip, the same game focused, the menu stays closed.
            await ev(win, `handleHomeCircle(${padFrame(1)}); handleHomeCircle(${padFrame()}); return 0;`);
            const back = await ev(win, `const t = sbGamesView.tiles()[sbGamesView.state.focus];
                return { page: sidebarGamePageOpen(), menu: sbState.menuOpen, key: t && t.entry && t.entry.key, layout: document.body.dataset.sbLayout };`);
            expect(!back.page && !back.menu && back.key === 'steam-game-2' && back.layout === 'strip-bottom', `○ back: ${JSON.stringify(back)}`);
            await ev(win, `__e2e.emit('onPrefChanged', { key: 'gameStripBottom', ok: true, value: false }); return 0;`);
            await waitFor(win, `document.querySelector('#sbView .sb-game-info') && document.body.dataset.sbLayout === ''`);
            await waitFor(win, `!_toastActive`, 20000);
            return { page: page.buttons, docked: docked.ids.length };
        },
    },
    {
        // The bottom strip's scrolling (renderer/sidebar/sidebar-strip-scroll.js): ▶ walks the selection to the strip's middle, then the
        // tiles slide under it (the selection stays) until the last tile is in view, then the selection walks on; ◀ the same way back.
        // And its backdrop (renderer/sidebar/sidebar-backdrop.js): a step fades the new art in over the old one.
        name: 'sidebar: game strip at the bottom — the selection stops in the middle, the tiles slide under it until the end is in view; back the same; the backdrop cross-fades',
        async run(win, expect) {
            const arts = JSON.stringify(['dusk', 'carbon', 'aurora', 'ember', 'forest'].map((b) => path.join(root, 'test', 'fixtures', 'e2e-images', `${b}.svg`)));
            await ev(win, `const arts = ${arts}; __e2e.overrides.getContinueGames = () => Array.from({ length: 14 }, (_, i) => ({ key: 'steam-game-' + (100 + i),
                    name: 'Játék ' + i, cover: arts[i % arts.length], kind: 'steam', params: { appid: String(100 + i) } }));
                __e2e.emit('onPrefChanged', { key: 'gameStripBottom', ok: true, value: true });
                sbState.section = 'games'; sbState.menuOpen = false; setButtonStates({}); sbGamesView.state.zone = 'strip'; sbGamesView.state.focus = 0;
                refreshSidebarGames(); return 0;`);
            await waitFor(win, `document.querySelectorAll('#sbView .sb-strip-track .sb-tile').length === 15`);
            // mid = the selected tile's middle − the strip's middle; lastRight = the view's right edge − the last tile's (< 0: not in view yet).
            const at = `const strip = document.querySelector('#sbView .sb-strip'), r = strip.getBoundingClientRect();
                const pad = parseFloat(getComputedStyle(strip).paddingRight), track = strip.querySelector('.sb-strip-track');
                const sel = strip.querySelector('.sb-tile.selected').getBoundingClientRect(), last = [...track.children].pop().getBoundingClientRect();
                return { focus: sbGamesView.state.focus, offset: Number(track.dataset.offset), mid: Math.round(sel.left + sel.width / 2 - (r.left + r.width / 2)),
                    lastRight: Math.round(r.right - pad - last.right) };`;
            const walk = async (button) => {
                const states = [];
                for (let i = 0; i < 14; i++) {
                    const slides = await ev(win, `homeView.handleInput(${padFrame(button)}); homeView.handleInput(${padFrame()});
                        return document.querySelector('#sbView .sb-strip-track').getAnimations().length;`);
                    await animationsDone(win, '#sbView .sb-strip-track');
                    states.push({ ...(await ev(win, at)), slides });
                }
                return states;
            };
            // Each state: at the start (offset 0) the selection is left of the middle; slid, but the end not in view → right in the middle;
            // the end in view → right of the middle. A step that moves the track slides it (an animation), one that does not, does not.
            const rule = (st) => (st.offset === 0 ? st.mid <= 1 : (st.lastRight < -1 ? Math.abs(st.mid) <= 1 : st.mid >= -1 && Math.abs(st.lastRight) <= 1));
            const right = await walk(15);
            const slid = right.filter((st, i) => st.offset !== (i ? right[i - 1].offset : 0));
            expect(right.every(rule) && right.at(-1).focus === 14 && right.at(-1).offset > 0 && Math.abs(right.at(-1).lastRight) <= 1
                && right.some((st) => st.offset > 0 && st.lastRight < -1) && slid.length > 3 && slid.every((st) => st.slides === 1)
                && right.filter((st) => st.offset === 0).every((st) => st.slides === 0), `▶ through the strip: ${JSON.stringify(right)}`);
            const left = await walk(14);
            expect(left.every(rule) && left.at(-1).focus === 0 && left.at(-1).offset === 0 && left.some((st) => st.offset > 0 && st.lastRight < -1),
                `◀ back: ${JSON.stringify(left)}`);
            // The backdrop: a step fades the next game's art in over the old one (two layers, the new one animating), then only the new
            // one is left; a burst of steps never piles up more than three layers.
            const layers = `document.querySelectorAll('#sbBackdrop .sb-backdrop-layer')`;
            await waitFor(win, `${layers}.length === 1`); // the walk's last fade over
            const fade = await ev(win, `homeView.handleInput(${padFrame(15)}); homeView.handleInput(${padFrame()});
                const l = [...${layers}]; return { n: l.length, fading: l.at(-1).getAnimations().length, under: l[0].style.backgroundImage };`);
            await animationsDone(win, '#sbBackdrop .sb-backdrop-layer:last-child');
            await waitFor(win, `${layers}.length === 1`);
            const faded = await ev(win, `return document.querySelector('#sbBackdrop .sb-backdrop-layer').style.backgroundImage;`);
            const burst = await ev(win, `let most = 0;
                for (let i = 0; i < 6; i++) { homeView.handleInput(${padFrame(15)}); homeView.handleInput(${padFrame()}); most = Math.max(most, ${layers}.length); }
                return most;`);
            await waitFor(win, `${layers}.length === 1`);
            expect(fade.n === 2 && fade.fading === 1 && /dusk\.svg/.test(fade.under) && /carbon\.svg/.test(faded) && burst === 3,
                `the backdrop cross-fade: ${JSON.stringify({ fade, faded, burst })}`);
            await ev(win, `delete __e2e.overrides.getContinueGames; __e2e.emit('onPrefChanged', { key: 'gameStripBottom', ok: true, value: false });
                sbGamesView.state.focus = 0; refreshSidebarGames(); return 0;`);
            await waitFor(win, `document.querySelector('#sbView .sb-game-info') && document.body.dataset.sbLayout === ''`);
            await waitFor(win, `!_toastActive`, 20000);
            return { steps: right.length + left.length, slides: slid.length };
        },
    },
    {
        name: 'sidebar: more menu rows than the height (12 collections) → the rail scrolls the focused row into view; Content: Games makes a collection',
        async run(win, expect) {
            await ev(win, `
                applyGameCollections(Array.from({ length: 12 }, (_, i) => ({ id: 'collection-c' + i, name: 'Gyűjtemény ' + i, icon: 'folder', games: [] })));
                openSidebarMenu(); sbState.menuFocus = sidebarItems().findIndex((it) => it.id === 'add'); renderSidebarMenu();
                return 0;`);
            const r = await ev(win, `
                const rail = document.getElementById('sbMenu');
                const f = rail.querySelector('.sb-item.focused').getBoundingClientRect();
                const b = rail.getBoundingClientRect();
                return { overflow: rail.scrollHeight > rail.clientHeight, scrolled: rail.scrollTop > 0, inView: f.top >= b.top && f.bottom <= b.bottom,
                    f: [f.top, f.bottom], b: [b.top, b.bottom], st: rail.scrollTop, sh: rail.scrollHeight, ch: rail.clientHeight, ih: innerHeight };`);
            expect(r.overflow && r.scrolled && r.inView, `rail: ${JSON.stringify(r)}`);
            await shot(win, 'sidebar-14-long-menu');
            // "＋ Custom section" → name → Content: Games → Create = save-game-collection (not save-custom-section)
            await ev(win, `applyGameCollections([]); sbState.menuFocus = sidebarItems().findIndex((it) => it.id === 'add'); sidebarMenuActivate(); return 0;`);
            await waitFor(win, `keyboardPanel.isOpen() && sectionPopup.isOpen()`);
            await ev(win, `const cfg = kbConfig; keyboardPanel.reset(); cfg.onConfirm('Gyerekeknek'); return 0;`);
            const kindRow = await ev(win, `return sectionFormRows()[secPopup.focus];`);
            expect(kindRow === 'kind', `the focus after the name: ${kindRow}`);
            await ev(win, `
                __e2e.calls.length = 0;
                handleSectionPopupInput(${padFrame()}); handleSectionPopupInput(${padFrame(0)}); handleSectionPopupInput(${padFrame()});
                secPopup.focus = sectionFormRows().indexOf('save');
                handleSectionPopupInput(${padFrame(0)}); handleSectionPopupInput(${padFrame()});
                return 0;`);
            await waitFor(win, `sbState.section === 'collection-e2e'`);
            const c = await ev(win, `return { save: (__e2e.calls.find((x) => x.name === 'saveGameCollection') || {}).args,
                section: __e2e.calls.some((x) => x.name === 'saveCustomSection'), empty: !!document.querySelector('#sbView .sb-empty') };`);
            expect(c.save && c.save[0].name === 'Gyerekeknek' && c.save[0].icon === 'folder' && !c.section, `create call: ${JSON.stringify(c)}`);
            expect(c.empty, 'the empty collection shows no "how to add" note');
            await waitFor(win, `!_toastActive`, 20000);
            await ev(win, `applyGameCollections([]); sbState.section = 'games'; sbState.menuOpen = false; homeView.render(); return 0;`);
            return r;
        },
    },
];

// The REAL preload.js (sandbox + contextBridge + the synchronous `get-boot-state`) in a separate
// window with the same webPreferences as the production `createWindow()`: does it expose `window.launcher`?
// An Electron upgrade can break this most silently (see "Preload and the sandbox" in docs/dev/architecture.md).
async function checkRealPreload() {
    ipcMain.on('get-boot-state', (event) => {
        event.returnValue = { safeMode: 'env', configRecovery: { backupDate: '2026-12-07' } };
    });
    const w = new BrowserWindow({
        show: false, width: 400, height: 300,
        webPreferences: { offscreen: true, preload: path.join(root, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
    });
    await w.loadURL('data:text/html,<html><body></body></html>');
    const r = await w.webContents.executeJavaScript(`({
        has: typeof window.launcher === 'object' && window.launcher !== null,
        safeMode: window.launcher && window.launcher.initialSafeMode,
        configRecovery: window.launcher && window.launcher.initialConfigRecovery,
        fns: window.launcher ? Object.values(window.launcher).filter((v) => typeof v === 'function').length : 0,
        nodeLeak: typeof require !== 'undefined' || typeof process !== 'undefined',
    })`);
    w.destroy();
    ipcMain.removeAllListeners('get-boot-state');
    return r;
}

async function main() {
    const results = [];
    {
        const failures = [];
        let details = null;
        try {
            details = await checkRealPreload();
            if (!details.has) failures.push('the real preload.js did not expose window.launcher');
            if (details.safeMode !== 'env') failures.push(`initialSafeMode: ${details.safeMode} (the sendSync boot-state did not arrive)`);
            if (!details.configRecovery || details.configRecovery.backupDate !== '2026-12-07') {
                failures.push(`initialConfigRecovery: ${JSON.stringify(details.configRecovery)} (the boot state's config rescue did not arrive)`);
            }
            if (details.fns < 100) failures.push(`only ${details.fns} window.launcher functions`);
            if (details.nodeLeak) failures.push('require/process is visible in the renderer (contextIsolation is broken)');
        } catch (err) {
            failures.push(`exception: ${err.message}`);
        }
        results.push({ name: 'real preload.js: sandbox + contextBridge + sendSync boot-state', ok: !failures.length, failures, details, ms: 0 });
    }

    const win = new BrowserWindow({
        show: false, width: WIDTH, height: HEIGHT, frame: false, useContentSize: true,
        // Newer Electron would shrink the window to the screen (the headless "screen" is small) —
        // so the 4K run would silently test at a smaller size. See the size check below.
        enableLargerThanScreen: true,
        webPreferences: {
            offscreen: true, contextIsolation: false, sandbox: false, nodeIntegration: false,
            preload: path.join(__dirname, 'preload-stub.js'),
        },
    });
    win.webContents.setFrameRate(30);
    const consoleErrors = [];
    // The data is on the event object (`level: 'error'|…`, `message`); the old positional arguments are deprecated
    // (Electron 45 warns about a listener that declares them).
    win.webContents.on('console-message', (e) => {
        if (e.level === 'error') consoleErrors.push(e.message);
    });
    await win.loadFile(path.join(root, 'index.html'));
    const vp = await ev(win, `return { w: innerWidth, h: innerHeight };`);
    if (Math.abs(vp.w - WIDTH) > 1 || Math.abs(vp.h - HEIGHT) > 1) {
        // setSize may bypass the constructor limit; if it is still wrong, the run is invalid.
        win.setContentSize(WIDTH, HEIGHT);
        await sleep(200);
        const vp2 = await ev(win, `return { w: innerWidth, h: innerHeight };`);
        if (Math.abs(vp2.w - WIDTH) > 1 || Math.abs(vp2.h - HEIGHT) > 1) {
            throw new Error(`the viewport is ${vp2.w}×${vp2.h}, not the requested ${WIDTH}×${HEIGHT}`);
        }
    }

    let before = 0; // the first scenario also sees the errors during loading
    // The boot splash first, then the sidebar boot check (it expects the startup state) + the idle home's animation guard, the shared
    // infra, the rest of the sidebar, the performance guards last (the leak rounds would disturb the place memories the others expect).
    const [splash, ...shared] = SCENARIOS;
    const [sidebarBoot, ...sidebarRest] = SIDEBAR_SCENARIOS;
    for (const sc of [splash, sidebarBoot, IDLE_HOME_GUARD, ...shared, ...sidebarRest, ...PERF_GUARDS]) {
        const failures = [];
        const expect = (cond, msg) => { if (!cond) failures.push(msg); };
        const t0 = Date.now();
        let details = null;
        try {
            details = await sc.run(win, expect);
        } catch (err) {
            failures.push(`exception: ${err.message}`);
        }
        const errs = await ev(win, `return __e2e.errors.slice(${before});`);
        before += errs.length;
        for (const e of errs) failures.push(`renderer error: ${e}`);
        results.push({ name: sc.name, ok: !failures.length, failures, details, ms: Date.now() - t0 });
    }
    const out = {
        electron: process.versions.electron, chrome: process.versions.chrome,
        size: `${WIDTH}x${HEIGHT}`, results, consoleErrors,
    };
    process.stdout.write(`E2E_RESULT ${JSON.stringify(out)}\n`);
    app.exit(0);
}

// Do not quit the app when the preload-check window closes (Electron default).
app.on('window-all-closed', () => {});

app.whenReady().then(main).catch((err) => {
    process.stdout.write(`E2E_RESULT ${JSON.stringify({ fatal: err.stack || String(err) })}\n`);
    app.exit(1);
});
