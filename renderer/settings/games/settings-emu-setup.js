// Settings → Games → "Emulator setup" (lib/ipc/emu-setup-ipc.js): the game folder (one folder, one subfolder per system — the ES-DE /
// EmuDeck layout; the shared folder browser), the BIOS folder (+ back to the default), "Copy BIOS files now", "Refresh RetroArch lists",
// "Apply the game folder again" (when a sandbox cannot see it), then the checklist: per added emulator what is ready / still missing. An
// emulator's launcher menu opens it too ("Emulator setup"). Background: docs/dev/emu-setup.md#checklist

import { navList, stepIndex, syncEdge } from '../../controller/controller-edge.js';
import { currentTag, tr } from '../../i18n/i18n.js';
import { showStatus } from '../../toast.js';
import { $, emptyState, ignoreError, rawHtml, safeHtml } from '../../util.js';
import { createDirBrowser } from '../settings-dir-browse.js';
import { renderSubviewError, scrollSettingsFocusIntoView, setSubviewFrame } from '../settings-subview-kit.js';
import { SETTINGS_VIEWS, backToSettingsMenu, settingsView } from '../settings.js';

// The launchers the emulator setup serves — the launcher menu shows its row for these. = `emulatorIds` of `get-emu-setup`
// (lib/emu-setup/emu-systems.js `ROOT_EMULATOR_IDS` + RetroArch; test/settings/games/settings-emu-setup.test.js keeps them equal).
export const EMU_SETUP_LAUNCHER_IDS = ['duckstation', 'pcsx2', 'ppsspp', 'dolphin', 'cemu', 'ryujinx', 'melonds', 'retroarch'];

// The checklist's wording per check id and state (literal i18n keys; `seed` by its `by`) — lib/emu-setup/emu-setup-status.js builds them.
export const EMU_CHECK_TEXT = {
    folder: { todo: 'emu.folderTodo', ok: 'emu.folderOk', info: 'emu.folderEmpty' },
    access: { warn: 'emu.accessWarn' },
    retroBios: { ok: 'emu.retroBiosOk', info: 'emu.retroBiosNone' },
    cores: { todo: 'emu.coresTodo', ok: 'emu.coresOk' },
    bios: { ok: 'emu.biosOk', todo: 'emu.biosTodo' },
    keys: { ok: 'emu.keysOk', todo: 'emu.keysTodo', info: 'emu.keysInfo' },
    firmware: { ok: 'emu.firmwareOk', todo: 'emu.firmwareTodo' },
    seed: { seeded: 'emu.seedDone', own: 'emu.seedOwn', pending: 'emu.seedPending' },
};
const EMU_CHECK_MARK = { ok: '✓', warn: '⚠', todo: '○', info: 'ℹ' };

/** The i18n key of a checklist line (null: unknown check). Pure — tested. @param {{ id: string, state: string, params?: any }} check */
export function emuCheckKey(check) {
    const t = check && EMU_CHECK_TEXT[check.id];
    if (!t) return null;
    return (check.id === 'seed' ? t[check.params && check.params.by] : t[check.state]) || null;
}

export let emuSetupData = null; // null = loading; the `get-emu-setup` response
let emuSetupFocus = 0;
let emuSetupButtonStates = {};
let emuSetupBusy = null; // the row kind whose action runs ('root' | 'bios' | 'importBios' | 'scan' | 'apply')
let emuBrowseTarget = 'root'; // which folder the browser picks

// The shared folder browser — created lazily, on first use.
let emuSetupBrowser = null;
function getEmuSetupBrowser() {
    if (!emuSetupBrowser) {
        emuSetupBrowser = createDirBrowser({
            viewId: 'emu-setup',
            isPicked: (p) => !!emuSetupData && (emuBrowseTarget === 'bios' ? emuSetupData.biosDir : emuSetupData.romRoot) === p,
            pickedTagKey: 'lang.current',
            onPick: (p) => {
                emuSetupBrowser.close(null);
                applyEmuFolder(emuBrowseTarget, p).catch(ignoreError);
            },
            onClose: (gp) => {
                // ○/PS: sync the held buttons; after a choice (✕) the still held ✕ must not start a row at once.
                if (gp) syncEdge(emuSetupButtonStates, gp, ['cross', 'cancel']);
                else emuSetupButtonStates = { ...emuSetupButtonStates, cross: true };
                setSubviewFrame({ title: tr('menu.emu-setup'), hint: 'hint.select' });
                renderEmuSetupView();
            },
        });
    }
    return emuSetupBrowser;
}
const emuBrowserOpen = () => !!emuSetupBrowser && emuSetupBrowser.isOpen();

function browseEmuFolder(target, from) {
    emuBrowseTarget = target;
    getEmuSetupBrowser().open(from || null);
}

// The game folder / BIOS folder set (main creates, grants, copies — can take a few seconds: the row shows "working…").
async function applyEmuFolder(target, p) {
    if (emuSetupBusy) return;
    emuSetupBusy = target;
    renderEmuSetupView();
    const res = await (target === 'bios' ? window.launcher.setBiosDir(p) : window.launcher.setRomRoot(p)).catch(() => null);
    emuSetupBusy = null;
    if (!res || !res.ok) showStatus(tr(target === 'bios' ? 'toast.emuBiosDirFailed' : 'toast.emuRomRootFailed'), true);
    else if (target === 'bios') showStatus(tr('toast.emuBiosDirSet'));
    else showStatus(tr('toast.emuRomRootSet', { created: res.created || 0, bios: res.biosCopied || 0 }));
    if (settingsView === 'emu-setup') await loadEmuSetup();
}

// The one-press actions: the IPC call + the toast of its result.
const EMU_RUN = {
    importBios: {
        call: () => window.launcher.importBios(),
        toast: (r) => (r.copied ? tr('toast.emuBiosCopied', { copied: r.copied, found: r.found }) : tr('toast.emuBiosNone', { found: r.found })),
    },
    scan: { call: () => window.launcher.scanRetroarch(), toast: (r) => tr(r.started ? 'toast.emuScanStarted' : 'toast.emuScanNothing') },
    apply: { call: () => window.launcher.refreshEmuSetup(), toast: (r) => tr('toast.emuApplied', { granted: r.granted || 0 }) },
};

async function runEmuAction(kind) {
    if (emuSetupBusy) return;
    emuSetupBusy = kind;
    renderEmuSetupView();
    const res = await EMU_RUN[kind].call().catch(() => null);
    emuSetupBusy = null;
    if (!res || !res.ok) showStatus(tr('toast.emuActionFailed'), true);
    else showStatus(EMU_RUN[kind].toast(res));
    if (settingsView === 'emu-setup') await loadEmuSetup();
}

// The action rows: label, optional tag, the busy kind they show, ✕. `d` = the `get-emu-setup` response.
const EMU_SETUP_ACTIONS = {
    useSuggested: {
        label: (d) => `★ ${tr('sv.emuUseSuggested', { path: d.suggested.path })}`,
        tag: (d) => tr(d.suggested.exists ? 'wizard.gamesFound' : 'wizard.gamesNew'),
        busy: 'root',
        select: (d) => applyEmuFolder('root', d.suggested.path),
    },
    root: {
        label: (d) => `📁 ${tr('sv.emuRomRoot')}: ${d.romRoot || tr('sv.emuRomRootUnset')}`,
        tag: (d) => (d.romRoot && d.reachable === false ? tr('sv.emuRomRootUnreachable') : ''), // a sleeping NAS: no counts, not "empty"
        busy: 'root',
        select: (d) => browseEmuFolder('root', d.romRoot),
    },
    bios: {
        label: (d) => `💾 ${tr('sv.emuBiosDir')}: ${d.biosDir || '—'}`,
        tag: (d) => (d.biosDir && !d.biosDirCustom ? tr('sv.emuBiosDefault') : ''),
        busy: 'bios',
        select: (d) => browseEmuFolder('bios', d.biosDir),
    },
    biosReset: { label: () => `↩ ${tr('sv.emuBiosReset')}`, busy: 'bios', select: () => applyEmuFolder('bios', '') },
    importBios: { label: () => `⤵ ${tr('sv.emuImportBios')}`, busy: 'importBios', select: () => runEmuAction('importBios') },
    scan: {
        label: () => `🔄 ${tr('sv.emuScan')}`,
        tag: (d) => (d.scanning ? tr('sv.emuScanRunning') : ''),
        busy: 'scan',
        select: () => runEmuAction('scan'),
    },
    apply: { label: () => `🔓 ${tr('sv.emuApply')}`, busy: 'apply', select: () => runEmuAction('apply') },
};

/** The focusable rows: the actions that apply now, then one row per emulator. */
function emuSetupRows() {
    const setup = emuSetupData;
    if (!setup || !setup.ok) return [];
    const emus = Array.isArray(setup.emulators) ? setup.emulators : [];
    const kinds = [
        ...(!setup.romRoot && setup.suggested && setup.suggested.path ? ['useSuggested'] : []),
        'root', 'bios',
        ...(setup.biosDirCustom ? ['biosReset'] : []),
        ...(setup.biosDir ? ['importBios'] : []),
        ...(setup.romRoot && emus.some((e) => e.id === 'retroarch') ? ['scan'] : []),
        ...(setup.romRoot && emus.some((e) => e.checks.some((c) => c.id === 'access')) ? ['apply'] : []),
    ];
    return [...kinds.map((type) => ({ type })), ...emus.map((emu) => ({ type: 'emu', emu }))];
}

function emuActionHtml(type, focused) {
    const a = EMU_SETUP_ACTIONS[type];
    const d = emuSetupData;
    const tag = emuSetupBusy && emuSetupBusy === a.busy ? tr('sv.emuWorking') : (a.tag ? a.tag(d) : '');
    return safeHtml`<div class="settings-item${focused ? ' focused' : ''}"><span class="bt-name">${a.label(d)}</span>${
        tag ? rawHtml(` ${currentTag(tag)}`) : ''}</div>`;
}

function emuRowHtml(emu, focused) {
    const lines = emu.checks.map((c) => {
        const key = emuCheckKey(c);
        return key ? safeHtml`<div class="emu-check emu-check-${c.state}">${EMU_CHECK_MARK[c.state] || '·'} ${tr(key, c.params || {})}</div>` : '';
    });
    return safeHtml`<div class="settings-item emu-row${focused ? ' focused' : ''}"><span class="bt-name">${emu.name}</span>${rawHtml(lines.join(''))}</div>`;
}

function renderEmuSetupView() {
    if (emuBrowserOpen()) { emuSetupBrowser.render(); return; }
    const setup = emuSetupData;
    if (!setup) return; // the skeleton shows
    if (!setup.ok) { renderSubviewError(tr('sv.emuLoadFailed')); return; }
    const rows = emuSetupRows();
    if (emuSetupFocus >= rows.length) emuSetupFocus = Math.max(0, rows.length - 1);
    let html = safeHtml`<div class="changelog-para">${tr('sv.emuIntro')}</div>`;
    rows.forEach((row, i) => {
        if (row.type === 'emu' && (i === 0 || rows[i - 1].type !== 'emu')) html += safeHtml`<div class="settings-subhead">${tr('sv.emuChecklist')}</div>`;
        html += row.type === 'emu' ? emuRowHtml(row.emu, i === emuSetupFocus) : emuActionHtml(row.type, i === emuSetupFocus);
    });
    if (!rows.some((r) => r.type === 'emu')) html += emptyState(tr('sv.emuNone'));
    $('settingsContent').innerHTML = html;
    scrollSettingsFocusIntoView();
}

async function loadEmuSetup() {
    const res = await window.launcher.getEmuSetup().catch(() => null);
    if (settingsView !== 'emu-setup') return; // left meanwhile
    // Stored while browsing too (the browser's ○ draws it): the view re-entered during a slow listing has only this answer.
    emuSetupData = res && res.ok ? res : { ok: false };
    renderEmuSetupView();
}

function openEmuSetupView() {
    emuSetupButtonStates = { cross: true }; // entered with ✕ — not an immediate selection
    emuSetupFocus = 0;
    if (emuSetupBrowser) emuSetupBrowser.reset();
    setSubviewFrame({ title: tr('menu.emu-setup'), hint: 'hint.select', skeleton: true });
    emuSetupData = null;
    loadEmuSetup().catch(ignoreError);
}

function handleEmuSetupInput(gp) {
    if (emuBrowserOpen()) { emuSetupBrowser.handle(gp); return; }
    const rows = emuSetupRows();
    navList(gp, emuSetupButtonStates, {
        count: rows.length,
        move: (dir, repeated) => { emuSetupFocus = stepIndex(emuSetupFocus, dir, rows.length, repeated); renderEmuSetupView(); },
        onSelect: () => {
            const row = rows[emuSetupFocus];
            const action = row && EMU_SETUP_ACTIONS[row.type];
            if (action && emuSetupData && !emuSetupBusy) action.select(emuSetupData);
        },
        onBack: () => backToSettingsMenu(gp),
    });
}

// main's `emu-setup-changed` push (RetroArch's background scan finished): toast + the open view refreshed.
export function onEmuSetupChanged(data) {
    const scan = data && data.retroarchScan;
    if (scan) showStatus(tr(scan.ok ? 'toast.emuScanDone' : 'toast.emuScanFailed', { count: scan.scanned || 0 }), !scan.ok);
    if (settingsView === 'emu-setup') loadEmuSetup().catch(ignoreError);
}

SETTINGS_VIEWS['emu-setup'] = { open: openEmuSetupView, handle: handleEmuSetupInput };
