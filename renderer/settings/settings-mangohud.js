// Settings → Games → "Performance overlay" (MangoHud): the global default (on/off — a game can override it in its details view), the
// ready-made layout (FPS only / Compact bar / Detailed / Custom), position, size, background, the Custom layout's element switches (a
// second list inside the view), reset; below them the readiness of the host layer and of each emulator with the confirmed fixes (Vulkan
// renderer, the flatpak layer extension). A live preview beside the rows (settings-mangohud-preview.js). Every change is saved at once
// (`set-mangohud-settings`, main validates; the response carries the layout the preview draws). In the docked item list the row shows "On ·
// Compact bar" and ◀▶ turns the default off/on. Background: docs/dev/mangohud.md#settings-view

import { BTN, edge, edgeRepeat, stepIndex } from '../controller/controller-edge.js';
import { btnGlyph } from '../controller/controller-labels.js';
import { feedback } from '../feedback.js';
import { refreshMangohudGames } from '../games-panel/games-panel-mangohud.js';
import { tr } from '../i18n/i18n.js';
import { showStatus } from '../toast.js';
import { $, ignoreError, loadingBlock, rawHtml, safeHtml } from '../util.js';
import { mangohudPreviewHtml } from './settings-mangohud-preview.js';
import { renderSubviewError, scrollSettingsFocusIntoView, setSubviewFrame, subviewHintRow } from './settings-subview-kit.js';
import { settingsSwitch } from './settings-toggle.js';
import { SETTINGS_VIEWS, backToSettingsMenu, refreshSettingsItemsIfShown, settingsView } from './settings.js';

export let mangohudData = null; // null = loading; the `get-mangohud-status` response (its `settings`/`layout` kept current after each change)
export let mangohudMode = 'main'; // 'main' | 'elements' (the Custom layout's element switches)
export let mangohudFocus = 0;
/** @param {typeof mangohudFocus} v */
export function setMangohudFocus(v) { mangohudFocus = v; }
let mangohudArmed = null; // the row id armed by the first ✕ of a confirmed action
let mangohudArmTimer = null;
let mangohudBusy = false;
let mangohudButtonStates = {};
let mangohudSummaryLoad = null; // the docked item list's lazy status load (once)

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

function mangohudRowHtml(row, focused) {
    const cls = `settings-item settings-row${focused ? ' focused' : ''}`;
    if (row.kind === 'toggle') {
        const note = row.note ? rawHtml(safeHtml`<span class="settings-row-value">${row.note}</span>`) : '';
        return safeHtml`<div class="${cls}"><span class="settings-row-main"><span class="settings-row-label">${row.label}</span>${note}${rawHtml(settingsSwitch(row.on))}</span></div>`;
    }
    if (row.kind === 'value') {
        return safeHtml`<div class="${cls}"><span class="settings-row-main"><span class="settings-row-label">${row.label}</span><span class="settings-row-value">${row.value}</span><span class="settings-row-mark">◀ ▶</span></span></div>`;
    }
    const armed = row.kind === 'fix' && mangohudArmed === row.id;
    const text = armed ? tr('sv.powerConfirm', { confirm: btnGlyph('confirm') }) : `${row.icon ? `${row.icon}  ` : ''}${row.label}`;
    const mark = row.kind === 'link' ? rawHtml('<span class="settings-row-mark">▸</span>') : '';
    return safeHtml`<div class="${cls}${armed ? ' armed' : ''}"><span class="settings-row-main"><span class="settings-row-label">${text}</span>${mark}</span></div>`;
}

function renderMangohudView() {
    const el = $('settingsContent');
    if (!mangohudData) { el.innerHTML = loadingBlock(); return; }
    if (!mangohudData.ok) { renderSubviewError(tr('sv.mangohudFailed')); return; }
    const rows = mangohudViewRows(mangohudData, mangohudMode);
    if (mangohudFocus >= rows.length) mangohudFocus = Math.max(0, rows.length - 1);
    const head = mangohudMode === 'elements' ? tr('sv.mangohudElementsHint') : tr('sv.mangohudHint');
    const list = rows.map((r, i) => {
        const section = r.sectionKey ? safeHtml`<div class="settings-subhead">${tr(r.sectionKey)}</div>` : '';
        return section + mangohudRowHtml(r, i === mangohudFocus);
    }).join('');
    el.innerHTML = safeHtml`<div class="settings-item-desc">${head}</div>`
        + `<div class="mh-layout"><div class="mh-rows">${mangohudBusy ? loadingBlock('sm') : list}</div>`
        + `${mangohudPreviewHtml(mangohudData.layout, !!mangohudData.settings.enabled)}</div>`;
    scrollSettingsFocusIntoView();
}

function clearMangohudArm() {
    if (mangohudArmTimer) { clearTimeout(mangohudArmTimer); mangohudArmTimer = null; }
    mangohudArmed = null;
}

/** A settings patch → main. Applied locally AT ONCE (a quick second ◀▶ steps on from the new value, not the old one); main's stored
 * result then replaces it — on failure the status is re-read, so the view never keeps a value main did not store. */
async function patchMangohud(patch) {
    const redraw = () => { if (settingsView === 'mangohud') renderMangohudView(); else refreshSettingsItemsIfShown(); };
    if (mangohudData && mangohudData.settings) Object.assign(mangohudData.settings, patch);
    redraw();
    const res = await window.launcher.setMangohudSettings(patch).catch(() => null);
    if (!res || !res.ok) {
        showStatus(tr('toast.mangohudFailed'), true);
        const fresh = await window.launcher.getMangohudStatus().catch(() => null);
        if (fresh && fresh.ok) mangohudData = fresh;
        redraw();
        return;
    }
    if (mangohudData) Object.assign(mangohudData, { settings: res.settings, layout: res.layout });
    if ('enabled' in patch) refreshMangohudGames().catch(ignoreError); // the cover badges follow the default
    redraw();
}

/** The next option of a value row (clamped with ◀▶, wrapping with ✕). Pure. */
export function mangohudStepOption(options, current, d, wrap) {
    const i = Math.max(0, options.indexOf(current));
    const n = options.length;
    const next = wrap ? (((i + d) % n) + n) % n : Math.max(0, Math.min(n - 1, i + d));
    return options[next];
}

const MANGOHUD_FIXES = {
    vulkan: (row) => window.launcher.setEmulatorVulkan(row.launcherId),
    install: (row) => window.launcher.installMangohudLayer(row.appId),
};

/** The toast of a fix: `[text, isError]`. Pure. */
export function mangohudFixToast(row, res, t = tr) {
    if (res && res.ok) return [t(row.fix === 'vulkan' ? 'toast.mangohudVulkanSet' : 'toast.mangohudLayerInstalled', { name: row.name || '' }), false];
    if (res && res.error === 'running') return [t('toast.frameGenCloseFirst', { name: row.name || '' }), true];
    return [t('toast.mangohudFixFailed'), true];
}

async function runMangohudFix(row) {
    if (row.fix === 'reset') {
        const res = await window.launcher.resetMangohudLook().catch(() => null);
        if (!res || !res.ok) { showStatus(tr('toast.mangohudFailed'), true); return; }
        if (mangohudData) Object.assign(mangohudData, { settings: res.settings, layout: res.layout });
        showStatus(tr('toast.mangohudReset'));
        renderMangohudView();
        return;
    }
    const action = MANGOHUD_FIXES[row.fix];
    if (!action) return;
    mangohudBusy = true;
    renderMangohudView();
    const res = await action(row).catch(() => ({ ok: false }));
    mangohudBusy = false;
    const [text, isError] = mangohudFixToast(row, res);
    showStatus(text, isError, isError ? { ms: 8000 } : undefined);
    if (settingsView === 'mangohud') await loadMangohudData();
}

function selectMangohudRow(row, d = 1, wrap = true) {
    if (!row) return;
    if (row.kind === 'toggle' && row.element) {
        const on = new Set(mangohudData.settings.elements);
        if (on.has(row.element)) on.delete(row.element); else on.add(row.element);
        patchMangohud({ elements: [...on] }).catch(ignoreError);
    } else if (row.kind === 'toggle') {
        patchMangohud({ enabled: !row.on }).catch(ignoreError);
    } else if (row.kind === 'value') {
        const next = mangohudStepOption(row.options, mangohudData.settings[row.field], d, wrap);
        if (next !== mangohudData.settings[row.field]) patchMangohud({ [row.field]: next }).catch(ignoreError);
    } else if (row.kind === 'link') {
        mangohudMode = 'elements';
        mangohudFocus = 0;
        renderMangohudView();
    } else if (row.kind === 'fix') {
        if (mangohudArmed === row.id) { clearMangohudArm(); feedback('launch'); runMangohudFix(row).catch(ignoreError); return; }
        clearMangohudArm();
        mangohudArmed = row.id;
        mangohudArmTimer = setTimeout(() => { mangohudArmed = null; mangohudArmTimer = null; if (settingsView === 'mangohud') renderMangohudView(); }, 3000);
        renderMangohudView();
    }
}

async function loadMangohudData() {
    const res = await window.launcher.getMangohudStatus({ refresh: true }).catch(() => ({ ok: false }));
    if (settingsView !== 'mangohud') return; // left meanwhile
    mangohudData = res || { ok: false };
    renderMangohudView();
}

function openMangohudView() {
    mangohudButtonStates = { cross: true }; // entered from the menu with ✕
    setSubviewFrame({ title: tr('menu.mangohud'), skeleton: true });
    $('settingsPanelHint').innerHTML = subviewHintRow([
        [null, 'settings.hintChange', '◀▶'], ['confirm', 'hint.select'], ['menu', 'hint.refresh'], ['back', 'hint.back'],
    ]);
    mangohudData = null;
    mangohudMode = 'main';
    mangohudFocus = 0;
    mangohudBusy = false;
    clearMangohudArm();
    loadMangohudData().catch(ignoreError);
}

function handleMangohudInput(gp) {
    const bs = mangohudButtonStates;
    const rows = () => mangohudViewRows(mangohudData, mangohudMode);
    const move = (d, rep) => {
        const n = rows().length;
        if (!n || mangohudBusy) return;
        mangohudFocus = stepIndex(mangohudFocus, d, n, rep);
        clearMangohudArm();
        feedback('nav', { repeated: rep });
        renderMangohudView();
    };
    const side = (d) => {
        const row = rows()[mangohudFocus];
        if (mangohudBusy || !row) return;
        if (row.kind === 'value') { feedback('nav'); selectMangohudRow(row, d, false); }
        else if (row.kind === 'toggle' && row.on !== d > 0) { feedback('nav'); selectMangohudRow(row); }
    };
    edgeRepeat(bs, 'up', gp.buttons[BTN.up]?.pressed, (rep) => move(-1, rep));
    edgeRepeat(bs, 'down', gp.buttons[BTN.down]?.pressed, (rep) => move(1, rep));
    edge(bs, 'left', gp.buttons[BTN.left]?.pressed, () => side(-1));
    edge(bs, 'right', gp.buttons[BTN.right]?.pressed, () => side(1));
    edge(bs, 'cross', gp.buttons[BTN.cross]?.pressed, () => {
        if (mangohudBusy) return;
        feedback('nav');
        selectMangohudRow(rows()[mangohudFocus]);
    });
    edge(bs, 'triangle', gp.buttons[BTN.triangle]?.pressed, () => {
        if (mangohudBusy) return;
        feedback('nav');
        loadMangohudData().catch(ignoreError);
    });
    edge(bs, 'cancel', gp.buttons[BTN.circle]?.pressed || gp.buttons[BTN.ps]?.pressed, () => {
        feedback('back');
        clearMangohudArm();
        if (mangohudMode === 'elements') {
            mangohudMode = 'main';
            mangohudFocus = Math.max(0, mangohudViewRows(mangohudData, 'main').findIndex((r) => r.id === 'elements'));
            renderMangohudView();
            return;
        }
        backToSettingsMenu(gp);
    });
}

/** The docked item list: the value (loaded once, lazily) and ◀▶ = the default off/on. */
function mangohudSummary() {
    if (!mangohudSummaryLoad) {
        mangohudSummaryLoad = window.launcher.getMangohudStatus().then((res) => {
            if (res && res.ok && !mangohudData) mangohudData = res;
            refreshSettingsItemsIfShown();
        }).catch(ignoreError);
    }
    return mangohudSummaryText(mangohudData && mangohudData.settings);
}

function stepMangohudDefault(d) {
    if (!mangohudData || !mangohudData.settings || mangohudData.settings.enabled === d > 0) return false;
    patchMangohud({ enabled: d > 0 }).catch(ignoreError);
    return true;
}

SETTINGS_VIEWS['mangohud'] = { open: openMangohudView, handle: handleMangohudInput, summary: mangohudSummary, step: stepMangohudDefault };
