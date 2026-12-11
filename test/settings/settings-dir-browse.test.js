'use strict';

// renderer/settings/settings-dir-browse.js — the shared folder browser's listing is one request: it counts as open while it is out (only
// ○ acts), and an answer superseded by a newer listing / reset() / close() is dropped.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer, stubLauncher } = require('../helpers/renderer-env.js');

const { createDirBrowser } = requireRenderer('settings/settings-dir-browse.js');
const { BTN } = requireRenderer('controller/controller-edge.js');

const pad = (...keys) => ({ buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: keys.includes(i), value: 0 })), axes: [0, 0, 0, 0] });
const flush = () => new Promise((r) => setImmediate(r));
const $ = (id) => globalThis.document.getElementById(id);

// browseDir answers held back: `answer(path)` releases the listing of that path.
function heldBrowse() {
    const waiting = new Map();
    globalThis.launcher = stubLauncher({ browseDir: (p) => new Promise((res) => { waiting.set(p, res); }) });
    return (p) => waiting.get(p)({ ok: true, path: p, parent: '/', dirs: [{ name: 'sub', path: `${p}/sub` }] });
}

function makeBrowser() {
    const closed = [];
    const browser = createDirBrowser({ viewId: 'x', isActive: () => true, scroll: () => {}, onPick: () => {}, onClose: (gp) => closed.push(gp) });
    return { browser, closed };
}

test('the first listing still out — the browser is open; reset() drops its late answer', async () => {
    const answer = heldBrowse();
    const { browser } = makeBrowser();
    browser.open('/nas');
    assert.equal(browser.isOpen(), true);
    browser.reset();
    $('settingsContent').innerHTML = 'the caller';
    answer('/nas');
    await flush();
    assert.equal(browser.isOpen(), false);
    assert.equal($('settingsContent').innerHTML, 'the caller');
});

test('two listings out — the later request wins, whatever order they answer in', async () => {
    const answer = heldBrowse();
    const { browser } = makeBrowser();
    browser.open('/nas');
    browser.open('/home/u/Games');
    answer('/home/u/Games');
    await flush();
    answer('/nas');
    await flush();
    assert.equal($('settingsPanelTitle').textContent, '/home/u/Games');
});

test('while a listing is out — rows do not move, a held ○ is inert, a fresh ○ cancels and the late answer stays dropped', async () => {
    const answer = heldBrowse();
    const { browser, closed } = makeBrowser();
    browser.open('/nas');
    browser.handle(pad(BTN.circle)); // the ○ that came back to it is still held
    browser.handle(pad(BTN.down));
    assert.equal(browser.isOpen(), true);
    assert.equal(closed.length, 0);
    browser.handle(pad());
    browser.handle(pad(BTN.circle));
    assert.equal(closed.length, 1);
    assert.equal(browser.isOpen(), false);
    answer('/nas');
    await flush();
    assert.equal(browser.isOpen(), false);
});

test('a subfolder listing out — the old rows stay hidden under the loader (▼ draws nothing)', async () => {
    const answer = heldBrowse();
    const { browser } = makeBrowser();
    browser.open('/a');
    answer('/a');
    await flush();
    browser.handle(pad());
    browser.handle(pad(BTN.down));
    browser.handle(pad());
    browser.handle(pad(BTN.down)); // onto "sub"
    browser.handle(pad());
    browser.handle(pad(BTN.cross)); // into /a/sub — out
    const loader = $('settingsContent').innerHTML;
    browser.handle(pad());
    browser.handle(pad(BTN.up));
    browser.render();
    assert.equal($('settingsContent').innerHTML, loader);
    answer('/a/sub');
    await flush();
    assert.equal($('settingsPanelTitle').textContent, '/a/sub');
});
