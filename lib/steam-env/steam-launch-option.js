// @ts-check
'use strict';

// The Steam launch option of the env wrapper (`<wrapper> %command%`), pure: is it in a game's launch option, the launch option with it
// added (the user's own text kept), and the env the user's own launch option already sets (it wins over ours — the wrapper never
// overrides a set variable). Steam runs the launch option with `/bin/sh -c`, `%command%` replaced by the game's command line.
// Background: docs/dev/proton.md#steam-games

const { splitWords } = require('../launch/launch-options.js');

const COMMAND_TOKEN = '%command%';
/** The wrapper's file name — the detection matches it in any form of the path (`~/…`, `$HOME/…`, quoted). */
const WRAPPER_FILE = 'steam-env.sh';
const WRAPPER_MATCH = /launchers-launcher\/steam-env\.sh(?![\w.-])/;
const ENV_ASSIGN = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s;

/** A path as one `/bin/sh` word: bare when it is plain, else single-quoted. Pure. @param {string} p */
function shellWord(p) {
    return /^[A-Za-z0-9_/.+@:-]+$/.test(p) ? p : `'${p.replace(/'/g, `'\\''`)}'`;
}

/** Does a launch option run the wrapper? Pure. @param {unknown} text */
function launchOptionHasWrapper(text) {
    return typeof text === 'string' && WRAPPER_MATCH.test(text);
}

/**
 * The launch option with the wrapper in front of `%command%` (right before it, so the user's own env assignments and wrappers such as
 * `mangohud` / `gamemoderun` stay where they are). Without `%command%` the old form's text is the game's arguments: Steam appends it
 * to the command. Already there → unchanged. Pure.
 * @param {unknown} text the current launch option ('' = none) @param {string} wrapperPath
 */
function withWrapper(text, wrapperPath) {
    const cur = typeof text === 'string' ? text.trim() : '';
    if (launchOptionHasWrapper(cur)) return cur;
    const w = shellWord(wrapperPath);
    if (!cur) return `${w} ${COMMAND_TOKEN}`;
    const at = cur.indexOf(COMMAND_TOKEN);
    if (at < 0) return `${w} ${COMMAND_TOKEN} ${cur}`;
    return `${cur.slice(0, at)}${w} ${cur.slice(at)}`;
}

/**
 * The env the user's launch option sets itself: the `NAME=value` words at its start (before the first command / `%command%`).
 * Unparseable (an open quote) → `{}`. Pure.
 * @param {unknown} text @returns {Record<string, string>}
 */
function launchOptionEnv(text) {
    /** @type {Record<string, string>} */
    const env = {};
    if (typeof text !== 'string') return env;
    const words = splitWords(text);
    if (!words) return env;
    for (const w of words) {
        const m = ENV_ASSIGN.exec(w);
        if (!m) break;
        env[m[1]] = m[2];
    }
    return env;
}

module.exports = { launchOptionHasWrapper, withWrapper, launchOptionEnv, shellWord, WRAPPER_FILE, COMMAND_TOKEN };
