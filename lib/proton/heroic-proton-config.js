// @ts-check
'use strict';

// What Heroic itself does for a game's Proton run, read (never written) from its own config: the runner (`wineVersion` { type, name }) and
// the env Heroic adds — its "Wine-Wayland" / "HDR" switches (Heroic 2.22 `setupWineEnvVars`: with a Proton runner
// `enableWineWayland` → PROTON_ENABLE_WAYLAND=1, + `enableHDR` → PROTON_ENABLE_HDR=1) and the game's "Environment variables" list
// (`enviromentOptions` [{ key, value }], Heroic's own spelling). A game's settings = `config.json` `defaultSettings` overlaid with
// `GamesConfig/<appName>.json` `<appName>` (the file of a never-configured game is `{}`). Background: docs/dev/proton.md

const fs = require('fs');
const path = require('path');
const { heroicConfigRoot } = require('../launchers/heroic-library.js');
const { gameKey, parseGameKey } = require('../../shared/game-key.js');

/** @param {string} file */
function readJson(file) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        return null;
    }
}

/**
 * Pure. @param {any} gameFile the `GamesConfig/<appName>.json` content @param {string} appName @param {any} heroicConfig `config.json`
 * @returns {{ runner: { type: string, name: string }|null, env: Record<string, string> }}
 */
function parseHeroicProtonConfig(gameFile, appName, heroicConfig) {
    const defaults = heroicConfig && typeof heroicConfig.defaultSettings === 'object' ? heroicConfig.defaultSettings || {} : {};
    const own = gameFile && typeof gameFile === 'object' && gameFile[appName] && typeof gameFile[appName] === 'object'
        ? gameFile[appName] : {};
    const s = { ...defaults, ...own };
    const wv = s.wineVersion && typeof s.wineVersion === 'object' ? s.wineVersion : null;
    const runner = wv && typeof wv.type === 'string' ? { type: wv.type, name: typeof wv.name === 'string' ? wv.name : '' } : null;
    /** @type {Record<string, string>} */
    const env = {};
    if (runner && runner.type === 'proton' && s.enableWineWayland === true) {
        env.PROTON_ENABLE_WAYLAND = '1';
        if (s.enableHDR === true) env.PROTON_ENABLE_HDR = '1';
    }
    for (const o of Array.isArray(s.enviromentOptions) ? s.enviromentOptions : []) {
        if (o && typeof o.key === 'string' && o.key && typeof o.value === 'string') env[o.key] = o.value;
    }
    return { runner, env };
}

/** The `heroic-game-<appName>` key's appName, or `null` (another source, or not a plain file name). Pure. @param {unknown} key */
function heroicAppNameOf(key) {
    const k = parseGameKey(key);
    return k && k.source === 'heroic' && /^[A-Za-z0-9._-]{1,200}$/.test(k.id) && k.id !== '.' && k.id !== '..' ? k.id : null;
}

/**
 * The appNames Heroic keeps a game config for (`GamesConfig/<appName>.json` — installed and once-installed games); `[]` without the folder.
 * @param {string} [root] Heroic's config root (tests)
 */
function listHeroicAppNames(root = heroicConfigRoot()) {
    let names = [];
    try { names = fs.readdirSync(path.join(root, 'GamesConfig')); } catch { return []; }
    return names.filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5)).filter((a) => heroicAppNameOf(gameKey('heroic', a)) === a);
}

/**
 * Sync (two small JSON files, read at launch and when the details view opens). Missing files → no runner, no env.
 * @param {string} appName @param {string} [root] Heroic's config root (tests)
 */
function readHeroicProtonConfig(appName, root = heroicConfigRoot()) {
    return parseHeroicProtonConfig(
        readJson(path.join(root, 'GamesConfig', `${appName}.json`)), appName, readJson(path.join(root, 'config.json')));
}

module.exports = { parseHeroicProtonConfig, heroicAppNameOf, readHeroicProtonConfig, listHeroicAppNames };
