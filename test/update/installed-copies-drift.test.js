'use strict';

// lib/update/installed-copies-drift.js — the comparison of install.sh's copies with the repo (pure).

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    INSTALLED_COPIES, UNIT_REPO_TOKEN, renderTemplate, effectiveText, compareInstalledCopy, installedCopiesState, fixCommand,
    installedCopyFixes,
} = require('../../lib/update/installed-copies-drift.js');

const copy = (id) => INSTALLED_COPIES.find((c) => c.id === id);
const REPO = '/home/u/gaming-launcher';
const ALIAS = '/home/u/launchers-launcher';

const UNIT = [
    '# A comment that mentions %h/launchers-launcher',
    '[Service]',
    'Environment=LAUNCHERS_LAUNCHER_DIR=%h/launchers-launcher',
    'ExecStart=/usr/local/bin/launchers-launcher-watcher.sh',
    '',
].join('\n');
const DESKTOP = '[Desktop Entry]\nExec=@REPO@/bin/launchers-launcher-show.sh\nIcon=@REPO@/assets/logo/logo.svg\n';

test('renderTemplate — a literal, global replace (install.sh sed `s|…|…|g`)', () => {
    assert.equal(renderTemplate('a %h/launchers-launcher b %h/launchers-launcher', UNIT_REPO_TOKEN, REPO),
        `a ${REPO} b ${REPO}`);
});

test('effectiveText — comment and blank lines out, trailing whitespace trimmed, CRLF tolerated', () => {
    assert.equal(effectiveText('# c\n\n[Unit]  \r\n; c2\nA=1\n', /^\s*[#;]/), '[Unit]\nA=1');
});

test('the watcher script is a verbatim cp: byte for byte, a comment counts too', () => {
    const c = copy('watcher-script');
    const template = '#!/bin/bash\nlog "started"\n';
    const base = { template, repoPaths: [REPO], defaultIsRepo: false };
    assert.equal(compareInstalledCopy(c, { ...base, installed: template }), 'same');
    assert.equal(compareInstalledCopy(c, { ...base, installed: '#!/bin/bash\nlog "started (old)"\n' }), 'differs');
    assert.equal(compareInstalledCopy(c, { ...base, installed: '#!/bin/bash\n# new comment\nlog "started"\n' }), 'differs');
});

test('a unit is compared rendered with the repo path, without its comments', () => {
    const c = copy('watcher-unit');
    const rendered = renderTemplate(UNIT, UNIT_REPO_TOKEN, REPO);
    const base = { template: UNIT, repoPaths: [REPO], defaultIsRepo: false };
    assert.equal(compareInstalledCopy(c, { ...base, installed: rendered }), 'same');
    // an older comment text is no drift
    assert.equal(compareInstalledCopy(c, { ...base, installed: rendered.replace('# A comment', '# An older comment') }), 'same');
    // a missing line is (the unit of this machine before the LAUNCHERS_LAUNCHER_DIR line)
    assert.equal(compareInstalledCopy(c, { ...base, installed: rendered.replace(/^Environment=.*\n/m, '') }), 'differs');
    // pointing at another folder is too
    assert.equal(compareInstalledCopy(c, { ...base, installed: renderTemplate(UNIT, UNIT_REPO_TOKEN, '/old/place') }), 'differs');
});

test('an unrendered (hand-copied) unit is right only when ~/launchers-launcher is the repo — systemd expands %h itself', () => {
    const c = copy('bt-trigger-unit');
    const base = { template: UNIT, installed: UNIT, repoPaths: [REPO] };
    assert.equal(compareInstalledCopy(c, { ...base, defaultIsRepo: true }), 'same');
    assert.equal(compareInstalledCopy(c, { ...base, defaultIsRepo: false }), 'differs');
});

test('the desktop entry: any spelling of the repo folder (real path, the ~/launchers-launcher symlink); never unrendered', () => {
    const c = copy('desktop-entry');
    const base = { template: DESKTOP, repoPaths: [REPO, ALIAS], defaultIsRepo: true };
    assert.equal(compareInstalledCopy(c, { ...base, installed: renderTemplate(DESKTOP, '@REPO@', ALIAS) }), 'same');
    assert.equal(compareInstalledCopy(c, { ...base, installed: renderTemplate(DESKTOP, '@REPO@', REPO) }), 'same');
    assert.equal(compareInstalledCopy(c, { ...base, installed: DESKTOP }), 'differs');
});

test('missing installed file → missing; missing repo source → unknown', () => {
    const c = copy('watcher-unit');
    assert.equal(compareInstalledCopy(c, { template: UNIT, installed: null, repoPaths: [REPO], defaultIsRepo: false }), 'missing');
    assert.equal(compareInstalledCopy(c, { template: null, installed: UNIT, repoPaths: [REPO], defaultIsRepo: false }), 'unknown');
});

test('installedCopiesState — differs wins; unknown next; all missing = not installed (neutral); a missing one among present is fine', () => {
    const s = (...statuses) => installedCopiesState(statuses.map((status) => ({ status })));
    assert.equal(s('same', 'differs', 'missing', 'unknown'), 'differs');
    assert.equal(s('same', 'unknown'), 'unknown');
    assert.equal(s('missing', 'missing', 'missing', 'missing'), 'not-installed');
    assert.equal(s('missing', 'missing', 'missing', 'same'), 'up-to-date', 'a fresh install without auto-start: only the menu icon');
    assert.equal(s('same', 'same', 'same', 'same'), 'up-to-date');
});

test('fixCommand — the watcher by hand with sudo, the rendered ones via install.sh; home-relative, quoted when needed', () => {
    const home = '/home/u';
    assert.equal(fixCommand(copy('watcher-script'), { repoDir: REPO, home }),
        'sudo cp ~/gaming-launcher/bin/launchers-launcher-watcher.sh /usr/local/bin/');
    assert.equal(fixCommand(copy('desktop-entry'), { repoDir: REPO, home }), '~/gaming-launcher/install.sh');
    assert.equal(fixCommand(copy('watcher-unit'), { repoDir: '/opt/ll', home }), '/opt/ll/install.sh');
    assert.equal(fixCommand(copy('watcher-unit'), { repoDir: "/home/u/my game's", home }), `'/home/u/my game'\\''s/install.sh'`);
});

test('installedCopyFixes — only the differing ones, grouped by command, in table order', () => {
    const copies = [
        { id: 'watcher-script', status: 'same' },
        { id: 'watcher-unit', status: 'differs' },
        { id: 'bt-trigger-unit', status: 'missing' },
        { id: 'desktop-entry', status: 'differs' },
    ];
    assert.deepEqual(installedCopyFixes(copies, { repoDir: REPO, home: '/home/u' }),
        [{ ids: ['watcher-unit', 'desktop-entry'], cmd: '~/gaming-launcher/install.sh' }]);
    assert.deepEqual(installedCopyFixes([{ id: 'watcher-script', status: 'differs' }, { id: 'nope', status: 'differs' }],
        { repoDir: REPO, home: '/home/u' }),
    [{ ids: ['watcher-script'], cmd: 'sudo cp ~/gaming-launcher/bin/launchers-launcher-watcher.sh /usr/local/bin/' }]);
});

test('the table: unique ids; every source exists in the repo', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const root = path.join(__dirname, '..', '..');
    assert.equal(new Set(INSTALLED_COPIES.map((c) => c.id)).size, INSTALLED_COPIES.length);
    for (const c of INSTALLED_COPIES) assert.ok(fs.existsSync(path.join(root, c.source)), c.source);
});
