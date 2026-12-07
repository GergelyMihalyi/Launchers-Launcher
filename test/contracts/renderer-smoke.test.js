'use strict';

// Renderer smoke: the renderer/*.js files are split into classic <script src>s that share
// ONE global lexical scope, plus ES modules (renderer/sidebar/, its entry a `type="module"` <script>) bundled with their import / export
// syntax stripped. This test exists because there is no GUI:
// the sandbox has no Electron window, so a load error would not be caught otherwise. It checks, for the entry page (index.html —
// test/helpers/entry-pages.js):
//   1. every renderer/*.js referenced in the page exists,
//   2. the files concatenated in order are syntactically valid (new vm.Script),
//   3. no conflicting top-level `let`/`const` declarations between two files (in the
//      concatenated source this gives a SyntaxError — exactly what we want to catch),
//   4. the bundle ACTUALLY RUNS in a minimal DOM stub (top level of every file + controller-id.js),
//      and the main render functions (the sidebar home screen / renderGamesPanel / renderCategoryList /
//      renderControllerStatus …)
//      DO NOT THROW on fake data (the runtime `undefined.map` / bad property reference
//      class). `ipc.js` + `main.js` (top-level IPC wiring + DOM event binding) are
//      INTENTIONALLY left out of the run — test 3 covers them syntactically.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { root, ENTRY_PAGES } = require('../helpers/entry-pages.js');
const { stubDocument, stubLauncher, browserGlobals } = require('../helpers/dom-stub.js');

/** A renderer file's source for the one-scope bundle: an ES module (`page.modules`) loses its `import` lines and `export` keywords — the
 * names are project-unique, so in one scope they resolve exactly as the imports do (a conflict is still a SyntaxError). */
function bundleSource(page, rel) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    if (!page.modules.has(rel)) return src;
    return src.replace(/^import\s[^;]*?from\s+'[^']+';$/gm, '').replace(/^export (?=(?:async\s+)?function|const|let|class)/gm, '');
}

// The entry page is one bundle: its <script src="renderer/..."> references in HTML order. `renderer/boot/` is NOT part of the bundle — `test/contracts/csp.test.js` guards those.
for (const page of ENTRY_PAGES) {
    test(`${page.file} references renderer/*.js files`, () => {
        assert.ok(page.scripts.length >= 10, `only ${page.scripts.length} renderer/*.js references`);
    });

    test(`${page.file}: every referenced renderer/*.js exists`, () => {
        for (const rel of page.scripts) {
            assert.ok(fs.existsSync(path.join(root, rel)), `missing: ${rel}`);
        }
    });

    test(`${page.file}: the renderer/*.js files concatenated in order are syntactically valid (no conflicting top-level declaration)`, () => {
        const parts = page.scripts.map((rel) => `// ==== ${rel} ====\n` + bundleSource(page, rel));
        const bundle = parts.join('\n;\n');
        assert.doesNotThrow(() => new vm.Script(bundle, { filename: 'renderer-bundle.js' }));
    });
}

// --------------------------------------------------------------------------
// 4. Run in a minimal DOM stub
// --------------------------------------------------------------------------

function makeContext() {
    const ctx = {
        console,
        setTimeout: () => 0, clearTimeout: () => {},
        setInterval: () => 0, clearInterval: () => {},
        queueMicrotask: (fn) => Promise.resolve().then(fn),
        Promise, Date, Math, JSON, Array, Object, String, Number, Boolean, RegExp, Map, Set, Symbol, Error,
        parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
        performance: { now: () => Date.now() },
        ...browserGlobals(),
        document: stubDocument(),
    };
    ctx.window = ctx;
    ctx.globalThis = ctx;
    ctx.self = ctx;
    ctx.window.launcher = stubLauncher();
    return ctx;
}

// The driver appended to the END of the bundle: it runs in the same lexical scope, so it can set
// the `let` globals (launchers / gamesPanelRows / ...) and call the render
// functions by bare name. It puts the result in the context-global `__smoke`.
const DRIVER_TEMPLATE = `
;(function () {
    var results = [];
    function run(label, fn) {
        try { fn(); results.push({ label: label, ok: true }); }
        catch (e) { results.push({ label: label, ok: false, err: (e && e.stack) || String(e) }); }
    }
    var FAKE = [
        { id: 'steam', name: 'Steam', icon: 'assets/icons/steam.svg', hint: 'Big Picture', cmd: 'steam', args: [], accent: '#1b2838',
          usage: { count: 4, lastLaunchedAt: '2026-01-02T00:00:00.000Z' }, running: true,
          recentGames: [{ key: 'steam-game-620', name: 'Portal 2', cover: '/c/620.png', kind: 'steam', params: { appid: '620' } },
                        { key: 'steam-game-440', name: 'TF2', cover: null, kind: 'steam', params: { appid: '440' } }] },
        { id: 'heroic', name: 'Heroic', icon: 'assets/icons/heroic.svg', hint: 'GOG / Epic', cmd: 'flatpak', args: ['run', 'com.heroicgameslauncher.hgl'],
          usage: { count: 1, lastLaunchedAt: '2026-01-01T00:00:00.000Z' }, running: false, recentGames: [] },
        { id: 'retroarch', name: 'RetroArch', icon: 'assets/icons/retroarch.svg', hint: 'Emulators', cmd: 'flatpak', args: ['run', 'org.libretro.RetroArch'],
          usage: null, running: false, recentGames: [] }
    ];

    HOME_DRIVER
    run('renderGamesPanel (empty)', function () { renderGamesPanel(); });
    run('renderGamesPanel (grid + retro)', function () {
        gamesPanelLoadOk = true;
        gamesPanelSystem = null;
        gamesPanelSource = 'all';
        gamesPanelFocusIndex = 0;
        gamesPanelRows = [
            { type: 'game', source: 'steam', name: 'Portal 2', cover: '/c/620.png', appid: '620' },
            { type: 'game', source: 'gog', name: 'Hades', cover: null, appName: 'Hades' },
            { type: 'retro-system', system: 'Nintendo - SNES', count: 1234 },
            { type: 'ryujinx-game', id: '010093801237C000', name: 'Metroid Dread', path: '/x.xci', titleId: '010093801237C000', cover: null },
            { type: 'pcsx2-game', id: 'SCUS-97472', name: 'Shadow of the Colossus', path: '/x.iso', serial: 'SCUS-97472', cover: null }
        ];
        renderGamesPanel();
    });
    run('renderGamesPanel (★ favorites filter)', function () {
        gamesPanelSystem = null;
        gamesPanelFavorites = [
            { key: 'steam-game-620', name: 'Portal 2', cover: '/c/620.png', kind: 'steam', params: { appid: '620' } },
            { key: 'retroarch:NES:Metroid', name: 'Metroid', cover: null, kind: 'retroarch', params: { system: 'NES', path: '/m.nes' } }
        ];
        gamesPanelSource = 'fav';
        gamesPanelFocusIndex = 0;
        renderGamesPanel();
        gamesPanelSource = 'all';
        gamesPanelFavorites = [];
    });
    run('renderGameDetails (loading, facts, error) — update-ideas2 C1', function () {
        gamesDetails.open({
            key: 'pcsx2-game-SCUS-97472', name: 'Shadow of the Colossus', cover: '/c/sotc.png', kind: 'pcsx2',
            params: { path: '/x.iso', serial: 'SCUS-97472' },
        });
        renderGameDetails();
        gameDetailsData = {
            ok: true,
            launcher: { count: 2, totalMs: 3600000, lastLaunchedAt: '2026-09-20T10:00:00.000Z' },
            native: { playtimeMs: 7200000, lastPlayedAt: 1758000000000, label: 'PCSX2' },
            file: { path: '/x.iso', exists: true, isDir: false, sizeBytes: 4500000000 },
            cover: { override: null, suggestion: '/h/Pictures/launchers-launcher/covers/pcsx2/SCUS-97472.png' },
        };
        renderGameDetails();
        gameDetailsData = { ok: false };
        renderGameDetails();
        gamesDetails.close();
    });
    run('renderGamesPanel (summary recently-played bar)', function () {
        gamesPanelSystem = null;
        gamesPanelSource = 'all';
        gamesPanelFocusIndex = 0;
        gamesPanelRecent = [
            { key: 'retroarch:Nintendo - SNES:Super Mario World', name: 'Super Mario World', cover: '/t/smw.png',
              kind: 'retroarch', params: { system: 'Nintendo - SNES', path: '/roms/smw.sfc' }, lastLaunchedAt: '2026-01-03T00:00:00.000Z' },
            { key: 'steam-game-620', name: 'Portal 2', cover: null,
              kind: 'steam', params: { appid: '620' }, lastLaunchedAt: '2026-01-02T00:00:00.000Z' }
        ];
        renderGamesPanel();
        gamesPanelRecent = [];
    });

    run('renderGamesPanelSystemList', function () {
        gamesPanelSystem = 'Nintendo - SNES';
        gamesPanelSystemGames = [{ label: 'Super Mario World' }, { label: 'Zelda' }];
        renderGamesPanelSystemList();
        gamesPanelSystem = null;
    });

    // Live search: ALL, RETRO chip (flat ROM matches),
    // ★ FAVORITE, empty result, the search bar while typing and the filtered view of the system drill-down.
    run('renderGamesPanel (search: ALL + RETRO chip + empty result)', function () {
        gamesPanelSystem = null;
        gamesPanelLoadOk = true;
        gamesPanelFocusIndex = 0;
        gamesPanelRows = [
            { type: 'game', source: 'steam', name: 'Portal 2', cover: null, appid: '620' },
            { type: 'retro-system', system: 'Nintendo - SNES', count: 2 }
        ];
        gamesPanelRetroUnified = retroGroupsToUnifiedRows([
            { system: 'Nintendo - SNES', games: [{ label: 'Super Mario World', path: '/a.sfc', cover: null }, { label: 'Zelda', path: '/b.sfc', cover: null }] }
        ]);
        gamesPanelSource = 'all';
        gamesPanelQuery = 'mari';
        renderGamesPanel();
        gamesPanelSource = 'retro';
        renderGamesPanel();
        gamesPanelQuery = 'missingilyen';
        renderGamesPanel();
        gamesPanelQuery = 'ma'; // < SEARCH_MIN_CHARS: no filtering, "1 more character"
        gamesSearchTyping = true;
        renderGamesPanel();
        gamesSearchTyping = false;
        gamesPanelQuery = '';
        gamesPanelSource = 'all';
        gamesPanelRetroUnified = null;
        gamesPanelRows = [];
    });
    run('renderGamesPanelSystemList (search)', function () {
        gamesPanelSystem = 'Nintendo - SNES';
        gamesPanelSystemGames = [{ label: 'Super Mario World' }, { label: 'Zelda' }];
        gamesPanelQuery = 'zel';
        renderGamesPanelSystemList();
        gamesPanelQuery = 'missingilyen';
        renderGamesPanelSystemList();
        gamesPanelQuery = '';
        gamesPanelSystem = null;
    });
    // The △ filter: ALL / RETRO chip / drill-down under a facet filter (+ before main's data arrives), the popup's rows, ◀▶ / ✕.
    run('renderGamesPanel + the △ filter popup (platform / genre / players / not played yet)', function () {
        function pad(idx) { var b = []; b[idx] = { pressed: true }; return { buttons: b, axes: [0, 0] }; }
        gamesPanelSystem = null;
        gamesPanelLoadOk = true;
        gamesPanelFocusIndex = 0;
        gamesPanelRows = [
            { type: 'game', source: 'steam', name: 'Portal 2', cover: null, appid: '620' },
            { type: 'retro-system', system: 'Nintendo - SNES', count: 2 }
        ];
        gamesPanelRetroUnified = retroGroupsToUnifiedRows([
            { system: 'Nintendo - SNES', games: [{ label: 'Super Mario World', path: '/a.sfc', cover: null }, { label: 'Zelda', path: '/b.sfc', cover: null }] }
        ]);
        gamesFacetData = null;
        gamesFacetFilter = { platform: 'snes', genre: '', players: 0, unplayed: false };
        gamesPanelSource = 'all';
        renderGamesPanel(); // no data yet: the loader
        gamesFacetData = { keys: { 'steam-game-620': { platform: 'pc', genres: ['puzzle'], players: 2 } },
            retro: { 'Nintendo - SNES': { platform: 'snes', games: { 'Super Mario World': { genres: ['platformer'], players: 2, played: true } } } } };
        renderGamesPanel();
        if (gamesPanelVisibleRows.length !== 2) throw new Error('ALL + snes: ' + gamesPanelVisibleRows.length);
        gamesPanelSource = 'retro';
        renderGamesPanel();
        gamesFacetFilter = { platform: '', genre: 'platformer', players: 2, unplayed: true };
        renderGamesPanel(); // nothing left: the empty note
        if (gamesPanelVisibleRows.length !== 0) throw new Error('played platformer stayed');
        gamesPanelSource = 'all';
        gamesFacetFilter = FACET_FILTER_NONE;
        gamesFilter.open();
        if (gamesFilterRows.length < 5) throw new Error('filter rows: ' + gamesFilterRows.length);
        gamesFilter.states = {};
        handleGamesFilterInput(pad(BTN.left)); // platform: already "any" — stays
        handleGamesFilterInput({ buttons: [], axes: [0, 0] });
        handleGamesFilterInput(pad(BTN.cross)); // ✕ steps on (wrapping)
        if (!gamesFacetFilter.platform) throw new Error('✕ did not step the platform');
        gamesFilter.close();
        gamesPanelSystem = 'Nintendo - SNES';
        gamesPanelSystemGames = [{ label: 'Super Mario World' }, { label: 'Zelda' }];
        gamesFacetFilter = { platform: 'pc', genre: '', players: 0, unplayed: true };
        renderGamesPanelSystemList(); // the drill-down ignores the platform: Zelda is not played
        if (systemGamesView().length !== 1) throw new Error('drill-down: ' + systemGamesView().length);
        gamesFilter.open();
        gamesFilter.close();
        gamesFacetFilter = FACET_FILTER_NONE;
        gamesPanelSystem = null;
        gamesPanelRetroUnified = null;
        gamesPanelRows = [];
    });
    run('keyboard: in live mode ○ keeps the text, in non-live mode CANCEL; Start = DONE', function () {
        function pad(idx) { var b = []; b[idx] = { pressed: true }; return { buttons: b, axes: [0, 0] }; }
        var got = null;
        openKeyboard({ layout: 'compact', live: true, initial: 'zel', onConfirm: function (t) { got = 'ok:' + t; }, onCancel: function () { got = 'cancel'; } });
        keyboardPanel.states = {};
        handleKeyboardInput(pad(BTN.circle));
        if (got !== 'ok:zel') throw new Error('live mode ○ -> ' + got);
        got = null;
        openKeyboard({ initial: 'abc', onConfirm: function (t) { got = 'ok:' + t; }, onCancel: function () { got = 'cancel'; } });
        keyboardPanel.states = {};
        handleKeyboardInput(pad(BTN.circle));
        if (got !== 'cancel') throw new Error('non-live ○ -> ' + got);
        got = null;
        openKeyboard({ initial: 'abc', onConfirm: function (t) { got = 'ok:' + t; }, onCancel: function () { got = 'cancel'; } });
        keyboardPanel.states = {};
        handleKeyboardInput(pad(BTN.start));
        if (got !== 'ok:abc') throw new Error('Start -> ' + got);
    });
    run('renderKeyboard (compact, docked)', function () {
        openKeyboard({ title: 'Search', layout: 'compact', dock: 'bottom', live: true, onChange: function () {} });
        renderKeyboard();
        closeKeyboard();
    });

    run('renderCategoryList', function () { renderCategoryList(); renderCategoryItems(); });
    // Regression: applyLanguageEverywhere() (settings-language.js) called the pre-menu-refactor
    // renderSettingsMenu() (a nonexistent function) - with the Settings panel OPEN this crashed
    // the renderer on EVERY language switch (#fatalOverlay).
    run('applyLanguageEverywhere (settings open, items zone) - renderSettingsMenu() crash regression', function () {
        settingsPanel.open();
        settingsView = null;
        settingsZone = 'items';
        settingsGroupIndex = 0;
        applyLanguageEverywhere();
        settingsPanel.reset();
        settingsZone = 'categories';
    });
    run('renderFeedbackViews / renderOutputBehaviorView (createMultiToggleSubview)', function () {
        renderFeedbackViews();
        renderOutputBehaviorView();
    });
    run('renderWizStep (launchers step)', function () {
        // renderWizStep needs no open state (the factory's open() would also start the full,
        // async querying load).
        wizStep = WIZ_SEQ.indexOf('launchers');
        wizFocus = 0;
        wizChoices.catalog = [
            { id: 'steam', name: 'Steam', installed: true, common: true, active: false },
            { id: 'heroic', name: 'Heroic', installed: false, common: true, active: false },
        ];
        wizData.addLaunchers = ['steam'];
        renderWizStep();
    });
    run('renderWizStep (button layout + done: install/command check) — update-ideas2 D5', function () {
        wizStep = WIZ_SEQ.indexOf('controls');
        renderWizStep();
        wizStep = WIZ_SEQ.indexOf('done');
        wizData.addLaunchers = ['steam', 'heroic'];
        wizChoices.selftest = [{ cmd: 'pactl', ok: true }, { cmd: 'kscreen-doctor', ok: false }];
        renderWizStep();
        wizChoices.selftest = [{ cmd: 'pactl', ok: true }];
        wizData.addLaunchers = ['steam'];
        renderWizStep();
    });
    run('renderLauncherInstall (confirm/running/done/error)', function () {
        liEntry = { id: 'heroic', name: 'Heroic', flathubId: 'com.heroicgameslauncher.hgl' };
        for (const s of ['confirm', 'running', 'done', 'error']) {
            liState = s; liPct = 42; renderLauncherInstall();
        }
        launcherInstall.reset(); liState = 'confirm';
    });
    run('renderChangelog', function () {
        renderChangelog({
            pending: true, heading: '[Unreleased]',
            lines: ['### Added', '- A **new** thing.', '', 'Plain paragraph.', '- Another one.'],
        });
        renderChangelog({ pending: true, heading: '', lines: [] });
    });
    run('renderCardMenu (actions + root + accent + category)', function () {
        launchers = FAKE.map((l) => ({ ...l, category: 'launcher' }));
        customSections = [{ id: 'section-a', name: 'Retro', icon: 'heart' }];
        cardMenuCatalog = [{ id: 'steam', dual: true }];
        cardMenuLauncherId = 'steam';
        cardMenuFocus = 0;
        for (const page of ['actions', 'root', 'accent', 'category']) { cardMenuPage = page; renderCardMenu(); }
        cardMenuPage = 'root';
        customSections = [];
    });
    run('renderQuickPowerMenu (armed + plain sor)', function () {
        // createArmedActionList (renderer/util.js) keeps the state in the qpList closure —
        // we reach the render branch of the armed AND the plain (armed:false, "Quit app")
        // row through its own methods (reset/moveFocus/select), not through the no longer existing
        // qpFocus/qpArmedIndex globals.
        qpList.reset();
        qpList.select(); // 1st ✕ on the "poweroff" row -> arms
        qpList.moveFocus(1, false);
        qpList.moveFocus(1, false);
        qpList.moveFocus(1, false); // focus on the "quit" (armed:false) row
        renderQuickPowerMenu();
        qpList.reset();
    });
    run('powerView (armed row) — the list subview armed rows on the settings-system.js side', function () {
        settingsView = 'power';
        powerView.open();
        powerView.armed.select(); // 1st ✕ on the "poweroff" row -> arms
        powerView.render();
        powerView.armed.reset();
        settingsView = null;
    });
    run('renderStartupOutput + "Keep it?" countdown', function () {
        settingsView = 'startup-output';
        startupMonitors = [{ name: 'DP-3', label: 'DP-3 — 2560×1080' }];
        startupSinks = [{ name: 'sink', description: 'HDMI' }];
        startupConfig = { monitor: 'DP-3', sink: null };
        startMonitorConfirm('DP-3 — 2560×1080', 15000);
        renderStartupOutput();
        endMonitorConfirm();
        renderStartupOutput();
        monitorSwitching = { name: 'DP-3', timer: 0 }; // "SWITCHING…" marker on the row
        renderStartupOutput();
        endMonitorSwitching();
        settingsView = null;
    });
    run('renderSaveBackupView (C2: sources + earlier backups + error branch) + renderControlsHelpView', function () {
        saveBackupState = {
            ok: true, dir: '/h/launchers-launcher-saves', isDefaultDir: true, running: false, keep: 5,
            sources: [{ id: 'pcsx2', name: 'PCSX2', bytes: 8, paths: [{ path: '/p', bytes: 8 }] }],
            backups: [{ name: 'launchers-launcher-saves-2026-09-24_210000.tar.zst', bytes: 99, mtimeMs: 1758740400000 }],
        };
        saveBackupFocus = 3;
        saveBackupRunning = true;
        renderSaveBackupView();
        saveBackupState = { ok: false };
        saveBackupRunning = false;
        renderSaveBackupView();
        settingsView = 'controls';
        controlsHelpView.open();
        settingsView = null;
    });
    run('renderUpdateView + dependency section (D6: in progress / error / outdated + vulnerability)', function () {
        updateStatus = { state: 'up-to-date' };
        for (const h of [null, { ok: false }, { ok: true, outdated: [], audit: { total: 0 } },
            { ok: true, outdated: [{ name: 'electron', current: '44.0.0', latest: '45.0.0', major: true }], audit: { total: 3, critical: 1, high: 2 } }]) {
            depHealth = h;
            renderUpdateView();
        }
        depHealth = null;
    });
    run('logView (D4: levels, filters, empty filter result, query error)', function () {
        settingsView = 'log';
        logView.setData({ ok: true, items: [
            { text: '[t] start', level: 'info' }, { text: '[t] WARN x', level: 'warn' }, { text: '[t] ERROR y', level: 'error' },
        ] });
        for (const f of ['all', 'warn', 'error']) { logFilter = f; logView.setFocus(Infinity); }
        logView.setData({ ok: true, items: [{ text: '[t] ok', level: 'info' }] });
        logFilter = 'error';
        logView.render();
        logView.setData({ ok: false, items: [] });
        logFilter = 'all';
        settingsView = null;
    });
    run('configBackupsView (dynamic rows, armed + empty branch)', function () {
        settingsView = 'config-backups';
        configBackupsView.setData({ ok: true, items: [] });
        configBackupsView.setData({ ok: true, items: [
            { name: 'config.json.pre-restore', kind: 'pre-restore', date: '2026-09-24', size: 3000 },
            { name: 'config.json.bak-2026-09-23', kind: 'daily', date: '2026-09-23', size: 2900 },
        ] });
        configBackupsView.armed.reset();
        configBackupsView.armed.moveFocus(1, false);
        configBackupsView.armed.select(); // 1st ✕ -> arms (the 2nd ✕ would call IPC)
        configBackupsView.render();
        configBackupsView.armed.reset();
        settingsView = null;
    });
    run('renderLaunchersList (+ add-wizard row)', function () {
        launchers = FAKE;
        launchersCatalog = [{ id: 'lutris', name: 'Lutris', installed: true }];
        launchersViewRows = buildLaunchersRows();
        launchersViewFocusIndex = 0;
        renderLaunchersList();
    });
    run('renderVariantPick (native/flatpak selector)', function () {
        variantPick = { entry: { id: 'lutris', name: 'Lutris', nativeCmd: 'lutris' }, focus: 0 };
        renderVariantPick();
        variantPick = null;
    });
    run('"＋ Add launcher" wizard: every step renders', function () {
        settingsView = 'launchers';
        const flow = getLauncherAddFlow();
        flow.open();
        const apps = [
            { key: 'flatpak:com.x.Y', kind: 'flatpak', name: 'Y app', appId: 'com.x.Y', cmd: 'flatpak', args: ['run', 'com.x.Y'], icon: '/i/y.png', known: false },
            { key: 'desktop:w', kind: 'native', name: 'W', cmd: 'w', args: [], icon: null, known: true },
        ];
        flow._show({ step: 'apps', apps: null, filter: '', focus: 0 });
        flow._show({ step: 'apps', apps, filter: '', focus: 1 });
        flow._show({ step: 'apps', apps, filter: 'missing', focus: 0 });
        flow._show({ step: 'apps', apps: [], filter: '', focus: 0, failed: true });
        flow._show({ step: 'exec', dir: '/opt', items: [{ path: '/opt/a.AppImage', name: 'a.AppImage' }], focus: 0 });
        const draft = { kind: 'flatpak', appId: 'com.x.Y', name: 'Y', cmd: 'flatpak', args: ['run', 'com.x.Y'], iconFile: '/i/y.png', useOwnIcon: true, builtinIcon: '', accent: '#1a9fff', back: 'source' };
        flow._show({ step: 'icon', draft, rows: [{ type: 'own' }, { type: 'none' }, { type: 'builtin', path: 'assets/icons/steam.svg' }], focus: 2 });
        flow._show({ step: 'preview', draft, focus: 3 });
        flow._show({ step: 'preview', draft: { ...draft, accent: null, useOwnIcon: false, builtinIcon: 'assets/icons/steam.svg' }, focus: 0 });
        flow.reset();
        settingsView = null;
    });
    run('custom ROM folder source: the setup steps + a custom row in the Games panel', function () {
        settingsView = 'launchers';
        const flow = getLauncherRomsFlow();
        flow.open({ id: 'custom-citron', name: 'Citron' }, null);
        flow._show({ step: 'dirs', launcher: { id: 'custom-citron', name: 'Citron' }, dirs: ['/roms/switch'], exts: [], argsTemplate: '{rom}', focus: 0 });
        flow._show({ step: 'exts', launcher: { id: 'custom-citron', name: 'Citron' }, dirs: ['/roms/switch'], exts: ['.nsp', '.xci', '.nro'], argsTemplate: '{rom}', focus: 0 });
        flow._show({ step: 'exts', launcher: { id: 'custom-citron', name: 'Citron' }, dirs: ['/roms/switch'], exts: ['.foo'], argsTemplate: '{rom}', focus: 0 });
        flow.reset();
        settingsView = null;
    });
    run('statsView', function () {
        settingsView = 'stats';
        statsView.setData({ rows: [
            { key: 'steam', kind: 'launcher', name: 'Steam', count: 4, totalMs: 7200000, lastSessionMs: 1800000, lastLaunchedAt: '2026-01-02T00:00:00.000Z' },
            { key: 'steam-game-620', kind: 'steam', name: 'Portal 2', count: 2, totalMs: 5400000, lastSessionMs: 2700000, lastLaunchedAt: null },
            { key: 'retroarch-game', kind: 'retroarch', name: null, count: 1, totalMs: 600000, lastSessionMs: 600000, lastLaunchedAt: null }
        ] });
        settingsView = null;
    });
    run('statsView (empty)', function () { settingsView = 'stats'; statsView.setData({ rows: [] }); settingsView = null; });
    run('renderBtDeviceList (paired + scan + found)', function () {
        settingsView = 'bt-controller';
        btState.controller.list = [{ mac: 'AA:BB:CC:DD:EE:01', name: 'DualSense', connected: true, type: 'dualsense', battery: 80 }];
        btState.controller.scanning = false;
        btState.controller.found = [{ mac: 'AA:BB:CC:DD:EE:99', name: 'Xbox Wireless', icon: 'input-gaming' }];
        btState.controller.focusIndex = 1;
        renderBtDeviceList('controller');
        btState.controller.scanning = true;
        renderBtDeviceList('controller');
        btState.controller.scanning = false;
        btState.controller.list = [];
        btState.controller.found = [];
        renderBtDeviceList('controller');
        settingsView = null;
    });
    run('BT pairing questions (code comparison: block + ✕ answers; PIN: keyboard; a left subview declines)', function () {
        settingsView = 'bt-controller';
        const st = btState.controller;
        st.list = [];
        st.found = [{ mac: 'AA:BB:CC:DD:EE:99', name: 'Old Pad', icon: 'input-gaming' }];
        st.busyMac = 'AA:BB:CC:DD:EE:99';
        onBtPairRequest({ kind: 'controller', mac: 'AA:BB:CC:DD:EE:99', type: 'confirm', code: '004213' });
        if (!$('settingsContent').innerHTML.includes('004213')) throw new Error('the code to compare is not shown');
        const pad = { buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === BTN.cross, value: 0 })), axes: [0, 0, 0, 0] };
        st.buttonStates = {};
        handleBtDeviceInput(pad, 'controller');
        if (st.prompt) throw new Error('✕ did not answer the comparison');
        onBtPairRequest({ kind: 'controller', mac: 'AA:BB:CC:DD:EE:99', type: 'pin', code: null });
        if (!keyboardPanel.isOpen()) throw new Error('the PIN keyboard did not open');
        onBtPairRequest({ kind: 'controller', mac: 'AA:BB:CC:DD:EE:99', type: 'cancel' });
        if (keyboardPanel.isOpen() || st.prompt) throw new Error('a BlueZ cancel did not close the PIN keyboard');
        settingsView = null;
        onBtPairRequest({ kind: 'controller', mac: 'AA:BB:CC:DD:EE:99', type: 'passkey' }); // left: declined, nothing opens
        if (keyboardPanel.isOpen()) throw new Error('a question after leaving opened the keyboard');
        st.busyMac = null;
        st.found = [];
    });
    run('renderControllerStatus (empty)', function () { renderControllerStatus(); });
    run('renderControllerStatus (chip)', function () {
        ctrlBtItems = [{ connected: true, type: 'dualsense', battery: 12, mac: 'AA:BB', name: 'DualSense' }];
        renderControllerStatus();
    });
    run('tr — string', function () {
        if (typeof tr('toast.launchFailed') !== 'string') throw new Error('tr does not return a string');
    });

    globalThis.__smoke = results;
})();
`;


// The home-screen part of the driver (`HOME_DRIVER` in DRIVER_TEMPLATE). The rest of the driver is the shared infra.
const HOME_DRIVER = `
    run('sidebar: init, every section, the menu (open / step / activate / custom section / close), L2/R2, ○ back', function () {
        launchers = FAKE;
        homeView.init();
        customSections = [{ id: 'section-a', name: 'Retro', icon: 'heart' }];
        launchers = FAKE.map((l, i) => ({ ...l, category: ['launcher', 'emulator', 'section-a'][i] }));
        for (const id of sidebarSectionIds()) { sbState.section = id; homeView.render(); }
        sbState.section = 'games';
        openSidebarMenu();
        sidebarMenuMove(1, false);
        sidebarMenuActivate();
        if (sbState.section !== 'launchers' || sbState.menuOpen) throw new Error('the menu did not open the launchers section');
        openSidebarMenu();
        sbState.menuFocus = sidebarItems().findIndex((it) => it.id === 'section-a');
        sidebarMenuAlt();
        renderSectionPopup();
        secPopup.page = 'icon';
        renderSectionPopup();
        sectionPopup.reset();
        sbState.menuFocus = sidebarItems().findIndex((it) => it.id === 'add');
        sidebarMenuActivate();
        if (typeof keyboardPanel !== 'undefined') keyboardPanel.reset();
        sectionPopup.reset();
        closeSidebarMenu();
        sidebarSwitchSection(1);
        sidebarBack();
        sidebarBack();
        sbState.section = 'launchers';
        homeView.render();
        sidebarViewFor('launchers').move(1, 0);
        sidebarViewFor('launchers').move(0, 1);
        homeView.renderHints();
        homeView.refreshRunning();
        homeView.applyStaticLabels();
        sbState.section = 'games';
        homeView.render();
    });
    run('sidebar: games view — running game, recent games with / without details, the info + buttons zone', function () {
        launchers = FAKE;
        sbState.section = 'games';
        sbRecentGames = [
            { key: 'steam-game-620', name: 'Portal 2', cover: '/c/620.png', kind: 'steam', params: { appid: '620' }, lastLaunchedAt: '2026-01-02T00:00:00.000Z' },
            { key: 'retroarch:NES:Metroid', name: 'Metroid', cover: null, kind: 'retroarch', params: { system: 'NES', path: '/m.nes' } },
        ];
        sbDetailsCache.set('steam-game-620', { ok: true, native: { playtimeMs: 3600000, lastPlayedAt: 1758000000000, label: 'Steam' },
            metadata: { description: 'Portals.', developer: 'Valve', hero: '/h/620.jpg', genres: ['Puzzle'], year: 2011,
                achievements: { achieved: 38, total: 52 }, screenshots: { count: 26, thumbs: ['/s/1.jpg', '/s/2.jpg', '/s/3.jpg'] } } });
        activeSessionInfo = { appId: 'steam', name: 'Hades', cover: null };
        sbGamesView.state.focus = 0; sbGamesView.state.zone = 'strip';
        homeView.render();
        sbGamesView.move(1, 0); homeView.render();
        sbGamesView.move(0, 1); homeView.render();
        sbGamesView.move(1, 0); homeView.render();
        sbGamesView.hints();
        sbGamesView.backdrop();
        sbGamesView.move(0, -1);
        sbGamesView.move(1, 0); homeView.render(); // the details-less game (a debounced fetch is scheduled — the stub setTimeout drops it)
        sbGamesView.move(1, 0); homeView.render(); // "All games"
        activeSessionInfo = null;
        sbRecentGames = [];
        sbDetailsCache.clear();
    });
    run('sidebar: favorites view — empty, then a pinned game (strip, details, buttons)', function () {
        launchers = FAKE;
        gamesPanelFavorites = [];
        sbState.section = 'favorites';
        homeView.render();
        sbFavoritesView.hints();
        gamesPanelFavorites = [{ key: 'steam-game-620', name: 'Portal 2', cover: '/c/620.png', kind: 'steam', params: { appid: '620' } }];
        homeView.onFavoritesChanged();
        sbFavoritesView.move(0, 1); homeView.render();
        sbFavoritesView.move(0, -1);
        sbFavoritesView.move(1, 0); homeView.render(); // "All games"
        sbFavoritesView.backdrop();
        gamesPanelFavorites = [];
        sbState.section = 'games';
        homeView.render();
    });
    run('sidebar: favorites manual order — held □ picks up, ◀▶ moves past a hidden game, ✕ drops, ○ cancels, L2/R2 locked', function () {
        var fav = function (k) { return { key: k, name: k.toUpperCase(), cover: null, kind: 'steam', params: { appid: k } }; };
        var keys = function () { return sbFavoritesView.tiles().filter(function (t) { return t.type === 'game'; }).map(function (t) { return t.entry.key; }).join(','); };
        gamesPanelFavorites = [fav('a'), fav('h'), fav('b'), fav('c')];
        gamesHiddenGames = new Set(['h']);
        sbState.section = 'favorites';
        sbState.menuOpen = false;
        sbFavoritesView.state.focus = 0; sbFavoritesView.state.zone = 'strip';
        homeView.render();
        if (!sbFavoritesView.squareHold()) throw new Error('held □ did not pick the game up');
        if (!sbFavoritesView.locked()) throw new Error('the view is not locked while moving');
        if (sbFavoritesView.hints().length !== 3) throw new Error('the moving hints are not the only ones');
        sbFavoritesView.move(1, 0); homeView.render();
        if (keys() !== 'b,a,c' || sbFavoritesView.selected().entry.key !== 'a') throw new Error('step 1: ' + keys());
        sbFavoritesView.move(0, 1); // ▲▼ do nothing while moving
        if (sbFavoritesView.state.zone !== 'strip') throw new Error('▼ left the strip while moving');
        var b = []; b[BTN.l2] = { pressed: true };
        homeView.handleInput({ buttons: b, axes: [0, 0] });
        homeView.handleInput({ buttons: [], axes: [0, 0] });
        if (sbState.section !== 'favorites') throw new Error('L2 switched the section while moving');
        sbFavoritesView.move(1, 0);
        if (sbFavoritesView.move(1, 0) !== null) throw new Error('moved past the last favorite');
        sbFavoritesView.activate(); // ✕ = drop + save
        if (sbFavoritesView.locked()) throw new Error('✕ did not drop');
        if (gamesPanelFavorites.map(function (f) { return f.key; }).join(',') !== 'b,h,c,a') throw new Error('dropped order: ' + gamesPanelFavorites.map(function (f) { return f.key; }));
        gamesPanelFavorites = [fav('a'), fav('b'), fav('c')];
        gamesHiddenGames = new Set();
        sbFavoritesView.state.focus = 1;
        sbFavoritesView.squareHold();
        sbFavoritesView.move(-1, 0);
        sidebarBack(); // ○ = cancel
        if (sbFavoritesView.locked() || sbState.menuOpen || keys() !== 'a,b,c' || sbFavoritesView.selected().entry.key !== 'b') throw new Error('○ did not cancel: ' + keys());
        sbFavoritesView.state.focus = 3; // "All games" — nothing to pick up
        if (sbFavoritesView.squareHold() !== false) throw new Error('picked up the All games tile');
        sbGamesView.state.focus = 0;
        if (sbGamesView.squareHold) throw new Error('the recent strip got a move');
        gamesPanelFavorites = [];
        sbState.section = 'games';
        homeView.render();
    });
    run('sidebar: keyboard fallback + gamepad frame', function () {
        sidebarKey({ key: 'ArrowLeft' });
        sidebarKey({ key: 'ArrowDown' });
        sidebarKey({ key: 'Escape' });
        var b = []; b[BTN.r2] = { pressed: true };
        homeView.handleInput({ buttons: b, axes: [0, 0] });
        homeView.handleInput({ buttons: [], axes: [0, 0] });
    });
`;

for (const page of ENTRY_PAGES) {
    test(`${page.file}: the renderer bundle runs in a DOM stub, the render functions do not throw on fake data`, () => {
        // The page's shared/*.js (separate <script src>s in the browser, e.g. `classifyController`, `EMULATOR_REGISTRY`, `gameKey`) BEFORE
        // renderer/*.js. ipc.js + main.js are LEFT OUT (top-level IPC / DOM binding).
        const files = [
            ...page.shared,
            ...page.scripts.filter((s) => s !== 'renderer/ipc.js' && s !== 'renderer/main.js'),
        ];
        const driver = DRIVER_TEMPLATE.replace('    HOME_DRIVER\n', HOME_DRIVER);
        const bundle = files
            .map((rel) => `// ==== ${rel} ====\n` + bundleSource(page, rel))
            .join('\n;\n') + driver;

        const ctx = makeContext();
        vm.createContext(ctx);

        assert.doesNotThrow(
            () => vm.runInContext(bundle, ctx, { filename: 'renderer-smoke-bundle.js' }),
            'the top-level run of the bundle threw',
        );

        const results = ctx.__smoke;
        assert.ok(Array.isArray(results) && results.length > 0, 'the driver did not run');
        const failed = results.filter((r) => !r.ok);
        assert.equal(
            failed.length, 0,
            'render function(s) threw:\n' + failed.map((r) => `  • ${r.label}\n${r.err}`).join('\n'),
        );
    });
}

// The controller-driven pop-ups go through the shared `createOverlay` factory — so the
// entering edge state + the closing `syncEdge` are mandatory. A manual `.visible` is only allowed on
// NON-interactive overlays (loader/TV exit/volume — overlays.js; screensaver — home/idle.js).
test('an interactive overlay only gets .visible through createOverlay', () => {
    const allowed = new Set(['renderer/util.js', 'renderer/overlays.js', 'renderer/home/idle.js']);
    const offenders = [];
    for (const rel of [...new Set(ENTRY_PAGES.flatMap((p) => p.scripts))]) {
        const src = fs.readFileSync(path.join(root, rel), 'utf8');
        if (/classList\.(add|remove|toggle)\('visible'/.test(src) && !allowed.has(rel)) offenders.push(rel);
    }
    assert.deepEqual(offenders, [], `use createOverlay (renderer/util.js): ${offenders.join(', ')}`);
});
