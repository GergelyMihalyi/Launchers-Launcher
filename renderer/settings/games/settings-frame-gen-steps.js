// The frame-generation setup wizard's three steps as data (Settings → Games → Frame generation): 1. lsfg-vk (install 2.x, remove a 1.x), 2.
// Lossless Scaling on Steam (owned, on the "lsfg-vk" beta branch → `lsfg-vk.dll`), 3. the emulators (Vulkan renderer; for a flatpak one the
// layer extension + DLL access) + the display row and the light mode. Pure: the status (`get-frame-gen-status`) → each step's rows and
// whether it is done. The view (settings-frame-gen.js) adds the step navigation. Background: docs/dev/frame-gen.md#the-setup-wizard

import { formatHz, frameGenFpsLimit } from '../../games-panel/games-panel-frame-gen.js';
import { tr } from '../../i18n/i18n.js';

/** The wizard's steps, in order. */
export const FRAME_GEN_WIZARD_STEPS = ['layer', 'lossless', 'apps'];

/** Whether a step is done. Pure. @param {any} data the status @param {string} step */
export function frameGenStepDone(data, step) {
    if (!data || !data.ok) return false;
    if (step === 'layer') return data.layerVersion === data.supportedVersion && !(data.legacy || []).length;
    if (step === 'lossless') return !!data.dll && !!data.lossless && data.lossless.dllName === 'lsfg-vk.dll';
    return (data.apps || []).filter((a) => !a.unsupported).every((a) => a.ready);
}

/** The first step that is not done (the wizard opens there), else the last one. Pure. */
export function firstOpenFrameGenStep(data) {
    const i = FRAME_GEN_WIZARD_STEPS.findIndex((s) => !frameGenStepDone(data, s));
    return i < 0 ? FRAME_GEN_WIZARD_STEPS.length - 1 : i;
}

/** @typedef {{ id: string, label: string, icon: string, armed?: boolean, appId?: string, launcherId?: string, name?: string, sectionKey?: string }} FrameGenRow */

/** Step 1: the host layer. */
function frameGenLayerRows(data, t) {
    /** @type {FrameGenRow[]} */
    const rows = [];
    const ok = data.layerVersion === data.supportedVersion;
    const key = ok ? 'sv.frameGenLayerOk' : (data.layerVersion ? 'sv.frameGenLayerOld' : 'sv.frameGenLayerNone');
    rows.push({ id: 'info', armed: false, icon: ok ? '✓' : '⚠', label: t(key, { version: data.layerVersion || '', supported: data.supportedVersion }) });
    if (!ok) rows.push({ id: 'install-lsfg', icon: '⬇', label: t('sv.frameGenInstallLsfg', { version: data.release || '' }) });
    const legacy = data.legacy || [];
    if (legacy.length) {
        const system = legacy.some((l) => l.scope === 'system');
        rows.push({ id: 'remove-legacy', icon: '🗑', label: t(system ? 'sv.frameGenRemoveLegacySystem' : 'sv.frameGenRemoveLegacy') });
    }
    return rows;
}

/** Step 2: Lossless Scaling on Steam. */
function frameGenLosslessRows(data, t) {
    /** @type {FrameGenRow[]} */
    const rows = [];
    const ls = data.lossless || {};
    if (!ls.installed) {
        rows.push({ id: 'info', armed: false, icon: '⚠', label: t('sv.frameGenLosslessNone') });
    } else if (ls.dllName !== 'lsfg-vk.dll') {
        rows.push({ id: 'info', armed: false, icon: '⚠', label: t('sv.frameGenLosslessBeta') });
    } else {
        rows.push({ id: 'info', armed: false, icon: '✓', label: t('sv.frameGenLosslessOk') });
    }
    if (data.dll) rows.push({ id: 'info', armed: false, icon: '•', label: t('sv.frameGenDll', { path: data.dll }) });
    if (!frameGenStepDone(data, 'lossless')) {
        rows.push({ id: 'open-steam', armed: false, icon: '▶', label: t(ls.installed ? 'sv.frameGenOpenSteam' : 'sv.frameGenOpenStore') });
    }
    return rows;
}

/** Step 3: one emulator's rows (ready / unsupported / the fixes in order: renderer, extension, DLL access). */
function frameGenAppRows(a, hostOk, t) {
    if (a.unsupported) return [{ id: 'info', armed: false, icon: '✕', label: t('sv.frameGenAppUnsupported', { name: a.name }) }];
    if (a.ready) {
        const key = a.pc ? 'sv.frameGenAppReadyPc' : (a.renderer ? 'sv.frameGenAppReady' : 'sv.frameGenAppReadyCheck');
        return [{ id: 'info', armed: false, icon: '✓', label: t(key, { name: a.name }) }];
    }
    /** @type {FrameGenRow[]} */
    const rows = [];
    const r = a.renderer;
    if (r && r.supported && !r.ok) {
        if (r.state === 'missing') rows.push({ id: 'info', armed: false, icon: '•', label: t('sv.frameGenAppNoConfig', { name: a.name }) });
        else rows.push({ id: 'vulkan', launcherId: a.launcherId, name: a.name, icon: '🎮', label: t('sv.frameGenAppVulkan', { name: a.name, current: r.label }) });
    }
    if (a.flatpak && a.branch && a.layerInstalled === false) {
        rows.push({ id: 'install', appId: a.appId, icon: '⬇', label: t('sv.frameGenAppInstall', { name: a.name, branch: a.branch }) });
    }
    if (a.flatpak && a.dllVisible === false) rows.push({ id: 'grant', appId: a.appId, icon: '🔓', label: t('sv.frameGenAppGrant', { name: a.name }) });
    if (!rows.length) {
        // nothing to fix here: the host is missing lsfg-vk 2.x / the DLL, or the sandbox check gave no answer
        rows.push({ id: 'info', armed: false, icon: '•', label: t(hostOk ? 'sv.frameGenAppUnknown' : 'sv.frameGenAppWaiting', { name: a.name }) });
    }
    return rows;
}

/** Step 3: the emulators, then the display row + the light mode. */
function frameGenAppsRows(data, t) {
    /** @type {FrameGenRow[]} */
    const rows = [];
    const hostOk = frameGenStepDone(data, 'layer') && !!data.dll;
    (data.apps || []).forEach((a) => rows.push(...frameGenAppRows(a, hostOk, t)));
    if (data.display && data.display.refresh) {
        const hz = data.display.refresh;
        rows.push({ id: 'info', armed: false, icon: '🖥', sectionKey: 'sv.frameGenOptions', label: t('sv.frameGenDisplay', {
            name: data.display.name, hz: formatHz(hz),
            fps2: frameGenFpsLimit(hz, 2), fps3: frameGenFpsLimit(hz, 3), fps4: frameGenFpsLimit(hz, 4),
        }) });
    }
    rows.push({ id: 'performance', armed: false, icon: '⚙', sectionKey: data.display && data.display.refresh ? undefined : 'sv.frameGenOptions',
        label: t('sv.frameGenPerformance', { state: t(data.performance ? 'settings.valueOn' : 'settings.valueOff') }) });
    return rows;
}

/**
 * A step's rows (without the step navigation). Pure (`t` = `tr`, overridable for tests).
 * @param {any} data the status @param {string} step
 * @returns {FrameGenRow[]}
 */
export function frameGenStepRows(data, step, t = tr) {
    if (!data || !data.ok) return [];
    if (step === 'layer') return frameGenLayerRows(data, t);
    if (step === 'lossless') return frameGenLosslessRows(data, t);
    return frameGenAppsRows(data, t);
}
