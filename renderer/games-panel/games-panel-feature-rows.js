// The per-game env features of the details view ("Advanced" group) and of the cover badges — ONE row per feature: how its state loads for
// an opened entry (`load`) and is dropped (`clear`), which detail rows it offers (`actions`), what ✕ does on each of them (`select`, by row
// id) and its cover badge (`badge`). games-panel-details.js and games-panel-badges.js only walk this table: a NEW per-game feature = its
// own games-panel-<feature>.js + one row here. Background: docs/dev/games-panel.md#details-view

import { frameGenBadge, frameGenDetailsActions, loadFrameGenRow, openFrameGenSetup, setFrameGenRow, stepFrameGenFlowScale, stepFrameGenFpsCap, stepFrameGenRow } from './games-panel-frame-gen.js';
import { loadMangohudRow, mangohudBadge, mangohudDetailsActions, setMangohudRow, stepMangohudRow } from './games-panel-mangohud.js';
import { loadProtonRow, openProtonList, protonBadge, protonDetailsActions, setProtonRow } from './games-panel-proton.js';
import { copySteamEnvLine, loadSteamEnvRow, setSteamEnvRow, steamEnvDetailsActions } from './games-panel-steam-env.js';

/**
 * @typedef {Object} GameFeatureRow
 * @property {string} id
 * @property {(entry: any, optionsKey: string, isCurrent: () => boolean, rerender: () => void) => void} load `optionsKey` '' = the
 *   game's source takes no env features (games-panel-game-features.js `gameEnvFeaturesSupported`)
 * @property {() => void} clear
 * @property {() => Array<{ id: string, label: string }>} actions
 * @property {Record<string, (rerender: () => void, gp: any) => void>} select
 * @property {(key: string) => string} [badge] its cover badge (`<img>`, '' = none)
 */

/**
 * In the details' row order. The cover badges run right to left in the same order: frame generation (the duck) rightmost, where it
 * always was.
 * @type {ReadonlyArray<GameFeatureRow>}
 */
export const GAME_FEATURE_ROWS = Object.freeze([
    {
        id: 'steam-env', // the Steam launch option's env wrapper line — without it none of the others reaches a Steam game
        load: (...args) => loadSteamEnvRow(...args),
        clear: () => { setSteamEnvRow(null); },
        actions: () => steamEnvDetailsActions(),
        select: { 'steam-env': (rerender) => copySteamEnvLine(rerender) },
    },
    {
        id: 'framegen',
        load: (...args) => loadFrameGenRow(...args),
        clear: () => { setFrameGenRow(null); },
        actions: () => frameGenDetailsActions(),
        select: {
            framegen: (rerender) => stepFrameGenRow(rerender),
            'framegen-flow': (rerender) => stepFrameGenFlowScale(rerender),
            'framegen-fpscap': (rerender) => stepFrameGenFpsCap(rerender),
            'framegen-setup': (_rerender, gp) => openFrameGenSetup(gp),
        },
        badge: (key) => frameGenBadge(key),
    },
    {
        id: 'mangohud',
        load: (_entry, optionsKey, isCurrent, rerender) => loadMangohudRow(optionsKey, isCurrent, rerender),
        clear: () => { setMangohudRow(null); },
        actions: () => mangohudDetailsActions(),
        select: { mangohud: (rerender) => stepMangohudRow(rerender) },
        badge: (key) => mangohudBadge(key),
    },
    {
        id: 'proton',
        load: (...args) => loadProtonRow(...args),
        clear: () => { setProtonRow(null); },
        actions: () => protonDetailsActions(),
        select: { proton: (rerender) => { openProtonList(); rerender(); } },
        badge: (key) => protonBadge(key),
    },
]);

/** What ✕ does on a details row of a feature, or null (not a feature row). @param {string} actionId */
export function gameFeatureSelect(actionId) {
    const row = GAME_FEATURE_ROWS.find((f) => Object.hasOwn(f.select, actionId));
    return row ? row.select[actionId] : null;
}

/** The feature badges of a cover key, right to left in the table order (the caller wraps them). @param {string} key */
export function gameFeatureBadges(key) {
    return GAME_FEATURE_ROWS.filter((f) => f.badge).reverse().map((f) => f.badge(key)).join('');
}
