'use strict';

// lib/steam-env/steam-env-files.js — the wrapper's install + the per-game env files (under the temp HOME of test/helpers/setup.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir, writeFile, withTempHome } = require('../helpers/fs.js');
const files = require('../../lib/steam-env/steam-env-files.js');

const REPO = path.join(__dirname, '..', '..');

test('installWrapper — copies the repo script to the fixed path, 0755; again → current; a changed copy is replaced', () => withTempHome(() => {
    assert.equal(files.installWrapper(REPO), 'installed');
    const dest = files.wrapperPath();
    assert.match(dest, /\.local\/share\/launchers-launcher\/steam-env\.sh$/);
    assert.equal(fs.readFileSync(dest, 'utf8'), fs.readFileSync(path.join(REPO, ...files.WRAPPER_SOURCE), 'utf8'));
    assert.equal(fs.statSync(dest).mode & 0o777, 0o755);
    assert.equal(files.installWrapper(REPO), 'current');
    fs.writeFileSync(dest, 'old');
    assert.equal(files.installWrapper(REPO), 'installed');
}));

test('envFileText — sorted NAME=value lines; bad names and line breaks left out', () => {
    assert.equal(files.envFileText({ B: '2', A: 'x y', 'BAD-NAME': '1', C: 'a\nb', D: 'ok' }), 'A=x y\nB=2\nD=ok\n');
    assert.equal(files.envFileText({}), '');
    assert.equal(files.envFileText({ 'LD_PRELOAD+': '/usr/$LIB/x.so', 'A+B': '1' }), 'LD_PRELOAD+=/usr/$LIB/x.so\n'); // an append
});

test('writeGameEnv — written 0600 only when changed; empty → removed; listed; a junk appid throws', () => withTempHome(() => {
    assert.equal(files.writeGameEnv('620', { MANGOHUD: '1' }), 'written');
    const file = path.join(files.envDir(), '620.env');
    assert.equal(fs.readFileSync(file, 'utf8'), 'MANGOHUD=1\n');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(files.writeGameEnv('620', { MANGOHUD: '1' }), 'unchanged');
    assert.deepEqual(files.listGameEnvFiles(), ['620']);
    assert.equal(files.writeGameEnv('620', {}), 'removed');
    assert.equal(files.writeGameEnv('620', {}), 'unchanged');
    assert.deepEqual(files.listGameEnvFiles(), []);
    assert.throws(() => files.writeGameEnv('../x', { A: '1' }));
}));

test('the wrapper itself — exports the file\'s env (never over a set variable), skips bad lines, passes the exit code', () => {
    const dir = tmpDir('steam-env-sh-');
    const sh = path.join(dir, 'steam-env.sh');
    fs.copyFileSync(path.join(REPO, ...files.WRAPPER_SOURCE), sh);
    fs.chmodSync(sh, 0o755);
    writeFile(dir, 'steam-env/42.env', 'MANGOHUD=1\nPROTON_ENABLE_HDR=1\nBAD-NAME=1\nnoeq\nX=a b $(echo hi)\nLAST=no-newline');
    const { execFileSync, spawnSync } = require('child_process');
    const env = { PATH: process.env.PATH, SteamAppId: '42', PROTON_ENABLE_HDR: '0' };
    const out = execFileSync(sh, ['env'], { env, encoding: 'utf8' });
    const got = Object.fromEntries(out.trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
    assert.equal(got.MANGOHUD, '1');
    assert.equal(got.PROTON_ENABLE_HDR, '0'); // the user's own value wins
    assert.equal(got.X, 'a b $(echo hi)'); // never evaluated
    assert.equal(got.LAST, 'no-newline');
    assert.equal(got['BAD-NAME'], undefined);
    assert.equal(spawnSync(sh, ['sh', '-c', 'exit 3'], { env: { PATH: process.env.PATH, SteamAppId: '7' } }).status, 3); // no file
    assert.equal(spawnSync(sh, ['true'], { env: { PATH: process.env.PATH, SteamAppId: '../42' } }).status, 0); // junk appid
});

test('the wrapper — a NAME+= line appends to a : list once, `$LIB` kept literally', () => {
    const dir = tmpDir('steam-env-sh-');
    const sh = path.join(dir, 'steam-env.sh');
    fs.copyFileSync(path.join(REPO, ...files.WRAPPER_SOURCE), sh);
    fs.chmodSync(sh, 0o755);
    const shim = '/usr/$LIB/mangohud/libMangoHud_shim.so';
    writeFile(dir, 'steam-env/42.env', `LD_PRELOAD+=${shim}\nEMPTY+=\nBAD-NAME+=1\n`);
    const { execFileSync } = require('child_process');
    const run = (extra) => {
        const out = execFileSync(sh, ['env'], { env: { PATH: process.env.PATH, SteamAppId: '42', ...extra }, encoding: 'utf8' });
        return Object.fromEntries(out.trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
    };
    assert.equal(run({ LD_PRELOAD: '/s/overlay64.so:/s/overlay32.so' }).LD_PRELOAD, `/s/overlay64.so:/s/overlay32.so:${shim}`);
    assert.equal(run({}).LD_PRELOAD, shim); // nothing set before
    assert.equal(run({ LD_PRELOAD: `${shim}:/a.so` }).LD_PRELOAD, `${shim}:/a.so`); // already in it (the user's `mangohud`)
    assert.equal(run({}).EMPTY, undefined);
});
