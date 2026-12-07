// @ts-check
'use strict';

// The Proton switches of a Heroic game as a TABLE (`PROTON_SWITCHES` — a new switch = 1 row + its `proton.sw.<id>` / `proton.swHint.<id>`
// i18n keys) and the pure resolution: the global default + the game's own choice + what Heroic itself sets → the state of every switch
// and the launch env. Every env here is read by GE-Proton's `proton` script (`check_environment`, verified in GE-Proton11-16); Valve's
// Proton 11.0 reads none of them — except the `anyProton` rows, read by Mesa (Zink). NOT a switch: `PROTON_USE_SDL` — it loses a DualSense on GE 11 (docs/dev/proton.md#verified-facts-and-gotchas).
// Also the VALUE rows (`PROTON_VALUES`): an env that takes a value (a monitor, a version), per game only, under the switch it needs.
// Background: docs/dev/proton.md

/**
 * @typedef {{ id: string, env: string, requires?: string, value?: string, anyProton?: boolean }} ProtonSwitch `requires` = another
 *   switch's id that must be on (in our resolution or in Heroic's own env) for this one to have an effect; `value` = the env value
 *   that turns it on (default `1` — with a `value`, only that value counts as on); `anyProton` = not read by Proton but by the
 *   graphics stack, so it works with any Proton
 */

/** @type {ReadonlyArray<ProtonSwitch>} */
const PROTON_SWITCHES = Object.freeze([
    // Wine's Wayland driver instead of XWayland (GE: `wayland` → winewayland when WAYLAND_DISPLAY is set).
    { id: 'wayland', env: 'PROTON_ENABLE_WAYLAND' },
    // HDR output (GE: `hdr` → DXVK_HDR=1). Works with the Wayland driver — Heroic's own "HDR" switch has the same condition.
    { id: 'hdr', env: 'PROTON_ENABLE_HDR', requires: 'wayland' },
    // FSR 3.1 → FSR4 (GE downloads `amdxcffx64.dll` at launch; only FSR 3.1 games).
    { id: 'fsr4', env: 'PROTON_FSR4_UPGRADE' },
    // FSR's own on-screen watermark (GE: FSR_WATERMARK / FSR_FG_WATERMARK) — shows whether FSR4 really runs.
    { id: 'fsr4Indicator', env: 'PROTON_FSR4_INDICATOR' },
    // A newer XeSS DLL for XeSS games (GE: `xess`, protonfixes `setup_upscalers`).
    { id: 'xess', env: 'PROTON_XESS_UPGRADE' },
    // Sony pads (read by GE's winebus; they do nothing for another pad). A DualSense shown to the game as a DualShock 4 — for a game
    // with DS4 support but none for DS5 (GE sets it itself for a few Steam app ids).
    { id: 'ds5AsDs4', env: 'PROTON_SONY_DUALSENSE_AS_DUALSHOCK4' },
    // The Sony pad's hidraw device mapped to XInput ("mapping Sony hidraw controller … to XInput") — an Xbox pad for the game.
    { id: 'sonyXinput', env: 'PROTON_SONY_HIDRAW_XINPUT' },
    // winepipewire.drv: audio straight to PipeWire instead of through pipewire-pulse (GE: `pipewire`).
    { id: 'pipewire', env: 'PROTON_ENABLE_PIPEWIRE' },
    // Troubleshooting. A Proton log: `$PROTON_LOG_DIR/steam-$SteamGameId.log` (Heroic sets both — docs/dev/proton.md), with
    // GE's verbose WINEDEBUG/DXVK/VKD3D defaults unless Heroic sets them.
    { id: 'log', env: 'PROTON_LOG' },
    // OpenGL (wined3d) instead of DXVK for D3D 9-11 — the Vulkan layers (MangoHud, frame generation) then see nothing.
    { id: 'wined3d', env: 'PROTON_USE_WINED3D' },
    // NTSync off (GE: `nontsync` → no WINENTSYNC) — falls back to fsync/esync.
    { id: 'noNtsync', env: 'PROTON_NO_NTSYNC' },
    // OpenGL on Vulkan (Mesa's Zink): an OpenGL game presents through Vulkan, so the Vulkan layers work on it — frame generation,
    // MangoHud's Vulkan layer. Machine-verified 2026-12-03 on Brotato (Godot 3, GE-Proton11-16, Wine Wayland driver); D3D games
    // (DXVK / VKD3D) are not touched. Read by Mesa, not Proton.
    { id: 'zink', env: 'MESA_LOADER_DRIVER_OVERRIDE', value: 'zink', anyProton: true },
]);

const PROTON_SWITCH_IDS = Object.freeze(PROTON_SWITCHES.map((s) => s.id));

/**
 * @typedef {{ id: string, env: string, requires: string, pattern: RegExp }} ProtonValue `requires` = the switch it needs (the row sits
 *   right under it); `pattern` = a valid value (it goes into an env line — the Steam env file, Heroic's env)
 */

/** @type {ReadonlyArray<ProtonValue>} */
const PROTON_VALUES = Object.freeze([
    // The monitor Wine's Wayland driver takes as primary — the game opens there (GE: → WAYLANDDRV_PRIMARY_MONITOR). Without it GE asks
    // its own xrandr for the primary output: on KDE the priority-1 output, which the launcher's startup monitor already is. A connector.
    { id: 'waylandMonitor', env: 'PROTON_WAYLAND_MONITOR', requires: 'wayland', pattern: /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/ },
    // The FSR4 DLL version (protonfixes `get_version`: a value other than 0/1 is looked up in its upscaler manifest — not found → the
    // newest). The same env as the fsr4 switch: the version replaces its `1`.
    { id: 'fsr4Version', env: 'PROTON_FSR4_UPGRADE', requires: 'fsr4', pattern: /^\d{1,3}(\.\d{1,6}){1,3}$/ },
]);
const PROTON_VALUE_IDS = Object.freeze(PROTON_VALUES.map((v) => v.id));

/** Proton's `nonzero()`: an env value that turns a switch on. Pure. @param {unknown} v */
function envOn(v) {
    return typeof v === 'string' && v !== '' && v !== '0';
}

/** Does a client-set env value turn this switch on? A `value` row: only that value (`radeonsi` is not Zink). Pure. */
function switchEnvOn(/** @type {ProtonSwitch} */ s, /** @type {unknown} */ v) {
    return s.value ? v === s.value : envOn(v);
}

/** `{ <id>: boolean }` for every switch (missing / wrong type → off). Pure. @param {unknown} raw */
function normalizeProtonFlags(raw) {
    /** @type {Record<string, boolean>} */
    const out = {};
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? /** @type {Record<string, unknown>} */ (raw) : {};
    for (const id of PROTON_SWITCH_IDS) out[id] = src[id] === true;
    return out;
}

/** A runner name that reads these switches (GE-Proton and its forks). Pure. @param {unknown} name */
function readsProtonSwitches(name) {
    return typeof name === 'string' && /GE-Proton|proton-ge|cachyos|Proton-EM/i.test(name);
}

/**
 * The state of every switch. Pure.
 * @param {Record<string, boolean>} defaults the global defaults (`normalizeProtonFlags`)
 * @param {Record<string, boolean>} overrides the game's own choices (no entry = the default)
 * @param {Record<string, string>} heroicEnv the env Heroic itself sets for the game (lib/proton/heroic-proton-config.js) — it wins
 * @returns {Array<{ id: string, env: string, value: string, anyProton: boolean, requires: string|null, mode: string, defaultOn: boolean,
 *   on: boolean, heroic: string|null, heroicOn: boolean, blocked: boolean, active: boolean }>} `on` = our resolution; `heroic` = Heroic's
 *   value of the same env (`heroicOn` = it turns the switch on);
 *   `blocked` = the required switch is off everywhere; `active` = the game will run with it on (ours or Heroic's)
 */
function resolveProtonSwitches(defaults, overrides, heroicEnv) {
    const env = heroicEnv || {};
    const base = PROTON_SWITCHES.map((s) => {
        const own = overrides && typeof overrides[s.id] === 'boolean' ? overrides[s.id] : null;
        const defaultOn = !!(defaults && defaults[s.id]);
        const heroic = Object.prototype.hasOwnProperty.call(env, s.env) ? String(env[s.env]) : null;
        return {
            id: s.id, env: s.env, value: s.value || '1', anyProton: !!s.anyProton, requires: s.requires || null,
            mode: own === null ? 'default' : (own ? 'on' : 'off'),
            defaultOn, on: own === null ? defaultOn : own, heroic, heroicOn: heroic !== null && switchEnvOn(s, heroic),
        };
    });
    const activeRaw = new Map(base.map((r) => [r.id, r.heroic !== null ? r.heroicOn : r.on]));
    return base.map((r) => {
        const blocked = !!r.requires && !activeRaw.get(r.requires);
        return { ...r, blocked, active: !blocked && /** @type {boolean} */ (activeRaw.get(r.id)) };
    });
}

/** Is this a valid value of the value row `id`? Pure. @param {unknown} id @param {unknown} value */
function validProtonValue(id, value) {
    const row = PROTON_VALUES.find((v) => v.id === id);
    return !!row && typeof value === 'string' && row.pattern.test(value);
}

/**
 * The state of every value row. Pure.
 * @param {Record<string, string>} own the game's own values (no entry = automatic: the env is not set)
 * @param {ReturnType<typeof resolveProtonSwitches>} switches the resolved switches (the requirement)
 * @param {Record<string, string>} clientEnv the env the client itself sets (it wins)
 * @returns {Array<{ id: string, env: string, requires: string, value: string, heroic: string|null, blocked: boolean, active: boolean }>}
 *   `value` = ours ('' = automatic); `heroic` = the client's value of the same env; `blocked` = the required switch is not active;
 *   `active` = our value goes into the launch env
 */
function resolveProtonValues(own, switches, clientEnv) {
    const env = clientEnv || {};
    const activeSwitch = new Map((switches || []).map((s) => [s.id, s.active]));
    return PROTON_VALUES.map((v) => {
        const value = own && validProtonValue(v.id, own[v.id]) ? own[v.id] : '';
        const heroic = Object.prototype.hasOwnProperty.call(env, v.env) ? String(env[v.env]) : null;
        const blocked = !activeSwitch.get(v.requires);
        return { id: v.id, env: v.env, requires: v.requires, value, heroic, blocked, active: !!value && !blocked && heroic === null };
    });
}

/**
 * The launch env of the resolved switches: `<ENV>=<value>` (`1` by default) for each one on, not blocked, and not set by Heroic (Heroic's own env reaches the
 * game after ours and wins — and an env we add makes the launch go through a fresh Heroic, lib/ipc/launch-ipc.js) — then the active
 * value rows (`fsr4Version` replaces the fsr4 switch's `1`). Pure.
 * @param {ReturnType<typeof resolveProtonSwitches>} resolved
 * @param {ReturnType<typeof resolveProtonValues>} [values]
 * @returns {Record<string, string>}
 */
function protonSwitchEnv(resolved, values = []) {
    /** @type {Record<string, string>} */
    const out = {};
    for (const r of resolved) if (r.on && !r.blocked && r.heroic === null) out[r.env] = r.value || '1';
    for (const v of values) if (v.active) out[v.env] = v.value;
    return out;
}

module.exports = {
    PROTON_SWITCHES, PROTON_SWITCH_IDS, PROTON_VALUES, PROTON_VALUE_IDS,
    envOn, switchEnvOn, normalizeProtonFlags, readsProtonSwitches, resolveProtonSwitches, validProtonValue, resolveProtonValues,
    protonSwitchEnv,
};
