// The game details view's "Frame generation" row (lsfg-vk, Lossless Scaling): the game's multiplier (Off / 2× / 3× / 4×, ✕ steps it) and
// whether its emulator is set up for it (`get-frame-gen-status`; the fixes live in Settings → Games → Frame generation). For the games that
// take launch options (path-based launches) — the key is the SAME (`gameOptionsKey`) — and the Heroic, Steam and RecompLauncher games. A PC
// game gets no "slows down" warning; a Heroic / Steam one gets an "FPS cap" row instead (base FPS = refresh ÷ multiplier, on by default,
// main sets it at launch — lib/frame-gen/frame-gen-rules.js `fpsCapEnv`). While a multiplier is on, every game also gets a "Flow scale" row
// (100% → 75% → 50% → 25%: the resolution lsfg-vk estimates the motion at — lower is lighter, less precise). The display's refresh rate
// caps the useful multiplier (`frameGenTooFast`; also used by settings-frame-gen.js): game fps × multiplier above it makes the emulator
// wait for the display, so the game slows down. Not set up → a second row opens the setup wizard (Settings → Games → Frame generation). A
// game whose next launch goes without its env (`get-frame-gen` `envBlocked`: RecompLauncher asks for the game's setup first) says so on the
// row, when it is switched on and when it is launched from the details (`frameGenLaunchNotice`). Also the cover BADGE (bottom right) of
// every game with frame generation on — the games panel cells and the sidebar strips (`frameGenBadge`, `frameGenGames`): Lossless Scaling's
// logo from the user's Steam cache (`get-frame-gen-games` `badge`), our own duck when the cache has none. Background: docs/dev/frame-gen.md

import { retroarchRomKey } from '../../shared/game-key.js';
import { tr } from '../i18n/i18n.js';
import { openFrameGenWizardFor } from '../settings/games/settings-frame-gen.js';
import { showStatus } from '../toast.js';
import { ignoreError, safeHtml } from '../util.js';
import { rerenderCoverBadges } from './games-panel-badges.js';
import { closeGameDetails } from './games-panel-details.js';
import { closeGamesPanel, gamesPanel } from './games-panel.js';

/** The ✕ cycle of the row (0 = off). */
const FRAME_GEN_STEPS = [0, 2, 3, 4];

/** The ✕ cycle of the flow scale row (1 = the lsfg-vk default) — mirror of lib/frame-gen/lsfg-vk.js `LSFG_FLOW_SCALES`. */
export const FRAME_GEN_FLOW_SCALES = [1, 0.75, 0.5, 0.25];

/** The game fps the warning assumes: most emulated consoles target 60 (NTSC). */
const FRAME_GEN_GAME_FPS = 60;

export let frameGenRow = null; // null = no row; { key, launcherId, multiplier: number|null (loading), ready, unsupported, refresh: number|null,
/** @param {typeof frameGenRow} v */
export function setFrameGenRow(v) { frameGenRow = v; }
//                           pc: boolean (a PC game — no slowdown warning), cappable: boolean (the FPS cap row), fpsCap: boolean,
//                           flowScale: number (1 = default), envBlocked: string (why its next launch goes without it, '' = it does not) }

/** The launchers of PC games — no "slows down" warning (mirror of lib/launch/game-launch-env.js `PC_GAME_LAUNCHERS`). RecompLauncher: whether
 *  a recomp slows down when the display holds it back is not measured — no warning until it is (user decision, 2026-12-06). */
export const FRAME_GEN_PC_LAUNCHERS = ['heroic', 'steam', 'recomplauncher'];
/** The PC launchers whose games take the base-FPS cap (DXVK / vkd3d-proton env — a native Vulkan recomp does not read it). */
export const FRAME_GEN_FPS_CAP_LAUNCHERS = ['heroic', 'steam'];
export let frameGenGames = {}; // { <game key>: multiplier } — every game with frame generation on (the cover badge)

/** The fallback badge (our own drawing) — when Steam's cache has no Lossless Scaling logo. */
const FRAME_GEN_DUCK_SRC = 'assets/icons/frame-gen-duck.svg';
/** Lossless Scaling's logo (a `file://` URL into the Steam cache, from main — never shipped in the repo) or `null`. */
let frameGenLogoSrc = null;

/** The highest game fps a multiplier still fits on a display (60 Hz, 2× → 30). Pure. @param {number} refresh @param {number} multiplier */
export function frameGenFpsLimit(refresh, multiplier) {
    return Math.round(refresh / multiplier);
}

/** Whether a 60 fps game × the multiplier exceeds the display's refresh rate (1% tolerance: 119.88 Hz still takes 2×). Pure. */
export function frameGenTooFast(refresh, multiplier) {
    if (!refresh || !multiplier) return false;
    return multiplier * FRAME_GEN_GAME_FPS > refresh * 1.01;
}

/** A refresh rate for display: 120 → "120", 59.94 → "59.94". Pure. @param {number} refresh */
export function formatHz(refresh) {
    return String(Math.round(refresh * 100) / 100);
}

/** The next multiplier of the ✕ cycle. Pure. @param {number} cur */
export function nextFrameGenMultiplier(cur) {
    const i = FRAME_GEN_STEPS.indexOf(cur);
    return FRAME_GEN_STEPS[(i + 1) % FRAME_GEN_STEPS.length];
}

/** The next flow scale of the ✕ cycle (an unknown value → the default's successor). Pure. @param {number} cur */
export function nextFrameGenFlowScale(cur) {
    const i = FRAME_GEN_FLOW_SCALES.indexOf(cur);
    return FRAME_GEN_FLOW_SCALES[(Math.max(i, 0) + 1) % FRAME_GEN_FLOW_SCALES.length];
}

/** The launcher whose sandbox runs the game: a custom ROM source's own launcher, otherwise the source itself. Pure. */
export function frameGenLauncherId(entry) {
    if (!entry) return '';
    if (entry.kind === 'custom') return (entry.params && entry.params.launcherId) || '';
    return entry.kind || '';
}

/** The row's label. Pure (`t` = `tr`, overridable for tests). */
export function frameGenRowLabel(row, t = tr) {
    const head = t('games.detailsFrameGen');
    if (!row || row.multiplier === null) return `${head}: …`;
    const value = row.multiplier ? `${row.multiplier}×` : t('games.frameGenOff');
    let note = '';
    if (row.unsupported) note = ` — ${t('games.frameGenUnsupported')}`;
    else if (row.multiplier && row.ready === false) note = ` — ${t('games.frameGenNotReady')}`;
    else if (row.multiplier && row.envBlocked === 'setup') note = ` — ${t('games.frameGenAfterSetup')}`;
    else if (!row.pc && frameGenTooFast(row.refresh, row.multiplier)) note = ` — ${t('games.frameGenTooFast', { hz: formatHz(row.refresh) })}`;
    return `${head}: ${value}${note}`;
}

/** Called when the details view opens: loads the game's multiplier + its emulator's readiness, then `rerender()`. */
export function loadFrameGenRow(entry, key, isCurrent, rerender) {
    frameGenRow = null;
    if (!key) return;
    const launcherId = frameGenLauncherId(entry);
    frameGenRow = {
        key, launcherId, multiplier: null, ready: null, unsupported: false, refresh: null,
        pc: FRAME_GEN_PC_LAUNCHERS.includes(launcherId), cappable: FRAME_GEN_FPS_CAP_LAUNCHERS.includes(launcherId), fpsCap: true, flowScale: 1,
        envBlocked: '',
    };
    const row = frameGenRow;
    Promise.all([
        window.launcher.getFrameGen(key).catch(() => null),
        window.launcher.getFrameGenStatus().catch(() => null),
    ]).then(([game, status]) => {
        if (row !== frameGenRow || !isCurrent()) return;
        row.multiplier = game && game.ok ? Number(game.multiplier) || 0 : 0;
        row.fpsCap = !(game && game.ok && game.fpsCap === false);
        row.envBlocked = game && game.ok && typeof game.envBlocked === 'string' ? game.envBlocked : '';
        const flow = game && game.ok ? Number(game.flowScale) : 1;
        row.flowScale = FRAME_GEN_FLOW_SCALES.includes(flow) ? flow : 1;
        const app = status && status.ok ? (status.apps || []).find((a) => a.launcherId === launcherId) : null;
        row.ready = app ? !!app.ready : (status && status.ok ? false : null);
        row.unsupported = !!(app && app.unsupported);
        row.refresh = status && status.display ? Number(status.display.refresh) || null : null;
        rerender();
    }).catch(ignoreError);
}

/** ✕ on the row: the next multiplier is saved; switched on for a not-ready emulator, the toast says where to set it up. */
export function stepFrameGenRow(rerender) {
    const row = frameGenRow;
    if (!row || row.multiplier === null) return;
    const next = nextFrameGenMultiplier(row.multiplier);
    window.launcher.setFrameGen(row.key, next).then((res) => {
        if (!res || !res.ok) { showStatus(tr('toast.frameGenFailed'), true); return; }
        row.multiplier = Number(res.multiplier) || 0;
        if (row.multiplier) frameGenGames[row.key] = row.multiplier; else delete frameGenGames[row.key];
        rerenderCoverBadges();
        if (row.multiplier && row.ready === false) showStatus(tr('toast.frameGenNotReady'), true, { ms: 4500 });
        else if (row.multiplier && row.envBlocked === 'setup') showStatus(tr('toast.frameGenAfterSetup'), true, { ms: 6000 });
        else if (!row.pc && frameGenTooFast(row.refresh, row.multiplier)) {
            showStatus(tr('toast.frameGenTooFast', {
                n: row.multiplier, hz: formatHz(row.refresh), fps: frameGenFpsLimit(row.refresh, row.multiplier),
            }), true, { ms: 6000 });
        } else showStatus(row.multiplier ? tr('toast.frameGenOn', { n: row.multiplier }) : tr('toast.frameGenOff'));
        rerender();
    }).catch(ignoreError);
}

/** The toast of a launch from the details view whose frame generation is on but held back this time ('' = none). Pure (`t` = `tr`). */
export function frameGenLaunchNotice(t = tr) {
    return frameGenRow && frameGenRow.multiplier && frameGenRow.envBlocked === 'setup' ? t('toast.frameGenAfterSetup') : '';
}

/** The FPS cap row's label: "FPS cap: On (60 fps)" — the value from the current display, `?` while unknown. Pure. */
export function frameGenFpsCapLabel(row, t = tr) {
    const head = t('games.frameGenFpsCap');
    if (!row.fpsCap) return `${head}: ${t('settings.valueOff')}`;
    const fps = row.refresh && row.multiplier ? frameGenFpsLimit(row.refresh, row.multiplier) : '?';
    return `${head}: ${t('games.frameGenFpsCapOn', { fps })}`;
}

/** ✕ on the FPS cap row: switched on / off. */
export function stepFrameGenFpsCap(rerender) {
    const row = frameGenRow;
    if (!row || row.multiplier === null) return;
    window.launcher.setFrameGenFpsCap(row.key, !row.fpsCap).then((res) => {
        if (!res || !res.ok) { showStatus(tr('toast.frameGenFailed'), true); return; }
        row.fpsCap = res.on === true;
        showStatus(tr(row.fpsCap ? 'toast.frameGenFpsCapOn' : 'toast.frameGenFpsCapOff'));
        rerender();
    }).catch(ignoreError);
}

/** The flow scale row's label: "Flow scale: 75%", the default marked. Pure. */
export function frameGenFlowScaleLabel(row, t = tr) {
    const pct = Math.round((row.flowScale || 1) * 100);
    return `${t('games.frameGenFlowScale')}: ${pct}%${pct === 100 ? ` (${t('games.frameGenFlowScaleDefault')})` : ''}`;
}

/** ✕ on the flow scale row: the next value of the cycle is saved. */
export function stepFrameGenFlowScale(rerender) {
    const row = frameGenRow;
    if (!row || row.multiplier === null) return;
    window.launcher.setFrameGenFlowScale(row.key, nextFrameGenFlowScale(row.flowScale)).then((res) => {
        if (!res || !res.ok) { showStatus(tr('toast.frameGenFailed'), true); return; }
        row.flowScale = Number(res.flowScale) || 1;
        showStatus(row.flowScale === 1
            ? tr('toast.frameGenFlowScaleDefault')
            : tr('toast.frameGenFlowScale', { pct: Math.round(row.flowScale * 100) }));
        rerender();
    }).catch(ignoreError);
}

/** The details view's frame-generation rows: the multiplier, + its flow scale and the FPS cap of a Heroic / Steam game while it is on, + "Set up…"
 *  while it is on but the launcher is not ready. */
export function frameGenDetailsActions(t = tr) {
    if (!frameGenRow) return [];
    const rows = [{ id: 'framegen', label: frameGenRowLabel(frameGenRow, t) }];
    if (frameGenRow.multiplier && !frameGenRow.unsupported) {
        rows.push({ id: 'framegen-flow', label: frameGenFlowScaleLabel(frameGenRow, t) });
    }
    if (frameGenRow.cappable && frameGenRow.multiplier) rows.push({ id: 'framegen-fpscap', label: frameGenFpsCapLabel(frameGenRow, t) });
    if (frameGenRow.multiplier && frameGenRow.ready === false && !frameGenRow.unsupported) {
        rows.push({ id: 'framegen-setup', label: t('games.frameGenSetup') });
    }
    return rows;
}

/** "Set up…" in the details view: the game's emulator's wizard opens in Settings (the details view and the Games panel close — they
 * sit above it). */
export function openFrameGenSetup(gp) {
    const launcherId = frameGenRow ? frameGenRow.launcherId : null;
    closeGameDetails(gp);
    if (gamesPanel.isOpen()) closeGamesPanel(gp);
    openFrameGenWizardFor(launcherId);
}

/** The frame-generation key of a games-panel row: RetroArch by ROM path (as the launch options), otherwise its favorite key. Pure. */
export function frameGenRowKey(row, favKey) {
    const launch = row && (row.launch || (row.kind ? { kind: row.kind, params: row.params } : null));
    if (launch && launch.kind === 'retroarch') return launch.params && launch.params.path ? retroarchRomKey(launch.params.path) : '';
    return favKey || '';
}

/** The badge of a cover (bottom right) when the game has frame generation on, else ''. `.fg-logo` crops the duck out of the logo
 *  (the Steam logo is 640×360, the duck its left part — styles/16-cover-badges.css). */
export function frameGenBadge(key) {
    if (!key || !frameGenGames[key]) return '';
    return frameGenLogoSrc
        ? safeHtml`<img class="fg-duck fg-logo" src="${frameGenLogoSrc}" alt="" aria-hidden="true">`
        : `<img class="fg-duck" src="${FRAME_GEN_DUCK_SRC}" alt="" aria-hidden="true">`;
}

/** Loads the games with frame generation on (startup), then redraws the covers. */
export async function refreshFrameGenGames() {
    const res = await window.launcher.getFrameGenGames().catch(() => null);
    if (!res || !res.ok) return;
    frameGenGames = res.games || {};
    frameGenLogoSrc = typeof res.badge === 'string' && res.badge.startsWith('file://') ? res.badge : null;
    rerenderCoverBadges();
}

/** Tests: the row + the configured games + the launcher logo at once. */
export function setFrameGenState(row, games, logo = null) { frameGenRow = row; frameGenGames = games || {}; frameGenLogoSrc = logo; }
