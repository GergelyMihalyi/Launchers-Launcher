// @ts-check
'use strict';

// Will RecompLauncher stop a Play at "not set up" (its Easy Setup asks for the player's files first)? Only the SURE case, read from its
// own data the way its `setup_state::of` decides (read in its source, v0.90.0 beta 70 and the 2026-12-05 main): an Easy Setup game whose
// main input — the player's copy of the game — is required, was never picked, cannot already be "in place" where the game reads it, and
// that was never set up on any release. Anything else (Skip Easy Setup, a picked file, a `set_up` mark, a profile not readable here — an
// AppImage's embedded manifest, its built-in ones, one game of a series) is "not known" = false: the launch goes on as before.
// Used to launch such a game WITHOUT its per-game env (frame generation, MangoHud) — RecompLauncher's setup window would hand that env
// to every game started from it. Background: docs/dev/launchers/recomplauncher.md

const fs = require('fs');
const path = require('path');
const { readCatalogIndex, setupProfileOf, isRecompId, GAME_SEP } = require('./recomplauncher-library.js');

/** The roles whose required input turns its Easy Setup on (`Profile::easy_setup`) — a program the player picked then does not skip it. */
const EASY_SETUP_ROLES = Object.freeze(['game', 'disc']);

/** The release's own profile file in the game's folder (`appimage::MANIFEST`). */
const RELEASE_PROFILE = 'recomplauncher.json';

/**
 * Its `main_input`: of the inputs the player picks (not shared, not a runtime, not an update / key), the first with role `game`, else
 * the first one. Pure.
 * @param {{ inputs: Array<{ id: string, role: string, optional: boolean, shared: string, into: string }> }} profile
 */
function mainInput(profile) {
    const picked = profile.inputs.filter((i) => !i.shared && i.role !== 'runtime' && i.role !== 'update' && i.role !== 'key');
    return picked.find((i) => i.role === 'game') || picked[0] || null;
}

/**
 * The sure "not set up" verdict from a game's `library.json` entry and its profile (`setupProfileOf`). Pure.
 * @param {Record<string, any>|null|undefined} game
 * @param {ReturnType<typeof setupProfileOf>|undefined} profile
 */
function needsSetupVerdict(game, profile) {
    if (!game || typeof game !== 'object' || !profile || profile.format !== 1) return false;
    // the old `game` block becomes a "lifted" input with in-place rules of its own — not repeated here
    if (profile.hasGame) return false;
    // Skip Easy Setup; a setup by an older RecompLauncher (marked at its start); a build the player brought along
    if (game.mode === 'own' || game.upgrade || game.files_in_place === true) return false;
    // set up on some release: ready, or a rebuild it may do from what it kept
    if (typeof game.set_up === 'string' && game.set_up) return false;
    const main = mainInput(profile);
    // optional → never asked; `into` → it may already be where the game reads it
    if (!main || main.optional || !EASY_SETUP_ROLES.includes(main.role) || main.into) return false;
    const picks = game.setup_inputs && typeof game.setup_inputs === 'object' ? game.setup_inputs : {};
    return !Object.prototype.hasOwnProperty.call(picks, main.id);
}

/** @param {string} file */
function readJson(file) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
    } catch (err) {
        return null;
    }
}

/**
 * Whether RecompLauncher will ask for this game's setup instead of starting it. Reads its `library.json`, the game's folder and the
 * catalog copy (memoized) — small, synchronous. Never throws.
 * @param {string} root RecompLauncher's data root @param {unknown} recompId
 */
function recompNeedsSetup(root, recompId) {
    if (!isRecompId(recompId) || String(recompId).includes(GAME_SEP)) return false;
    const id = String(recompId);
    const lib = readJson(path.join(root, 'library.json'));
    const game = lib && lib.installed && typeof lib.installed === 'object' ? lib.installed[id] : null;
    if (!game || typeof game.path !== 'string' || !game.path) return false;
    let names;
    try { names = fs.readdirSync(game.path); } catch (err) { return false; }
    // a release kept as an AppImage: the profile inside it wins (`appimage::installed_image`) — not read here
    if (names.some((n) => /\.appimage$/i.test(n))) return false;
    // its own profile file first (format 1, else it is skipped), then the catalog's copy (`profile::find_own`)
    const own = names.includes(RELEASE_PROFILE) ? setupProfileOf(readJson(path.join(game.path, RELEASE_PROFILE))) : null;
    const cat = readCatalogIndex(root).get(id);
    return needsSetupVerdict(game, own && own.format === 1 ? own : (cat ? cat.setup : null));
}

module.exports = { recompNeedsSetup, needsSetupVerdict, mainInput, EASY_SETUP_ROLES };
