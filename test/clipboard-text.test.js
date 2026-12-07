'use strict';

// lib/clipboard-text.js — the clipboard write that reads itself back (Wayland: wl-copy first; Electron as the fallback). The tests never
// touch the real clipboard: `copy`/`paste` are fakes, and `wlCopy` runs against a missing binary only.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createClipboardWriter, sameClipText, wlCopy } = require('../lib/clipboard-text.js');

/** A fake system clipboard + an Electron clipboard that may be dropped by the compositor (`electronDropped`). */
function setup({ wayland = true, wlCopyWorks = true, wlPasteExists = true, electronDropped = false } = {}) {
    const sys = { text: 'old' };
    const calls = [];
    const clipboard = {
        writeText: (t) => { calls.push('electron'); if (!electronDropped) sys.text = t; },
        readText: () => sys.text,
    };
    const writer = createClipboardWriter({
        clipboard,
        isWayland: () => wayland,
        copy: async (t) => { calls.push('wl-copy'); if (!wlCopyWorks) return false; sys.text = t; return true; },
        paste: async () => { calls.push('wl-paste'); return wlPasteExists ? sys.text : null; },
    });
    return { writer, sys, calls };
}

test('Wayland: wl-copy, read back with wl-paste — Electron not touched', async () => {
    const { writer, sys, calls } = setup();
    assert.deepEqual(await writer.writeText('line %command%'), { ok: true, via: 'wl-copy' });
    assert.equal(sys.text, 'line %command%');
    assert.deepEqual(calls, ['wl-copy', 'wl-paste']);
});

test('Wayland without wl-copy: Electron writes; a dropped request reads back as the old text → not ok', async () => {
    assert.deepEqual(await setup({ wlCopyWorks: false }).writer.writeText('x'), { ok: true, via: 'electron' });
    const dropped = setup({ wlCopyWorks: false, electronDropped: true });
    assert.deepEqual(await dropped.writer.writeText('x'), { ok: false, via: 'electron' });
    assert.equal(dropped.sys.text, 'old');
    // no wl-paste either: Electron's own read-back decides
    assert.deepEqual(await setup({ wlCopyWorks: false, wlPasteExists: false }).writer.writeText('x'), { ok: true, via: 'electron' });
});

test('X11: Electron only, its read-back', async () => {
    const { writer, calls } = setup({ wayland: false });
    assert.deepEqual(await writer.writeText('x'), { ok: true, via: 'electron' });
    assert.deepEqual(calls, ['electron']);
});

test('sameClipText ignores one trailing newline', () => {
    assert.equal(sameClipText('a\n', 'a'), true);
    assert.equal(sameClipText('a', 'b'), false);
    assert.equal(sameClipText(null, ''), true);
});

test('wlCopy with no wl-copy on the PATH resolves false (no throw)', async () => {
    assert.equal(await wlCopy('x', { PATH: '/nonexistent' }), false);
});

test('wlCopy — a wl-copy that hangs is killed at the timeout (not left behind), resolves false', async () => {
    const fs = require('fs');
    const path = require('path');
    const { tmpDir } = require('./helpers/fs.js');
    const bin = tmpDir('gl-wlcopy-');
    const pidFile = path.join(bin, 'pid');
    fs.writeFileSync(path.join(bin, 'wl-copy'), `#!/bin/sh\necho $$ > '${pidFile}'\nexec sleep 30\n`, { mode: 0o755 });
    assert.equal(await wlCopy('x', { PATH: `${bin}:/usr/bin:/bin` }, 300), false);
    const pid = Number(fs.readFileSync(pidFile, 'utf8'));
    await new Promise((r) => setTimeout(r, 50));
    assert.throws(() => process.kill(pid, 0), /ESRCH/, 'the hung wl-copy is gone');
});
