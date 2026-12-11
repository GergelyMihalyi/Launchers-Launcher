// Settings → Games → "Performance overlay" (MangoHud): the global default (on/off — a game can override it in its details view), the
// ready-made layout (FPS only / Compact bar / Detailed / Custom), position, size, background, the Custom layout's element switches (a
// second list inside the view), reset; below them the readiness of the host layer and of each emulator with the confirmed fixes (Vulkan
// renderer, the flatpak layer extension). A live preview beside the rows (settings-mangohud-preview.js). Every change is saved at once
// (`set-mangohud-settings`, main validates; the response carries the layout the preview draws). In the docked item list the row shows "On ·
// Compact bar" and ◀▶ turns the default off/on. The rows themselves (pure): settings-mangohud-rows.js. Background:
// docs/dev/mangohud.md#settings-view

import { createArm } from '../../controller/armed-action-list.js';
import { BTN, edge, edgeRepeat, stepIndex, edgePressed } from '../../controller/controller-edge.js';
import { btnGlyph } from '../../controller/controller-labels.js';
import { feedback } from '../../feedback.js';
import { refreshMangohudGames } from '../../games-panel/games-panel-mangohud.js';
import { tr } from '../../i18n/i18n.js';
import { showStatus } from '../../toast.js';
import { $, ignoreError, loadingBlock, rawHtml, safeHtml } from '../../util.js';
import { mangohudPreviewHtml } from './settings-mangohud-preview.js';
import { mangohudFixToast, mangohudStepOption, mangohudSummaryText, mangohudViewRows } from './settings-mangohud-rows.js';
import { renderSubviewError, scrollSettingsFocusIntoView, setSubviewFrame, subviewHintRow } from '../settings-subview-kit.js';
import { settingsSwitch } from '../settings-toggle.js';
import { SETTINGS_VIEWS, backToSettingsMenu, refreshSettingsItemsIfShown, settingsView } from '../settings.js';

export let mangohudData = null; // null = loading; the `get-mangohud-status` response (its `settings`/`layout` kept current after each change)
export let mangohudMode = 'main'; // 'main' | 'elements' (the Custom layout's element switches)
export let mangohudFocus = 0;
/** @param {typeof mangohudFocus} v */
export function setMangohudFocus(v) { mangohudFocus = v; }
// the row id armed by the first ✕ of a confirmed action
const mangohudArm = createArm({ onExpire: () => { if (settingsView === 'mangohud') renderMangohudView(); } });
let mangohudBusy = false;
let mangohudButtonStates = {};
let mangohudSummaryLoad = null; // the docked item list's lazy status load (once)

function mangohudRowHtml(row, focused) {
    const cls = `settings-item settings-row${focused ? ' focused' : ''}`;
    if (row.kind === 'toggle') {
        const note = row.note ? rawHtml(safeHtml`<span class="settings-row-value">${row.note}</span>`) : '';
        return safeHtml`<div class="${cls}"><span class="settings-row-main"><span class="settings-row-label">${row.label}</span>${note}${rawHtml(settingsSwitch(row.on))}</span></div>`;
    }
    if (row.kind === 'value') {
        const value = safeHtml`<span class="settings-row-value">${row.value}</span><span class="settings-row-mark">◀ ▶</span>`;
        return safeHtml`<div class="${cls}"><span class="settings-row-main"><span class="settings-row-label">${row.label}</span>${rawHtml(value)}</span></div>`;
    }
    const armed = row.kind === 'fix' && mangohudArm.isArmed(row.id);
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
        + safeHtml`<div class="mh-layout"><div class="mh-rows">${rawHtml(mangohudBusy ? loadingBlock('sm') : list)}</div>`
        + safeHtml`${rawHtml(mangohudPreviewHtml(mangohudData.layout, !!mangohudData.settings.enabled))}</div>`;
    scrollSettingsFocusIntoView();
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

const MANGOHUD_FIXES = {
    vulkan: (row) => window.launcher.setEmulatorVulkan(row.launcherId),
    install: (row) => window.launcher.installMangohudLayer(row.appId),
};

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
        if (mangohudArm.isArmed(row.id)) { mangohudArm.clear(); feedback('launch'); runMangohudFix(row).catch(ignoreError); return; }
        mangohudArm.arm(row.id);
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
    mangohudArm.clear();
    loadMangohudData().catch(ignoreError);
}

function handleMangohudInput(gp) {
    const bs = mangohudButtonStates;
    const rows = () => mangohudViewRows(mangohudData, mangohudMode);
    const move = (d, rep) => {
        const n = rows().length;
        if (!n || mangohudBusy) return;
        mangohudFocus = stepIndex(mangohudFocus, d, n, rep);
        mangohudArm.clear();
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
    edge(bs, 'cancel', edgePressed(gp, 'cancel'), () => {
        feedback('back');
        mangohudArm.clear();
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
