// @ts-check
'use strict';

// The files the Steam env wrapper reads: the wrapper itself (the repo's `bin/launchers-launcher-steam-env.sh` copied to a FIXED path,
// `~/.local/share/launchers-launcher/steam-env.sh` — the Steam launch options point there, so they survive a moved repo) and the
// per-game env files next to it (`steam-env/<appid>.env`, `NAME=value` lines, `0600`). The launcher never deletes the wrapper: a game
// whose launch option names it would not start without it. Background: docs/dev/proton.md#steam-games

const fs = require('fs');
const path = require('path');
const { writeFileAtomic } = require('../fs-atomic.js');
const { dataHome } = require('../xdg.js');
const { WRAPPER_FILE } = require('./steam-launch-option.js');

const WRAPPER_SOURCE = ['bin', 'launchers-launcher-steam-env.sh'];
// `NAME+` = an append to a `:` list (the wrapper adds the value to what is set, once) — MangoHud's OpenGL shim to Steam's `LD_PRELOAD`.
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}\+?$/;
const APPID = /^\d{1,12}$/;

function steamEnvHome() {
    return path.join(dataHome(), 'launchers-launcher');
}

/** Where the wrapper is installed (the path the Steam launch option names). */
function wrapperPath() {
    return path.join(steamEnvHome(), WRAPPER_FILE);
}

function envDir() {
    return path.join(steamEnvHome(), 'steam-env');
}

/** @param {string} file */
function readOrNull(file) {
    try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

/**
 * Copies the repo's wrapper to its fixed path when missing or different (a self-update can change it). `0755`.
 * @param {string} repoRoot @returns {'installed'|'current'}
 */
function installWrapper(repoRoot) {
    const source = fs.readFileSync(path.join(repoRoot, ...WRAPPER_SOURCE), 'utf8');
    const dest = wrapperPath();
    if (readOrNull(dest) === source) {
        fs.chmodSync(dest, 0o755);
        return 'current';
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    writeFileAtomic(dest, source, { mode: 0o755 });
    fs.chmodSync(dest, 0o755); // the mode of the create is filtered by the umask
    return 'installed';
}

/**
 * An env map → the file's text: one `NAME=value` (or `NAME+=value`, an append) per line, sorted; an invalid name or a value with a line break / NUL is left out. Pure.
 * @param {Record<string, string>} env
 */
function envFileText(env) {
    return Object.keys(env || {}).sort()
        .filter((k) => ENV_NAME.test(k) && typeof env[k] === 'string' && !/[\r\n\0]/.test(env[k]))
        .map((k) => `${k}=${env[k]}\n`).join('');
}

/**
 * Writes (or with nothing to set, removes) a game's env file — only when it changed.
 * @param {string} appid @param {Record<string, string>} env @returns {'written'|'removed'|'unchanged'}
 */
function writeGameEnv(appid, env) {
    if (!APPID.test(String(appid))) throw new Error(`invalid Steam appid: ${String(appid).slice(0, 20)}`);
    const file = path.join(envDir(), `${appid}.env`);
    const text = envFileText(env);
    const cur = readOrNull(file);
    if (!text) {
        if (cur === null) return 'unchanged';
        fs.rmSync(file, { force: true });
        return 'removed';
    }
    if (cur === text) return 'unchanged';
    fs.mkdirSync(envDir(), { recursive: true, mode: 0o700 });
    writeFileAtomic(file, text, { mode: 0o600 });
    return 'written';
}

/** The appids that have an env file. */
function listGameEnvFiles() {
    try {
        return fs.readdirSync(envDir()).filter((n) => /^\d{1,12}\.env$/.test(n)).map((n) => n.slice(0, -4));
    } catch {
        return [];
    }
}

module.exports = { wrapperPath, envDir, installWrapper, envFileText, writeGameEnv, listGameEnvFiles, WRAPPER_SOURCE };
