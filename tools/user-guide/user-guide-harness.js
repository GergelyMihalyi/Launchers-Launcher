'use strict';

// The page the user-guide makers (user-guide-shots.js, user-guide-clips.js) drive: the technique of test/e2e/harness.js — an offscreen
// BrowserWindow with the real index.html + renderer and a stubbed `window.launcher` (user-guide-preload.js, made-up sample data) — and
// the helpers that load it fresh, run code in it and wait for it to settle.

const path = require('node:path');
const { RENDERER_SCOPE } = require('../../test/e2e/renderer-scope.js');
const { app, BrowserWindow } = require('electron');

const root = path.join(__dirname, '..', '..');
const WIDTH = 1920;
const HEIGHT = 1080;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Runs `body` as an async function in the page, with every renderer module export as a page global (renderer-scope.js).
function ev(win, body) {
    return win.webContents.executeJavaScript(`(async () => { ${RENDERER_SCOPE}\n${body} })()`);
}

async function waitFor(win, cond, timeoutMs = 8000) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
        if (await ev(win, `return !!(${cond});`)) return;
        await sleep(50);
    }
    throw new Error(`timed out waiting for: ${cond}`);
}

// Every animation (overlay entry, …) has finished and the visible images have loaded.
async function settle(win) {
    await ev(win, `
        const end = Date.now() + 4000;
        await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
        const running = () => document.getAnimations().filter((a) => a.playState === 'running' && isFinite(a.effect?.getTiming().iterations));
        while (running().length && Date.now() < end) {
            await Promise.race([Promise.all(running().map((a) => a.finished.catch(() => {}))), new Promise((res) => setTimeout(res, 250))]);
        }
        await Promise.all([...document.images].filter((i) => i.src && !i.complete)
            .map((i) => new Promise((res) => { i.onload = i.onerror = res; setTimeout(res, 2000); })));
        return 0;`);
    await sleep(150);
}

function createWindow() {
    const win = new BrowserWindow({
        show: false, width: WIDTH, height: HEIGHT, frame: false, useContentSize: true, enableLargerThanScreen: true,
        webPreferences: {
            offscreen: true, contextIsolation: false, sandbox: false, nodeIntegration: false,
            preload: path.join(__dirname, 'user-guide-preload.js'),
        },
    });
    win.webContents.setFrameRate(30);
    // The headless "screen" is 0×0: the constructor size does not apply (empty capturePage) —
    // setContentSize works around it (see the viewport check in test/e2e/harness.js).
    win.setContentSize(WIDTH, HEIGHT);
    return win;
}

// A clean page: reloaded, without the startup logo animation, the home screen rendered. `prefs` override the sample preference values
// for this load (user-guide-preload.js reads them from the query string).
async function fresh(win, prefs = {}) {
    await win.loadFile(path.join(root, 'index.html'), { query: { prefs: JSON.stringify(prefs) } });
    await ev(win, `document.getElementById('bootSplash')?.remove(); return 0;`); // the startup logo animation would cover the scene
    await waitFor(win, `typeof homeView !== 'undefined' && homeView && launchers.length > 0 && document.querySelectorAll('#sbMenu .sb-item').length >= 5`);
    const vp = await ev(win, `return [innerWidth, innerHeight];`);
    if (vp[0] !== WIDTH || vp[1] !== HEIGHT) throw new Error(`the viewport is ${vp.join('×')}, not ${WIDTH}×${HEIGHT}`);
    await settle(win);
}

async function openPanel(win, source) {
    await ev(win, `setGamesPanelMemory(null); openGamesPanel(${source ? JSON.stringify(source) : ''}); return 0;`);
    await waitFor(win, `gamesPanel.isOpen() && gamesPanelVisibleRows.length > 0`);
}

// The renderer errors since the last call (the preload collects them), each prefixed with `label`.
async function takeErrors(win, label) {
    const errs = await ev(win, `return __shots.errors.splice(0);`);
    return errs.map((e) => `${label}: ${e}`);
}

// Runs `main(win)` once Electron is ready; exits 1 on a throw.
function runMaker(main) {
    app.on('window-all-closed', () => {});
    app.whenReady().then(() => main(createWindow())).catch((err) => {
        process.stdout.write(`${err.stack || err}\n`);
        app.exit(1);
    });
}

module.exports = { root, WIDTH, HEIGHT, sleep, ev, waitFor, settle, fresh, openPanel, takeErrors, runMaker };
