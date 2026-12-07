'use strict';

// IPC channel consistency: every channel the preload uses is also handled by main
// (and vice versa, for the notifications). Based on source text (the preload cannot be
// required under node because of contextBridge). This catches typo'd channel names.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { listJsFiles } = require('../helpers/fs.js');

const root = path.join(__dirname, '..', '..');
const mainSrc = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
// Part of the main-side `sendToRenderer` calls live in the lib/ modules (main passes them the
// guarded `sendToRenderer` via DI: launch-controller, *-ipc.js, system-power, running-poll, recent-covers
// …) — EVERY `lib/**/*.js` that calls `sendToRenderer(` goes into the channel scan. Recursive
// discovery, NOT a manual list: a manual list once silently missed two sending modules
// (recent-covers, recent-games-merge).
const libDir = path.join(root, 'lib');
const senderSrcs = listJsFiles(libDir)
    .map((rel) => fs.readFileSync(path.join(libDir, rel), 'utf8'))
    .filter((src) => src.includes('sendToRenderer('));
const mainSideSrc = [mainSrc, ...senderSrcs].join('\n');
const preloadSrc = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');

const matchAll = (src, re) => [...src.matchAll(re)].map((m) => m[1]);
const uniq = (xs) => [...new Set(xs)];

// Main-side registration: every `lib/**/*.js` that registers by itself — the `register*Ipc({ ipcMain, … })`
// functions of `lib/ipc/<domain>-ipc.js` (main.js only calls them). The channel name is a
// verbatim literal at the call site, so the regex sees it. Recursive discovery, not a manual list.
const registrarSrcs = listJsFiles(libDir)
    .map((rel) => fs.readFileSync(path.join(libDir, rel), 'utf8'))
    .filter((src) => src.includes('ipcMain.'));
const registerSideSrc = [mainSrc, ...registrarSrcs].join('\n');
const mainHandlers = uniq(matchAll(registerSideSrc, /ipcMain\.(?:on|handle)\(\s*['"]([^'"]+)['"]/g));
const mainSends = uniq(matchAll(mainSideSrc, /sendToRenderer\(\s*['"]([^'"]+)['"]/g));

// preload.js — the channel is a literal in the method (`ipcRenderer.invoke('get-launchers')`); there is no separate name map.
const preloadCalls = [...preloadSrc.matchAll(/ipcRenderer\.(invoke|sendSync|send|on)\(\s*([^,)\s]+)/g)]
    .map((m) => ({ kind: m[1], arg: m[2] }));
const literal = (arg) => (/^'[^']+'$/.test(arg) ? arg.slice(1, -1) : null);
const preloadInvokeSend = uniq(preloadCalls.filter((c) => c.kind !== 'on').map((c) => literal(c.arg)));
const preloadOn = uniq(preloadCalls.filter((c) => c.kind === 'on').map((c) => literal(c.arg)));

test('the preload passes every channel as a single-quoted literal (the regexes below and the main side rely on it)', () => {
    assert.ok(preloadCalls.length > 100, 'the ipcRenderer calls of the preload were not found');
    const bad = preloadCalls.filter((c) => !literal(c.arg)).map((c) => `${c.kind}(${c.arg}`);
    assert.deepEqual(bad, [], 'write the channel name literally into the call');
});

test('every channel appears in exactly one preload call', () => {
    const all = preloadCalls.map((c) => literal(c.arg));
    const dup = uniq(all.filter((ch, i) => all.indexOf(ch) !== i));
    assert.deepEqual(dup, [], `channels used by more than one preload method: ${dup.join(', ')}`);
});

test('main handles every preload invoke/send channel (ipcMain.on/handle)', () => {
    for (const ch of preloadInvokeSend) {
        assert.ok(mainHandlers.includes(ch), `preload sends/invokes '${ch}', but no lib/ipc module registers an ipcMain.on/handle for it`);
    }
});

test('every preload on() feedback is sent by main (sendToRenderer)', () => {
    for (const ch of preloadOn) {
        assert.ok(mainSends.includes(ch), `preload listens to '${ch}', but main never sends it with sendToRenderer`);
    }
});

test('the preload listens to every sendToRenderer channel of main', () => {
    const listened = new Set(preloadOn);
    for (const ch of mainSends) {
        assert.ok(listened.has(ch), `main sendToRenderer('${ch}'), but the preload exposes no on() for it`);
    }
});

// main.js is the composition root: the channel is registered in the domain module.
test('main.js does not register IPC channels directly; every channel is registered exactly once', () => {
    const code = mainSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    assert.doesNotMatch(code, /ipcMain\.(on|handle)\(/, 'a new channel goes into the register*Ipc of lib/ipc/<domain>-ipc.js');
    const all = matchAll(registerSideSrc, /ipcMain\.(?:on|handle)\(\s*['"]([^'"]+)['"]/g);
    const dup = all.filter((ch, i) => all.indexOf(ch) !== i);
    assert.deepEqual(dup, [], `channels registered more than once: ${dup.join(', ')}`);
});
