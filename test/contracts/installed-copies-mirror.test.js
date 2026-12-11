'use strict';

// install.sh ↔ `INSTALLED_COPIES` of lib/update/installed-copies-drift.js: the Diagnostics "Installed copies" row compares the same files
// install.sh copies, at the same destinations, rendered the same way. A new copy in install.sh (or a changed destination / sed) without
// the table row would drift silently again.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { INSTALLED_COPIES, UNIT_REPO_TOKEN, DESKTOP_REPO_TOKEN } = require('../../lib/update/installed-copies-drift.js');

const src = fs.readFileSync(path.join(__dirname, '..', '..', 'install.sh'), 'utf8');
const copy = (id) => INSTALLED_COPIES.find((c) => c.id === id);
const HOME = '/home/u';

test('the watcher: a verbatim cp to WATCHER_DEST', () => {
    const dest = /^WATCHER_DEST="([^"]+)"$/m.exec(src);
    assert.ok(dest, 'WATCHER_DEST not found in install.sh');
    assert.equal(copy('watcher-script').dest(HOME), dest[1]);
    assert.match(src, /cp "\$REPO_DIR\/bin\/launchers-launcher-watcher\.sh" "\$WATCHER_DEST"/);
    assert.equal(copy('watcher-script').source, 'bin/launchers-launcher-watcher.sh');
    assert.equal(copy('watcher-script').token, null);
});

test('the units: install_unit() renders systemd/<unit> into SYSTEMD_USER_DIR with the template token', () => {
    const dir = /^SYSTEMD_USER_DIR="\$HOME\/([^"]+)"$/m.exec(src);
    assert.ok(dir, 'SYSTEMD_USER_DIR not found in install.sh');
    assert.ok(src.includes(`sed "s|${UNIT_REPO_TOKEN}|$REPO_DIR|g" "$src" > "$dest"`), 'install_unit() sed changed');
    const installed = [...src.matchAll(/^\s*install_unit (\S+)$/gm)].map((m) => m[1]).sort();
    const rows = INSTALLED_COPIES.filter((c) => c.token === UNIT_REPO_TOKEN);
    assert.deepEqual(rows.map((c) => path.basename(c.source)).sort(), installed);
    for (const c of rows) {
        assert.equal(c.source, `systemd/${path.basename(c.source)}`);
        assert.equal(c.dest(HOME), path.join(HOME, dir[1], path.basename(c.source)));
    }
});

test('the desktop entry: DESKTOP_SRC rendered with @REPO@ into DESKTOP_DEST', () => {
    const s = /^DESKTOP_SRC="\$REPO_DIR\/([^"]+)"$/m.exec(src);
    const d = /^DESKTOP_DEST="\$HOME\/([^"]+)"$/m.exec(src);
    assert.ok(s && d, 'DESKTOP_SRC / DESKTOP_DEST not found in install.sh');
    const c = copy('desktop-entry');
    assert.equal(c.source, s[1]);
    assert.equal(c.dest(HOME), path.join(HOME, d[1]));
    assert.equal(c.token, DESKTOP_REPO_TOKEN);
    assert.ok(src.includes(`sed "s|${DESKTOP_REPO_TOKEN}|$REPO_DIR|g" "$DESKTOP_SRC" > "$DESKTOP_DEST"`), 'setup_desktop_entry() sed changed');
});
