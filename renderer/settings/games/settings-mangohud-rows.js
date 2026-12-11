// Settings → Games → "Performance overlay" (MangoHud): the view's rows from the `get-mangohud-status` answer — the default switch, the
// value rows, the Custom layout's element list, reset, the host / emulator readiness with their fixes —, the docked item list's summary,
// the option stepping and the fix toasts. Pure (`t` = `tr`, overridable in tests) — test/settings/games/settings-mangohud.test.js; the view
// (state, saving, input): settings-mangohud.js. Background: docs/dev/mangohud.md#settings-view

import { tr } from '../../i18n/i18n.js';

/** The value rows: field → the `tr` prefix of its option labels. */
const MANGOHUD_VALUE_FIELDS = [
    { field: 'preset', options: 'presets', labelKey: 'sv.mangohudPresetLabel' },
    { field: 'position', options: 'positions', labelKey: 'sv.mangohudPositionLabel' },
    { field: 'size', options: 'sizes', labelKey: 'sv.mangohudSizeLabel' },
    { field: 'background', options: 'backgrounds', labelKey: 'sv.mangohudBackgroundLabel' },
];

/** An option's label: `sv.mangohudPreset.compact`. Pure. */
function mangohudOptionLabel(field, id, t = tr) {
    return t(`sv.mangohud${field[0].toUpperCase()}${field.slice(1)}.${id}`);
}

/**
 * A row of the view. `kind`: `toggle` (✕ / ◀▶ flips `on`), `value` (◀▶ steps `field` through `options`), `link` (the element list),
 * `fix` (a confirmed action: `fix` = reset / vulkan / install), `info`.
 * @typedef {{ id: string, kind: string, label: string, on?: boolean, field?: string, options?: string[], value?: string, element?: string,
 *   note?: string, fix?: string, icon?: string, sectionKey?: string, launcherId?: string, appId?: string, name?: string }} MangohudRow
 */

/** The readiness rows of the host + each emulator. Pure. @returns {MangohudRow[]} */
function mangohudAppRows(data, t) {
    /** @type {MangohudRow[]} */
    const rows = [];
    const hostOk = !!(data.host && data.host.installed);
    rows.push({ id: 'host', kind: 'info', sectionKey: 'sv.mangohudApps', icon: hostOk ? '✓' : '⚠', label: t(hostOk ? 'sv.mangohudHostOk' : 'sv.mangohudHostNone') });
    for (const a of data.apps || []) {
        const name = a.name;
        if (a.unsupported) { rows.push({ id: 'info', kind: 'info', icon: '✕', label: t('sv.mangohudAppUnsupported', { name }) }); continue; }
        if (a.ready) { rows.push({ id: 'info', kind: 'info', icon: '✓', label: t('sv.mangohudAppReady', { name }) }); continue; }
        const before = rows.length;
        const r = a.renderer;
        if (r && r.supported && !r.ok) {
            if (r.state === 'missing') rows.push({ id: 'info', kind: 'info', icon: '•', label: t('sv.frameGenAppNoConfig', { name }) });
            else rows.push({ id: `vulkan:${a.launcherId}`, kind: 'fix', fix: 'vulkan', launcherId: a.launcherId, name, icon: '🎮', label: t('sv.mangohudAppVulkan', { name, current: r.label }) });
        }
        if (a.flatpak && a.branch && a.layerInstalled === false) {
            rows.push({ id: `install:${a.appId}`, kind: 'fix', fix: 'install', appId: a.appId, name, icon: '⬇', label: t('sv.mangohudAppInstall', { name, branch: a.branch }) });
        }
        if (rows.length === before) {
            const key = !a.flatpak && !hostOk ? 'sv.mangohudAppNeedsHost' : 'sv.mangohudAppUnknown';
            rows.push({ id: 'info', kind: 'info', icon: '•', label: t(key, { name }) });
        }
    }
    return rows;
}

/** The view's rows in the given mode. Pure (`t` = `tr`, overridable for tests). @returns {MangohudRow[]} */
export function mangohudViewRows(data, mode, t = tr) {
    if (!data || !data.ok || !data.settings || !data.options) return [];
    const s = data.settings;
    if (mode === 'elements') {
        const on = new Set(s.elements);
        return data.options.elements.map((e) => ({
            id: `el:${e.id}`, kind: 'toggle', element: e.id, on: on.has(e.id), label: t(`sv.mangohudElement.${e.id}`),
            note: e.requires && !on.has(e.requires) ? t('sv.mangohudRequires', { parent: t(`sv.mangohudElement.${e.requires}`) }) : '',
        }));
    }
    /** @type {MangohudRow[]} */
    const rows = [{ id: 'enabled', kind: 'toggle', on: s.enabled, label: t('sv.mangohudEnabled') }];
    for (const f of MANGOHUD_VALUE_FIELDS) {
        rows.push({ id: f.field, kind: 'value', field: f.field, options: data.options[f.options], label: t(f.labelKey), value: mangohudOptionLabel(f.field, s[f.field], t) });
    }
    if (s.preset === 'custom') rows.push({ id: 'elements', kind: 'link', label: t('sv.mangohudElements', { n: s.elements.length }) });
    rows.push({ id: 'reset', kind: 'fix', fix: 'reset', icon: '↺', label: t('sv.mangohudReset') });
    return [...rows, ...mangohudAppRows(data, t)];
}

/** The docked item list's value: "Off" / "On · Compact bar". Pure. */
export function mangohudSummaryText(settings, t = tr) {
    if (!settings) return null;
    if (!settings.enabled) return t('settings.valueOff');
    return `${t('settings.valueOn')} · ${mangohudOptionLabel('preset', settings.preset, t)}`;
}

/** The next option of a value row (clamped with ◀▶, wrapping with ✕). Pure. */
export function mangohudStepOption(options, current, d, wrap) {
    const i = Math.max(0, options.indexOf(current));
    const n = options.length;
    const next = wrap ? (((i + d) % n) + n) % n : Math.max(0, Math.min(n - 1, i + d));
    return options[next];
}

/** The toast of a fix: `[text, isError]`. Pure. */
export function mangohudFixToast(row, res, t = tr) {
    if (res && res.ok) return [t(row.fix === 'vulkan' ? 'toast.mangohudVulkanSet' : 'toast.mangohudLayerInstalled', { name: row.name || '' }), false];
    if (res && res.error === 'running') return [t('toast.frameGenCloseFirst', { name: row.name || '' }), true];
    return [t('toast.mangohudFixFailed'), true];
}
