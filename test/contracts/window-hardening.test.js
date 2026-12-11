'use strict';

// Hardening of the kiosk window — at source level (main.js cannot be
// required in the sandbox). The test fails if:
//   - sandbox / contextIsolation / nodeIntegration: false drops out of the webPreferences of
//     `mainWindowOptions()` in `lib/window/main-window.js`;
//   - the navigation lock, the permission lock or the renderer crash guard is not wired to the window;
//   - the `ozone-platform` switch does not come from the socket-based `pickOzonePlatform()` but from
//     an env variable (XDG_SESSION_TYPE/WAYLAND_DISPLAY — the SIGSEGV lesson), the `package.json`
//     `start` does not go through `bin/start.sh` + `bin/start-plan.js` (Chromium picks the ozone platform
//     BEFORE the JS — the decision must be passed as a CLI switch),
//     or the dead `UseOzonePlatform` flag comes back.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..');
const strip = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const src = strip(fs.readFileSync(path.join(root, 'main.js'), 'utf8'));
// Window creation + the two guards are in lib/window/main-window.js; main.js section 4 builds it via lib/window/window-services.js.
const winSrc = strip(fs.readFileSync(path.join(root, 'lib', 'window', 'main-window.js'), 'utf8'));
const winServicesSrc = strip(fs.readFileSync(path.join(root, 'lib', 'window', 'window-services.js'), 'utf8'));

function bodyOf(text, signature) {
    const start = text.indexOf(signature);
    assert.ok(start >= 0, `${signature} not found`);
    const end = text.indexOf('\n}\n', start);
    return text.slice(start, end);
}

test('mainWindowOptions — webPreferences: sandbox, contextIsolation, nodeIntegration: false, spellcheck: false', () => {
    const body = bodyOf(winSrc, 'function mainWindowOptions(');
    assert.match(body, /sandbox:\s*true/);
    assert.match(body, /contextIsolation:\s*true/);
    assert.match(body, /nodeIntegration:\s*false/);
    assert.match(body, /spellcheck:\s*false/);
});

test('createMainWindow — the hardened options, navigation + permission lock and renderer-crash guard are wired in; main.js calls it', () => {
    const body = bodyOf(winSrc, 'function createMainWindow(');
    assert.match(body, /new BrowserWindow\(mainWindowOptions\(/);
    assert.match(body, /guardNavigation\(win\.webContents/);
    assert.match(body, /watchRendererCrashes\(win\.webContents/);
    assert.match(body, /denyPermissions\(win\.webContents\.session/);
    assert.match(bodyOf(winSrc, 'function denyPermissions('), /callback\(false\)[\s\S]*setPermissionCheckHandler\(\(\) => false\)/);
    assert.match(winSrc, /setWindowOpenHandler\(/);
    assert.match(winSrc, /'will-navigate'/);
    assert.match(winSrc, /'render-process-gone'/);
    assert.match(bodyOf(winServicesSrc, 'function createWindow()'), /createMainWindow\(/);
    assert.match(winServicesSrc, /app\.on\('child-process-gone'/);
    assert.match(src, /createWindowServices\(/);
    assert.match(src, /mainWindow = createWindow\(\)/);
});

test('ozone-platform from the socket-based pickOzonePlatform(); no env-based decision; the CLI switch is given by bin/start.sh', () => {
    // main.js section 1 → lib/startup/early-switches.js
    const early = fs.readFileSync(path.join(root, 'lib', 'startup', 'early-switches.js'), 'utf8');
    assert.match(src, /applyEarlySwitches\(/);
    assert.match(early, /const ozone = pickOzonePlatform\(\)/);
    assert.match(early, /appendSwitch\('ozone-platform', ozone\.platform\)/);
    for (const s of [src, early]) {
        assert.doesNotMatch(s, /process\.env\.(XDG_SESSION_TYPE|WAYLAND_DISPLAY)/,
            'the platform must not be decided from an env variable (the watcher env may be empty)');
        assert.doesNotMatch(s, /UseOzonePlatform/);
    }
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.doesNotMatch(pkg.scripts.start, /ozone-platform/, 'the decision is in pickOzonePlatform(), in one place');
    assert.equal(pkg.scripts.start, 'bash bin/start.sh');
    const plan = fs.readFileSync(path.join(root, 'bin', 'start-plan.js'), 'utf8');
    assert.match(plan, /pickOzonePlatform\(\)/);
    const starter = fs.readFileSync(path.join(root, 'bin', 'start.sh'), 'utf8');
    assert.match(starter, /exec "\$electron" "--ozone-platform=\$ozone"/);
});
