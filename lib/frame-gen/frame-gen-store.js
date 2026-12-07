// @ts-check
'use strict';

// The stored frame-generation choices: the per-game multiplier (`frameGenGames` { <game key>: 2|3|4 } — the key is the SAME as the
// per-game launch options' key, lib/ipc/launch-ipc.js), the global "light mode" (`frameGenPerformance`, lsfg-vk's lighter model) and
// the per-game FPS cap of the PC games (`frameGenFpsCap` { <game key>: false } — on by default, only "off" is stored) and the per-game
// flow scale (`frameGenFlowScale` { <game key>: 0.75|0.5|0.25 } — only a non-default value is stored). Off = no entry.
// Background: docs/dev/frame-gen.md

const { normalizeMultiplier, LSFG_FLOW_SCALES } = require('./lsfg-vk.js');
const { createPerGameMap, booleanValue } = require('../config/per-game-map.js');

/**
 * @param {{ get: (key: string, fallback?: any) => any, set: (key: string, value: any) => void }} config
 */
function createFrameGenStore(config) {
    // 0 (off, or anything invalid) = no entry
    const multipliers = createPerGameMap(config, 'frameGenGames', { normalize: normalizeMultiplier, isDefault: (n) => n === 0 });
    // on by default: only "off" is stored
    const fpsCaps = createPerGameMap(config, 'frameGenFpsCap', { normalize: booleanValue, isDefault: (on) => on === true });
    // 1 = the lsfg-vk default, not stored
    const flowScales = createPerGameMap(config, 'frameGenFlowScale', {
        normalize: (v) => (typeof v === 'number' && LSFG_FLOW_SCALES.includes(v) ? v : null),
        isDefault: (n) => n === 1,
    });

    /** @returns {Record<string, number>} only valid entries */
    function games() {
        return multipliers.all();
    }

    /** @param {unknown} key @returns {number} 0 = off */
    function multiplierFor(key) {
        return multipliers.get(key) || 0;
    }

    /**
     * @param {unknown} key @param {unknown} multiplier 0 / anything invalid = off
     * @returns {{ ok: boolean, multiplier?: number }}
     */
    function setMultiplier(key, multiplier) {
        const res = multipliers.set(key, multiplier);
        return res.ok ? { ok: true, multiplier: res.value || 0 } : { ok: false };
    }

    function performance() {
        return config.get('frameGenPerformance', false) === true;
    }

    /** @param {unknown} on */
    function setPerformance(on) {
        config.set('frameGenPerformance', on === true);
        return { ok: true, on: on === true };
    }

    /** Whether a PC game's base FPS is capped to (refresh rate ÷ multiplier). On unless switched off. @param {unknown} key */
    function fpsCapFor(key) {
        return fpsCaps.get(key) !== false;
    }

    /** @param {unknown} key @param {unknown} on @returns {{ ok: boolean, on?: boolean }} */
    function setFpsCap(key, on) {
        if (typeof on !== 'boolean') return { ok: false };
        return fpsCaps.set(key, on).ok ? { ok: true, on } : { ok: false };
    }

    /** A game's flow scale (1 = the lsfg-vk default). @param {unknown} key */
    function flowScaleFor(key) {
        return flowScales.get(key) || 1;
    }

    /**
     * @param {unknown} key @param {unknown} value one of `LSFG_FLOW_SCALES`; 1 removes the entry
     * @returns {{ ok: boolean, flowScale?: number }}
     */
    function setFlowScale(key, value) {
        if (value === null) return { ok: false };
        return flowScales.set(key, value).ok ? { ok: true, flowScale: /** @type {number} */ (value) } : { ok: false };
    }

    return { games, multiplierFor, setMultiplier, performance, setPerformance, fpsCapFor, setFpsCap, flowScaleFor, setFlowScale };
}

module.exports = { createFrameGenStore };
