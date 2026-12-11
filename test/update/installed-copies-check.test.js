'use strict';

// lib/update/installed-copies-check.js — the file reads around the comparison: a temp repo + a temp home (+ a temp watcher destination),
// never the machine's real /usr/local/bin or ~/.config.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir } = require('../helpers/fs.js');
const { checkInstalledCopies } = require('../../lib/update/installed-copies-check.js');

const WATCHER = '#!/bin/bash\nlog "started"\n';
const UNIT = '# unit\n[Service]\nExecStart=%h/launchers-launcher/bin/x.sh\n';
const DESKTOP = '[Desktop Entry]\nExec=@REPO@/bin/launchers-launcher-show.sh\n';

function write(file, text) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
}

// A repo with the four sources and a home; `install(…)` puts the copies where install.sh does (the watcher into a temp folder).
function fixture() {
    const repo = tmpDir('gl-copies-repo-');
    const home = tmpDir('gl-copies-home-');
    write(path.join(repo, 'bin', 'launchers-launcher-watcher.sh'), WATCHER);
    write(path.join(repo, 'systemd', 'launchers-launcher-watcher.service'), UNIT);
    write(path.join(repo, 'systemd', 'launchers-launcher-bt-trigger.service'), UNIT);
    write(path.join(repo, 'share', 'launchers-launcher.desktop'), DESKTOP);
    const watcherDest = path.join(tmpDir('gl-copies-bin-'), 'launchers-launcher-watcher.sh');
    const unitDir = path.join(home, '.config', 'systemd', 'user');
    const paths = {
        'watcher-script': watcherDest,
        'watcher-unit': path.join(unitDir, 'launchers-launcher-watcher.service'),
        'bt-trigger-unit': path.join(unitDir, 'launchers-launcher-bt-trigger.service'),
        'desktop-entry': path.join(home, '.local', 'share', 'applications', 'launchers-launcher.desktop'),
    };
    const install = (over = {}) => {
        const rendered = { ...{
            'watcher-script': WATCHER,
            'watcher-unit': UNIT.split('%h/launchers-launcher').join(repo),
            'bt-trigger-unit': UNIT.split('%h/launchers-launcher').join(repo),
            'desktop-entry': DESKTOP.split('@REPO@').join(repo),
        }, ...over };
        for (const [id, text] of Object.entries(rendered)) if (text != null) write(paths[id], text);
    };
    const check = () => checkInstalledCopies({ repoDir: repo, home, dests: { 'watcher-script': watcherDest } });
    return { repo, home, paths, install, check };
}

const statuses = (res) => Object.fromEntries(res.copies.map((c) => [c.id, c.status]));

test('nothing installed (the repo runs without install.sh) → not-installed, no fix', async () => {
    const res = await fixture().check();
    assert.equal(res.state, 'not-installed');
    assert.deepEqual(res.fixes, []);
    assert.equal(res.copies.length, 4);
});

test('a fresh install.sh run → up to date; the default destinations are under the home', async () => {
    const f = fixture();
    f.install();
    const res = await f.check();
    assert.equal(res.state, 'up-to-date');
    assert.equal(res.copies.find((c) => c.id === 'desktop-entry').path, f.paths['desktop-entry']);
});

test('without auto-start (only the menu icon) → up to date, the rest missing', async () => {
    const f = fixture();
    f.install({ 'watcher-script': null, 'watcher-unit': null, 'bt-trigger-unit': null });
    const res = await f.check();
    assert.equal(res.state, 'up-to-date');
    assert.deepEqual(statuses(res), { 'watcher-script': 'missing', 'watcher-unit': 'missing', 'bt-trigger-unit': 'missing', 'desktop-entry': 'same' });
});

test('an old watcher copy → differs, with the sudo cp command', async () => {
    const f = fixture();
    f.install({ 'watcher-script': '#!/bin/bash\nlog "started (old)"\n' });
    const res = await f.check();
    assert.equal(res.state, 'differs');
    assert.equal(statuses(res)['watcher-script'], 'differs');
    assert.deepEqual(res.fixes.map((x) => x.ids), [['watcher-script']]);
    assert.match(res.fixes[0].cmd, /^sudo cp .*\/bin\/launchers-launcher-watcher\.sh .*\/$/);
});

test('~/launchers-launcher → repo symlink: hand-copied (unrendered) units and a desktop entry naming the symlink are up to date', async () => {
    const f = fixture();
    const alias = path.join(f.home, 'launchers-launcher');
    fs.symlinkSync(f.repo, alias);
    f.install({ 'watcher-unit': UNIT, 'bt-trigger-unit': UNIT, 'desktop-entry': DESKTOP.split('@REPO@').join(alias) });
    assert.equal((await f.check()).state, 'up-to-date');
    // without the symlink the same files point nowhere
    fs.unlinkSync(alias);
    const res = await f.check();
    assert.equal(res.state, 'differs');
    assert.deepEqual(res.fixes.map((x) => x.ids), [['watcher-unit', 'bt-trigger-unit', 'desktop-entry']]);
});

test('an unreadable copy (a folder in its place) → unknown, not a crash', async () => {
    const f = fixture();
    f.install({ 'watcher-unit': null });
    fs.mkdirSync(f.paths['watcher-unit'], { recursive: true });
    const res = await f.check();
    assert.equal(statuses(res)['watcher-unit'], 'unknown');
    assert.equal(res.state, 'unknown');
});
