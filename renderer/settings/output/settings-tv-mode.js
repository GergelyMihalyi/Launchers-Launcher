// Settings → TV mode → "Apps to close on controller start" subview: what `bin/tv-mode-enter.sh` closes / runs before a controller connection
// starts the launcher (`tvMode`; only then — not from the icon / at login; with `controllerAutostart` off a warning heads the list).
// Three groups: the CURRENTLY running flatpak apps + the already selected `closeFlatpak` ones (checkboxes, ✕ = on/off); the native process
// names `closeNative` (✕ = edit, "＋ Add program" = the on-screen keyboard, △ armed = remove — main validates every name: exact 15-char
// process name, no session-critical ones); the hand-written `preCommands` (✕ = show the whole line, △ armed = remove — a shell command is
// never ADDED from here, it stays a config.json edit). Every change saves at once; the `tv-mode-changed` answer brings back the saved
// lists. ▲▼ = row, ○/PS = back. Background: docs/dev/output-tv.md#closing-programs-on-entry

import { createArm } from '../../controller/armed-action-list.js';
import { BTN, edge, navList, stepIndex } from '../../controller/controller-edge.js';
import { btnGlyph, btnIcon } from '../../controller/controller-labels.js';
import { feedback } from '../../feedback.js';
import { currentTag, tr } from '../../i18n/i18n.js';
import { openKeyboard } from '../../keyboard/keyboard.js';
import { showStatus } from '../../toast.js';
import { $, emptyState, ignoreError, rawHtml, safeHtml } from '../../util.js';
import { scrollSettingsFocusIntoView, setSubviewFrame, subviewHint } from '../settings-subview-kit.js';
import { SETTINGS_VIEWS, backToSettingsMenu, settingsView } from '../settings.js';

export const tvModeState = {
    apps: /** @type {string[]} */ ([]),         // the merged, sorted flatpak appid list (running + selected)
    selected: /** @type {Set<string>} */ (new Set()), // the checked appids (`closeFlatpak`)
    running: /** @type {Set<string>} */ (new Set()),  // the running flatpak appids (badge)
    native: /** @type {string[]} */ ([]),       // `closeNative`
    nativeRunning: /** @type {Set<string>} */ (new Set()),
    commands: /** @type {string[]} */ ([]),     // `preCommands` (hand-written; here only shown + removed)
    autostartOff: false,                        // `controllerAutostart` is off → the list never runs (the warning line)
    focus: 0,
    loaded: false,
    buttonStates: /** @type {Record<string, boolean>} */ ({}),
};
// the row whose removal the 1st △ armed
const tvRemoveArm = createArm({ onExpire: () => { if (settingsView === 'tv-mode') renderTvModeView(); } });

/** @typedef {{ type: string, key: string, id?: string, name?: string, cmd?: string }} TvModeRow — type: flatpak | native | add-native | cmd */

/**
 * The navigable rows of the subview, in display order. Pure.
 * @param {{ apps: string[], native: string[], commands: string[] }} st
 * @returns {TvModeRow[]}
 */
export function tvModeRows(st) {
    return [
        ...st.apps.map((id) => ({ type: 'flatpak', key: `flatpak:${id}`, id })),
        ...st.native.map((name) => ({ type: 'native', key: `native:${name}`, name })),
        { type: 'add-native', key: 'add-native' },
        ...st.commands.map((cmd, i) => ({ type: 'cmd', key: `cmd:${i}:${cmd}`, cmd })),
    ];
}

async function loadTvModeData() {
    const [res, autostart] = await Promise.all([
        window.launcher.listTvModeApps().catch(() => null),
        window.launcher.getPref('controllerAutostart').catch(() => true),
    ]);
    if (settingsView !== 'tv-mode') return;
    const st = tvModeState;
    const list = (v) => (res && Array.isArray(v) ? v : []);
    const running = list(res && res.running);
    const selected = list(res && res.selected);
    st.running = new Set(running);
    st.selected = new Set(selected);
    // A refresh while the view is open keeps the rows already shown (an unchecked, not running app stays until the view is reopened).
    st.apps = [...new Set([...(st.loaded ? st.apps : []), ...running, ...selected])].sort();
    st.native = list(res && res.closeNative);
    st.nativeRunning = new Set(list(res && res.nativeRunning));
    st.commands = list(res && res.preCommands);
    st.autostartOff = autostart === false;
    st.loaded = true;
    renderTvModeView();
}

async function openTvModeView() {
    setSubviewFrame({ title: tr('menu.tv-mode'), hint: 'hint.toggle', skeleton: true });
    const st = tvModeState;
    st.buttonStates = { cross: true };
    st.focus = 0;
    st.loaded = false;
    disarmTvModeRemove();
    await loadTvModeData();
}

function tvModeHint(row) {
    const remove = safeHtml`<span>${rawHtml(btnIcon('menu'))} ${tr('sv.tvHintRemove')}</span>`;
    if (!row || row.type === 'flatpak') return subviewHint('hint.toggle');
    if (row.type === 'native') return subviewHint('sv.tvHintEdit') + remove;
    if (row.type === 'cmd') return subviewHint('sv.tvHintShow') + remove;
    return subviewHint('hint.select');
}

function tvModeRowHtml(row, focused) {
    const st = tvModeState;
    const armed = tvRemoveArm.isArmed(row.key);
    const cls = `settings-item${focused ? ' focused' : ''}${armed ? ' armed' : ''}`;
    const confirm = armed ? safeHtml` <span class="tag-warn">${tr('sv.tvRemoveConfirm', { btn: btnGlyph('menu') })}</span>` : '';
    if (row.type === 'flatpak') {
        const runTag = st.running.has(row.id) ? ` ${currentTag(tr('sv.tvRunning'))}` : '';
        return safeHtml`<div class="${cls}">${st.selected.has(row.id) ? '☑' : '☐'} <span class="bt-name">${row.id}</span>${rawHtml(runTag)}</div>`;
    }
    if (row.type === 'native') {
        const runTag = st.nativeRunning.has(row.name) ? ` ${currentTag(tr('sv.tvRunning'))}` : '';
        return safeHtml`<div class="${cls}">⏹ <span class="bt-name">${row.name}</span>${rawHtml(runTag)}${rawHtml(confirm)}</div>`;
    }
    if (row.type === 'add-native') return safeHtml`<div class="${cls}"><span class="bt-name">＋ ${tr('sv.tvAddNative')}</span></div>`;
    return safeHtml`<div class="${cls}">$ <span class="bt-name">${row.cmd}</span>${rawHtml(confirm)}</div>`;
}

function renderTvModeView() {
    const st = tvModeState;
    if (!st.loaded) return;
    const rows = tvModeRows(st);
    if (st.focus >= rows.length) st.focus = rows.length - 1;
    const head = (key) => safeHtml`<div class="settings-subhead">${tr(key)}</div>`;
    const off = tr('sv.tvAutostartOff', { item: tr('menu.controller-autostart') });
    let html = st.autostartOff ? safeHtml`<div class="settings-subhead"><span class="tag-warn">${off}</span></div>` : '';
    html += head('sv.tvFlatpakHead');
    if (!st.apps.length) html += emptyState(tr('sv.tvNoApps'));
    let lastType = 'flatpak';
    rows.forEach((row, i) => {
        if (row.type === 'native' || row.type === 'add-native') {
            if (lastType === 'flatpak') html += head('sv.tvNativeHead');
        } else if (row.type === 'cmd' && lastType !== 'cmd') {
            html += head('sv.tvCmdHead');
        }
        lastType = row.type === 'add-native' ? 'native' : row.type;
        html += tvModeRowHtml(row, i === st.focus);
    });
    if (!st.commands.length) html += head('sv.tvCmdHead');
    html += emptyState(tr('sv.tvCmdNote'));
    $('settingsContent').innerHTML = html;
    $('settingsPanelHint').innerHTML = tvModeHint(rows[st.focus]);
    scrollSettingsFocusIntoView();
}

function disarmTvModeRemove() {
    tvRemoveArm.clear();
}

// One save (`set-tv-mode`, fire-and-forget): the local lists change at once, the `tv-mode-changed` answer brings the saved ones back.
/** @param {{ closeFlatpak?: string[], closeNative?: string[], preCommands?: string[] }} patch */
function commitTvMode(patch) {
    const st = tvModeState;
    if (patch.closeFlatpak) st.selected = new Set(patch.closeFlatpak);
    if (patch.closeNative) st.native = patch.closeNative.slice();
    if (patch.preCommands) st.commands = patch.preCommands.slice();
    window.launcher.setTvMode(patch);
    renderTvModeView();
}

// The `tv-mode-changed` answer (renderer/ipc/settings-pushes.js): the saved lists replace the optimistic ones (main may have cut / rejected a name); a
// native name the RUNNING badge has not seen yet re-queries it.
export function applyTvModeChanged(payload) {
    if (settingsView !== 'tv-mode' || !payload || !tvModeState.loaded) return;
    const st = tvModeState;
    if (Array.isArray(payload.closeFlatpak)) st.selected = new Set(payload.closeFlatpak);
    if (Array.isArray(payload.closeNative)) st.native = payload.closeNative.slice();
    if (Array.isArray(payload.preCommands)) st.commands = payload.preCommands.slice();
    renderTvModeView();
    if (payload.ok && st.native.length) loadTvModeData().catch(ignoreError);
}

/** @param {string|null} current the edited name, or null for a new one */
function askTvNativeName(current) {
    const st = tvModeState;
    openKeyboard({
        title: tr('sv.tvNativeKbTitle'), initial: current || '', maxLength: 15, ownerStates: st.buttonStates,
        onCancel: () => { },
        onConfirm: (txt) => {
            const name = String(txt).trim();
            if (!name || name === current) return;
            const list = current ? st.native.map((n) => (n === current ? name : n)) : [...st.native, name];
            commitTvMode({ closeNative: list });
        },
    });
}

function selectTvModeRow(row) {
    const st = tvModeState;
    if (!row) return;
    disarmTvModeRemove();
    if (row.type === 'flatpak') {
        const next = new Set(st.selected);
        if (next.has(row.id)) next.delete(row.id);
        else next.add(row.id);
        commitTvMode({ closeFlatpak: [...next].sort() });
    } else if (row.type === 'native') {
        askTvNativeName(row.name);
    } else if (row.type === 'add-native') {
        askTvNativeName(null);
    } else if (row.type === 'cmd') {
        showStatus(row.cmd, false, { ms: 6000 });
    }
}

// △ on a native / command row: the first arms (3 s), the second removes it.
function removeTvModeRow(row) {
    const st = tvModeState;
    if (!row || (row.type !== 'native' && row.type !== 'cmd')) return;
    if (!tvRemoveArm.isArmed(row.key)) {
        tvRemoveArm.arm(row.key);
        feedback('nav');
        renderTvModeView();
        return;
    }
    disarmTvModeRemove();
    feedback('launch');
    if (row.type === 'native') commitTvMode({ closeNative: st.native.filter((n) => n !== row.name) });
    else commitTvMode({ preCommands: st.commands.filter((c) => c !== row.cmd) });
}

function handleTvModeInput(gp) {
    const st = tvModeState;
    const rows = tvModeRows(st);
    navList(gp, st.buttonStates, {
        count: st.loaded ? rows.length : 0,
        move: (d, repeated) => {
            st.focus = stepIndex(st.focus, d, rows.length, repeated);
            disarmTvModeRemove();
            renderTvModeView();
        },
        onSelect: () => { if (st.loaded) selectTvModeRow(rows[st.focus]); },
        onBack: () => { disarmTvModeRemove(); backToSettingsMenu(gp); },
    });
    edge(st.buttonStates, 'remove', gp.buttons[BTN.triangle]?.pressed, () => { if (st.loaded) removeTvModeRow(rows[st.focus]); });
}

SETTINGS_VIEWS['tv-mode'] = { open: openTvModeView, handle: handleTvModeInput };
