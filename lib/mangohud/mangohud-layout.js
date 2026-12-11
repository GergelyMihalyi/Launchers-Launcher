// @ts-check
'use strict';

// The MangoHud overlay's look as DATA: the ready-made layouts (`MANGOHUD_PRESETS`), the elements of the "Custom" layout
// (`MANGOHUD_ELEMENTS`), the positions / sizes / backgrounds, the validation of the stored settings and the `MANGOHUD_CONFIG` string
// built from them. Pure (no I/O). Every value comes from these tables, so nothing a user can type reaches the env string.
// Background: docs/dev/mangohud.md

/**
 * An element of the overlay. `param` = MangoHud's option; `requires` = the element it is drawn in (a temperature is part of the
 * CPU/GPU row — without that row MangoHud does not show it).
 * @typedef {{ id: string, param: string, requires?: string }} MangohudElement
 */

/** @type {ReadonlyArray<MangohudElement>} the "Custom" layout's elements, in drawing order */
const MANGOHUD_ELEMENTS = Object.freeze([
    { id: 'fps', param: 'fps' },
    { id: 'frametime', param: 'frame_timing' },
    { id: 'cpu', param: 'cpu_stats' },
    { id: 'cpuTemp', param: 'cpu_temp', requires: 'cpu' },
    { id: 'gpu', param: 'gpu_stats' },
    { id: 'gpuTemp', param: 'gpu_temp', requires: 'gpu' },
    { id: 'gpuClock', param: 'gpu_core_clock', requires: 'gpu' },
    { id: 'gpuPower', param: 'gpu_power', requires: 'gpu' },
    { id: 'gpuFan', param: 'gpu_fan', requires: 'gpu' },
    { id: 'vram', param: 'vram' },
    { id: 'ram', param: 'ram' },
    { id: 'time', param: 'time' },
]);

/**
 * The ready-made layouts. `fpsOnly` = MangoHud's `fps_only` (one number), `horizontal` = one row, `elements` = fixed set;
 * `custom` takes the user's own element list.
 * @type {ReadonlyArray<{ id: string, fpsOnly?: boolean, horizontal?: boolean, elements?: string[], custom?: boolean }>}
 */
const MANGOHUD_PRESETS = Object.freeze([
    { id: 'fps', fpsOnly: true },
    { id: 'compact', horizontal: true, elements: ['fps', 'cpu', 'cpuTemp', 'gpu', 'gpuTemp'] },
    { id: 'detailed', elements: ['fps', 'frametime', 'cpu', 'cpuTemp', 'gpu', 'gpuTemp', 'gpuClock', 'gpuPower', 'vram', 'ram'] },
    { id: 'custom', custom: true },
]);

/** MangoHud's `position=` values, in the ◀▶ order of the settings view. */
const MANGOHUD_POSITIONS = Object.freeze(['top-left', 'top-right', 'top-center', 'bottom-left', 'bottom-right', 'bottom-center']);

/** `font_size=` (px) — a TV seen from the couch needs the large one. */
const MANGOHUD_SIZES = Object.freeze({ small: 22, medium: 32, large: 48 });

/** `background_alpha=` */
const MANGOHUD_BACKGROUNDS = Object.freeze({ none: 0, translucent: 0.4, dark: 0.8 });

/**
 * The stored settings (`mangohud` config key). `enabled` = the global default (a game can override it: `mangohudGames`).
 * @typedef {{ enabled: boolean, preset: string, position: string, size: string, background: string, elements: string[] }} MangohudSettings
 */

/** @type {Readonly<MangohudSettings>} */
const MANGOHUD_DEFAULTS = Object.freeze({
    enabled: false, preset: 'compact', position: 'top-left', size: 'medium', background: 'translucent',
    elements: ['fps', 'frametime', 'cpu', 'gpu'], // copied by `normalizeMangohudSettings`, never handed out
});

const ELEMENT_IDS = new Set(MANGOHUD_ELEMENTS.map((e) => e.id));

/** The valid element ids of a list, in table order, without duplicates; empty → only FPS (an empty overlay helps no one). Pure. */
function normalizeElements(list) {
    const wanted = new Set(Array.isArray(list) ? list.filter((id) => typeof id === 'string' && ELEMENT_IDS.has(id)) : []);
    const out = MANGOHUD_ELEMENTS.filter((e) => wanted.has(e.id)).map((e) => e.id);
    return out.length ? out : ['fps'];
}

/** Each field validated on its own; an invalid / missing one gets its default. Pure. @param {unknown} raw @returns {MangohudSettings} */
function normalizeMangohudSettings(raw) {
    const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? /** @type {Record<string, any>} */ (raw) : {};
    const defaults = MANGOHUD_DEFAULTS;
    return {
        enabled: r.enabled === true,
        preset: MANGOHUD_PRESETS.some((p) => p.id === r.preset) ? r.preset : defaults.preset,
        position: MANGOHUD_POSITIONS.includes(r.position) ? r.position : defaults.position,
        size: Object.hasOwn(MANGOHUD_SIZES, r.size) ? r.size : defaults.size,
        background: Object.hasOwn(MANGOHUD_BACKGROUNDS, r.background) ? r.background : defaults.background,
        elements: Array.isArray(r.elements) ? normalizeElements(r.elements) : [...defaults.elements],
    };
}

/**
 * Whether a settings patch from the renderer is valid as a whole (unknown field / invalid value → false — nothing is stored then). Pure.
 * @param {unknown} patch
 */
function validMangohudPatch(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return false;
    const checks = {
        enabled: (v) => typeof v === 'boolean',
        preset: (v) => MANGOHUD_PRESETS.some((p) => p.id === v),
        position: (v) => MANGOHUD_POSITIONS.includes(v),
        size: (v) => Object.hasOwn(MANGOHUD_SIZES, v),
        background: (v) => Object.hasOwn(MANGOHUD_BACKGROUNDS, v),
        elements: (v) => Array.isArray(v) && v.length <= MANGOHUD_ELEMENTS.length && v.every((id) => ELEMENT_IDS.has(id)),
    };
    const entries = Object.entries(patch);
    return entries.length > 0 && entries.every(([k, v]) => Object.hasOwn(checks, k) && checks[k](v));
}

/**
 * What the overlay shows: the preset's fixed elements (or the custom list), only those whose parent row is on. The settings view's
 * preview draws this, the env string is built from it. Pure.
 * @param {MangohudSettings} settings
 * @returns {{ preset: string, fpsOnly: boolean, horizontal: boolean, elements: string[], position: string, size: string, background: string }}
 */
function resolveMangohudLayout(settings) {
    const s = normalizeMangohudSettings(settings);
    const preset = MANGOHUD_PRESETS.find((p) => p.id === s.preset) || MANGOHUD_PRESETS[0];
    const chosen = new Set(preset.custom ? s.elements : (preset.elements || []));
    const elements = preset.fpsOnly ? ['fps'] : MANGOHUD_ELEMENTS
        .filter((e) => chosen.has(e.id) && (!e.requires || chosen.has(e.requires)))
        .map((e) => e.id);
    return {
        preset: preset.id, fpsOnly: !!preset.fpsOnly, horizontal: !!preset.horizontal,
        elements: elements.length ? elements : ['fps'],
        position: s.position, size: s.size, background: s.background,
    };
}

/**
 * The `MANGOHUD_CONFIG` value. Without `read_cfg` MangoHud uses ONLY these options — the user's own `MangoHud.conf` is not read.
 * Every element of the table is written out (`param` / `param=0`): MangoHud turns fps / frame_timing / cpu_stats / gpu_stats on by
 * default, so leaving one out would not hide it. Pure.
 * @param {MangohudSettings} settings
 */
function mangohudConfigString(settings) {
    const l = resolveMangohudLayout(settings);
    const parts = [`position=${l.position}`, `font_size=${MANGOHUD_SIZES[l.size]}`, `background_alpha=${MANGOHUD_BACKGROUNDS[l.background]}`];
    if (l.fpsOnly) return [...parts, 'fps_only'].join(',');
    if (l.horizontal) parts.push('horizontal');
    const on = new Set(l.elements);
    for (const e of MANGOHUD_ELEMENTS) parts.push(on.has(e.id) ? e.param : `${e.param}=0`);
    return parts.join(',');
}

/** The option lists for the renderer (it steps through them with ◀▶ and names them with `tr()`). Pure. */
function mangohudOptions() {
    return {
        presets: MANGOHUD_PRESETS.map((p) => p.id),
        positions: [...MANGOHUD_POSITIONS],
        sizes: Object.keys(MANGOHUD_SIZES),
        backgrounds: Object.keys(MANGOHUD_BACKGROUNDS),
        elements: MANGOHUD_ELEMENTS.map((e) => ({ id: e.id, requires: e.requires || null })),
    };
}

module.exports = {
    MANGOHUD_ELEMENTS, MANGOHUD_PRESETS, MANGOHUD_POSITIONS, MANGOHUD_SIZES, MANGOHUD_BACKGROUNDS, MANGOHUD_DEFAULTS,
    normalizeMangohudSettings, validMangohudPatch, resolveMangohudLayout, mangohudConfigString, mangohudOptions,
};
