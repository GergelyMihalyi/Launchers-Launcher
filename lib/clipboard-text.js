// @ts-check
'use strict';

// Puts a text on the system clipboard and says whether it really got there (read back). Electron's `clipboard.writeText` is not enough
// on Wayland: a client may only set the selection with the serial of a recent keyboard / pointer event of its own, and the kiosk window
// is driven by a gamepad (no Wayland input event) — the compositor silently drops the request, the old clipboard stays (machine-verified,
// KDE Plasma 6, 2026-12-03). `wl-copy` (wl-clipboard) uses the data-control protocol, which needs no serial: on a Wayland session it goes
// first, `wl-paste` reads it back; without it (or on X11) Electron writes, and the read-back says whether it worked.

const { spawn } = require('child_process');
const { execFileAsync, sessionEnv } = require('./exec.js');
const { pickOzonePlatform } = require('./startup/ozone-platform.js');
const { CLIPBOARD_TIMEOUT_MS } = require('./timings.js');

/** `wl-paste -n` drops the trailing newline it would add; a text that ends in one is compared without it. @param {unknown} a @param {unknown} b */
function sameClipText(a, b) {
    const norm = (/** @type {unknown} */ s) => String(s || '').replace(/\r?\n$/, '');
    return norm(a) === norm(b);
}

/**
 * `wl-copy` with the text on stdin. It forks a server that keeps the clipboard (also after the launcher quits) and the parent exits:
 * stdout/stderr are ignored, or the forked server would keep our pipes open. Resolves `true` on exit 0, `false` otherwise (ENOENT too).
 * @param {string} text @param {NodeJS.ProcessEnv} env @param {number} [timeoutMs] (tests shorten it)
 */
function wlCopy(text, env, timeoutMs = CLIPBOARD_TIMEOUT_MS) {
    return new Promise((resolve) => {
        let done = false;
        /** @type {import('child_process').ChildProcess | null} */
        let child = null;
        const finish = (/** @type {boolean} */ ok) => { if (!done) { done = true; clearTimeout(timer); resolve(ok); } };
        // A hung `wl-copy` (no compositor answer) is killed, not left behind — only the parent: the forked server is not ours to stop.
        const timer = setTimeout(() => {
            if (child && child.exitCode === null) { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
            finish(false);
        }, timeoutMs);
        try {
            child = spawn('wl-copy', ['--type', 'text/plain;charset=utf-8'], { env, stdio: ['pipe', 'ignore', 'ignore'] });
        } catch {
            finish(false);
            return;
        }
        child.on('error', () => finish(false));
        child.on('exit', (code) => finish(code === 0));
        if (child.stdin) {
            child.stdin.on('error', () => {}); // EPIPE when wl-copy is missing / died
            child.stdin.end(text);
        }
    });
}

/** The clipboard text via `wl-paste -n`, or `null` (missing / failed / empty clipboard). @param {NodeJS.ProcessEnv} env */
async function wlPaste(env) {
    try {
        const { stdout } = await execFileAsync('wl-paste', ['-n', '--type', 'text'], { env, timeout: CLIPBOARD_TIMEOUT_MS });
        return String(stdout);
    } catch {
        return null;
    }
}

/**
 * @param {Object} deps
 * @param {{ writeText: (text: string) => void | Promise<void>, readText: () => string | Promise<string> }} deps.clipboard Electron's clipboard
 * @param {() => boolean} [deps.isWayland] for tests
 * @param {typeof wlCopy} [deps.copy] for tests
 * @param {typeof wlPaste} [deps.paste] for tests
 */
function createClipboardWriter(deps) {
    const {
        clipboard,
        isWayland = () => pickOzonePlatform().platform === 'wayland',
        copy = wlCopy, paste = wlPaste,
    } = deps;

    /**
     * `{ ok, via }` — `ok` = the clipboard reads back as `text`; `via` = `wl-copy` / `electron`.
     * @param {string} text
     * @returns {Promise<{ ok: boolean, via: 'wl-copy' | 'electron' }>}
     */
    async function writeText(text) {
        const wayland = isWayland();
        const env = sessionEnv();
        if (wayland && await copy(text, env)) {
            const back = await paste(env);
            if (back !== null && sameClipText(back, text)) return { ok: true, via: 'wl-copy' };
        }
        await clipboard.writeText(text); // a Promise since Electron 44 (W3C-like), a plain call in older / fake ones
        // Read back from outside the app when we can: Electron may answer from its own copy even when the compositor dropped it.
        let back = wayland ? await paste(env) : null;
        if (back === null) {
            try { back = String((await clipboard.readText()) || ''); } catch { back = ''; }
        }
        return { ok: sameClipText(back, text), via: 'electron' };
    }

    return { writeText };
}

module.exports = { createClipboardWriter, sameClipText, wlCopy, wlPaste };
