'use strict';

// lib/proton/proton-switches.js — the switch table, the resolution (default / own / Heroic's env / requirement) and the launch env.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');
const {
    PROTON_SWITCHES, PROTON_SWITCH_IDS, PROTON_VALUES, PROTON_VALUE_IDS, normalizeProtonFlags, readsProtonSwitches, resolveProtonSwitches,
    resolveProtonValues, validProtonValue, protonSwitchEnv, envOn,
} = require('../../lib/proton/proton-switches.js');
const { I18N_HU } = requireRenderer('i18n/i18n-hu.js');
const { I18N_EN } = requireRenderer('i18n/i18n-en.js');

const byId = (list) => Object.fromEntries(list.map((r) => [r.id, r]));

test('the table: unique ids and envs, a requirement points at an earlier switch, every switch has its label + hint in both languages', () => {
    assert.equal(new Set(PROTON_SWITCH_IDS).size, PROTON_SWITCHES.length);
    assert.equal(new Set(PROTON_SWITCHES.map((s) => s.env)).size, PROTON_SWITCHES.length);
    PROTON_SWITCHES.forEach((s, i) => {
        // a Proton env, or a graphics-stack one (`anyProton`, with its own `value`)
        if (s.anyProton) assert.ok(/^[A-Z][A-Z0-9_]+$/.test(s.env) && s.value, s.id);
        else assert.match(s.env, /^PROTON_[A-Z0-9_]+$/);
        if (s.requires) assert.ok(PROTON_SWITCH_IDS.slice(0, i).includes(s.requires), `${s.id} requires ${s.requires}`);
        for (const k of [`proton.sw.${s.id}`, `proton.swHint.${s.id}`]) assert.ok(I18N_HU[k] && I18N_EN[k], k);
    });
    assert.deepEqual(PROTON_SWITCH_IDS.slice(0, 3), ['wayland', 'hdr', 'fsr4']);
    // PROTON_USE_SDL loses a DualSense on GE-Proton 11 (hidraw off + the SDL bus skips Sony pads) — it must not come back as a switch.
    assert.ok(!PROTON_SWITCHES.some((s) => s.env === 'PROTON_USE_SDL' || s.env === 'PROTON_PREFER_SDL'));
});

test('normalizeProtonFlags — every switch, only `true` turns one on, in table order', () => {
    const flags = normalizeProtonFlags({ fsr4: true, hdr: 'yes', bogus: true });
    assert.deepEqual(Object.keys(flags), PROTON_SWITCH_IDS);
    assert.equal(flags.fsr4, true);
    assert.equal(flags.hdr, false);
    assert.equal(normalizeProtonFlags(null).wayland, false);
    assert.equal(normalizeProtonFlags([true]).wayland, false);
});

test('envOn = Proton\'s nonzero()', () => {
    assert.deepEqual(['1', 'x', '0', '', undefined].map(envOn), [true, true, false, false, false]);
});

test('readsProtonSwitches — GE-Proton and its forks, not Valve\'s Proton or Wine', () => {
    for (const n of ['GE-Proton10-34', 'GE-Proton11-16-x86_64', 'proton-cachyos-10.0', 'Proton-EM-10.0-30']) assert.ok(readsProtonSwitches(n), n);
    for (const n of ['Proton - Proton 11.0', 'Wine-GE-8-26', 'Default Wine - Not Found', '', null]) assert.ok(!readsProtonSwitches(n), String(n));
});

test('resolveProtonSwitches — the game\'s own choice beats the default; Heroic\'s env is reported and counts for the requirement', () => {
    const defaults = normalizeProtonFlags({ fsr4: true, wayland: true });
    const r = byId(resolveProtonSwitches(defaults, { fsr4: false, xess: true }, {}));
    assert.deepEqual([r.fsr4.mode, r.fsr4.defaultOn, r.fsr4.on, r.fsr4.active], ['off', true, false, false]);
    assert.deepEqual([r.wayland.mode, r.wayland.on], ['default', true]);
    assert.deepEqual([r.xess.mode, r.xess.on, r.xess.active], ['on', true, true]);
    assert.equal(r.hdr.blocked, false); // wayland is on

    const noWayland = byId(resolveProtonSwitches(normalizeProtonFlags({}), { hdr: true }, {}));
    assert.deepEqual([noWayland.hdr.on, noWayland.hdr.blocked, noWayland.hdr.active], [true, true, false]);

    // Heroic's own Wine-Wayland switch: the requirement is met, the wayland row says Heroic sets it.
    const viaHeroic = byId(resolveProtonSwitches(normalizeProtonFlags({}), { hdr: true }, { PROTON_ENABLE_WAYLAND: '1' }));
    assert.deepEqual([viaHeroic.wayland.heroic, viaHeroic.wayland.on, viaHeroic.wayland.active], ['1', false, true]);
    assert.deepEqual([viaHeroic.hdr.blocked, viaHeroic.hdr.active], [false, true]);

    // Heroic's `0` wins over our "on".
    const heroicOff = byId(resolveProtonSwitches(normalizeProtonFlags({ fsr4: true }), {}, { PROTON_FSR4_UPGRADE: '0' }));
    assert.deepEqual([heroicOff.fsr4.on, heroicOff.fsr4.active], [true, false]);
});

test('protonSwitchEnv — `=1` for the switches on, not blocked, not set by Heroic', () => {
    const resolved = resolveProtonSwitches(normalizeProtonFlags({ fsr4: true, hdr: true, pipewire: true }), { xess: true },
        { PROTON_ENABLE_PIPEWIRE: '1' });
    assert.deepEqual(protonSwitchEnv(resolved), { PROTON_FSR4_UPGRADE: '1', PROTON_XESS_UPGRADE: '1' }); // hdr blocked, pipewire Heroic's
    assert.deepEqual(protonSwitchEnv(resolveProtonSwitches(normalizeProtonFlags({}), {}, {})), {});
});

test('zink — a `value` switch: `MESA_LOADER_DRIVER_OVERRIDE=zink`; only `zink` in the client\'s env counts as on', () => {
    assert.deepEqual(protonSwitchEnv(resolveProtonSwitches(normalizeProtonFlags({}), { zink: true }, {})),
        { MESA_LOADER_DRIVER_OVERRIDE: 'zink' });
    const inSteam = byId(resolveProtonSwitches(normalizeProtonFlags({}), {}, { MESA_LOADER_DRIVER_OVERRIDE: 'zink' }));
    assert.deepEqual([inSteam.zink.heroicOn, inSteam.zink.active, inSteam.zink.anyProton], [true, true, true]);
    const other = byId(resolveProtonSwitches(normalizeProtonFlags({}), { zink: true }, { MESA_LOADER_DRIVER_OVERRIDE: 'radeonsi' }));
    assert.deepEqual([other.zink.heroicOn, other.zink.active], [false, false]); // the client's own driver wins, and it is not Zink
    assert.deepEqual(protonSwitchEnv(resolveProtonSwitches(normalizeProtonFlags({}), { zink: true },
        { MESA_LOADER_DRIVER_OVERRIDE: 'radeonsi' })), {});
});

test('the value rows: unique ids (not switch ids), each needs a switch, a Proton env, its texts in both languages', () => {
    assert.equal(new Set(PROTON_VALUE_IDS).size, PROTON_VALUES.length);
    for (const v of PROTON_VALUES) {
        assert.ok(!PROTON_SWITCH_IDS.includes(v.id), v.id);
        assert.ok(PROTON_SWITCH_IDS.includes(v.requires), `${v.id} requires ${v.requires}`);
        assert.match(v.env, /^PROTON_[A-Z0-9_]+$/);
        for (const k of [`proton.val.${v.id}`, `proton.valAuto.${v.id}`, `proton.valMissing.${v.id}`, `proton.valHint.${v.id}`]) {
            assert.ok(I18N_HU[k] && I18N_EN[k], k);
        }
    }
    // the FSR4 version shares the fsr4 switch's env: the version replaces its `1`
    assert.equal(PROTON_VALUES.find((v) => v.id === 'fsr4Version').env, PROTON_SWITCHES.find((s) => s.id === 'fsr4').env);
});

test('validProtonValue — a connector / a dotted version; nothing that could break an env line', () => {
    for (const m of ['DP-3', 'HDMI-A-1', 'eDP-1', 'DVI-I-1']) assert.ok(validProtonValue('waylandMonitor', m), m);
    for (const v of ['4.0.0', '4.1.1', '4.0.2.123']) assert.ok(validProtonValue('fsr4Version', v), v);
    for (const [id, v] of [['waylandMonitor', ''], ['waylandMonitor', 'DP-1\nLD_PRELOAD=x'], ['waylandMonitor', '-x'], ['waylandMonitor', 'a b'],
        ['fsr4Version', '1'], ['fsr4Version', '0'], ['fsr4Version', 'latest'], ['fsr4Version', '/tmp/x.dll'], ['fsr4Version', 4.1],
        ['nope', '4.0.0']]) {
        assert.ok(!validProtonValue(id, v), `${id} ${JSON.stringify(v)}`);
    }
});

test('resolveProtonValues — set + required switch active + not the client\'s own = active; junk = automatic', () => {
    const switches = resolveProtonSwitches(normalizeProtonFlags({ fsr4: true }), {}, {});
    const r = byId(resolveProtonValues({ fsr4Version: '4.0.0', waylandMonitor: 'HDMI-A-1' }, switches, {}));
    assert.deepEqual([r.fsr4Version.value, r.fsr4Version.blocked, r.fsr4Version.active], ['4.0.0', false, true]);
    assert.deepEqual([r.waylandMonitor.value, r.waylandMonitor.blocked, r.waylandMonitor.active], ['HDMI-A-1', true, false]); // no Wayland
    assert.equal(byId(resolveProtonValues({ fsr4Version: 'x' }, switches, {})).fsr4Version.value, '');
    // the client's Wayland meets the requirement; the client's own FSR4 env wins over our version
    const viaHeroic = resolveProtonSwitches(normalizeProtonFlags({}), {}, { PROTON_ENABLE_WAYLAND: '1', PROTON_FSR4_UPGRADE: '1' });
    const h = byId(resolveProtonValues({ fsr4Version: '4.0.0', waylandMonitor: 'DP-3' }, viaHeroic,
        { PROTON_ENABLE_WAYLAND: '1', PROTON_FSR4_UPGRADE: '1' }));
    assert.deepEqual([h.waylandMonitor.active, h.fsr4Version.heroic, h.fsr4Version.blocked, h.fsr4Version.active], [true, '1', false, false]);
});

test('protonSwitchEnv — the FSR4 version replaces the switch\'s `1`; the monitor only with Wayland', () => {
    const switches = resolveProtonSwitches(normalizeProtonFlags({ fsr4: true, wayland: true }), {}, {});
    const values = resolveProtonValues({ fsr4Version: '4.0.0', waylandMonitor: 'HDMI-A-1' }, switches, {});
    assert.deepEqual(protonSwitchEnv(switches, values),
        { PROTON_ENABLE_WAYLAND: '1', PROTON_FSR4_UPGRADE: '4.0.0', PROTON_WAYLAND_MONITOR: 'HDMI-A-1' });
    const off = resolveProtonSwitches(normalizeProtonFlags({}), {}, {});
    assert.deepEqual(protonSwitchEnv(off, resolveProtonValues({ fsr4Version: '4.0.0', waylandMonitor: 'DP-3' }, off, {})), {});
});
