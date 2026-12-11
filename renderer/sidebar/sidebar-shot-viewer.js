// The sidebar games view's ZOOMED screenshot viewer (#sbShotOverlay, index.html): one screenshot over the whole screen, ◀▶ (+ the
// left stick) = the previous / next one of ALL the game's screenshots (the details' `screenshots.full` — the files the launcher /
// emulator saved itself, not only the three thumbnails), □ / △ = the shown one becomes the game's manual cover / background (main copies
// it into the override folder — lib/launchers/shared/cover-override.js), ✕ / ○ = close. A file that no longer loads (deleted meanwhile)
// shows a note instead of the image. Opened from sidebar-games.js (the thumbnails' focus zone);
// `homeView.overlays` (sidebar-home.js) lists it. Background: docs/dev/renderer/sidebar.md

import { createOverlay } from '../controller/overlay-lifecycle.js';
import { refreshSidebarGames } from './sidebar-games.js';
import { sbArtUrl } from './sidebar-strip-html.js';
import { BTN, edge, edgePressed, edgeRepeat, stepIndex } from '../controller/controller-edge.js';
import { activeControllerType, hintChipsHtml } from '../controller/controller-labels.js';
import { feedback } from '../feedback.js';
import { overrideKeyOk } from '../games-panel/games-panel-details.js';
import { tr } from '../i18n/i18n.js';
import { HOME_EDGE_KEYS, buttonStates } from '../state.js';
import { showStatus } from '../toast.js';
import { $, bumpFileUrl, ignoreError } from '../util.js';

// null | { name, entry, full: string[], index, failed: Set<number>, busy }
let shotView = null;

// The image formats main takes as a cover / background (its `OVERRIDE_EXT_RE`; a BMP screenshot is only viewable).
const SHOT_ART_EXT_RE = /\.(png|jpe?g|webp)$/i;

export const shotViewer = createOverlay({
    elementId: 'sbShotOverlay',
    // The opening ✕ is still held.
    enterStates: { cross: true },
    syncOnClose: () => ({ states: buttonStates, keys: HOME_EDGE_KEYS }),
    onOpen: (state) => { shotView = state; renderShotViewer(); },
    onClose: () => {
        shotView = null;
        const img = /** @type {HTMLImageElement} */ ($('sbShotImg'));
        if (img) img.removeAttribute('src');
    },
});

/** @param {{ name: string, full: string[], index: number, entry?: any }} opts `entry` = the game (key / kind / params) — the □ / △ target */
export function openShotViewer({ name, full, index, entry = null }) {
    const files = Array.isArray(full) ? full.filter((f) => typeof f === 'string' && f) : [];
    if (!files.length) return;
    shotViewer.open({
        name, entry, full: files, index: Math.max(0, Math.min(files.length - 1, index)), failed: new Set(), busy: false,
    });
}

/** Can the shown screenshot become the game's cover / background: a game with an override key, a loaded image of a taken format. */
function shotArtAllowed(v) {
    const e = v && v.entry;
    return !!(e && e.kind && overrideKeyOk(e.key) && !v.failed.has(v.index) && SHOT_ART_EXT_RE.test(v.full[v.index] || ''));
}

/** □ / △: the shown screenshot as the game's manual cover (`target` 'cover') or background ('hero'). */
function setShotArt(target) {
    const v = shotView;
    if (!v || v.busy || !shotArtAllowed(v)) return;
    const e = v.entry;
    v.busy = true;
    feedback('nav');
    const hero = target === 'hero';
    window.launcher.setArtFromScreenshot({ target, key: e.key, kind: e.kind, params: e.params || {}, name: e.name || '', path: v.full[v.index] })
        .then((res) => {
            const ok = !!(res && res.ok);
            showStatus(tr(ok ? (hero ? 'toast.heroSet' : 'toast.coverSet') : (hero ? 'toast.heroFailed' : 'toast.coverFailed')), !ok);
            if (!ok) return;
            bumpFileUrl(res.dest); // set again under the same name: a fresh URL, not the decoded old image
            refreshSidebarGames(); // the strips' covers + the selected game's details (its hero)
        })
        .catch(ignoreError)
        .finally(() => { v.busy = false; });
}

function renderShotViewer() {
    const v = shotView;
    if (!v) return;
    const img = /** @type {HTMLImageElement} */ ($('sbShotImg'));
    const i = v.index;
    const failed = v.failed.has(i);
    if (failed) {
        img.hidden = true;
        img.removeAttribute('src');
    } else {
        const src = sbArtUrl(v.full[i]);
        if (img.getAttribute('src') !== src) {
            // A file gone since the list was read: a note instead of a broken image.
            img.onerror = () => {
                v.failed.add(i);
                if (shotView === v && v.index === i) renderShotViewer();
            };
            img.src = src;
        }
        img.hidden = false;
        // The next one ready in the cache for a quick step.
        const next = v.full[i + 1];
        if (next) new Image().src = sbArtUrl(next);
    }
    img.setAttribute('aria-label', tr('sidebar.shotLabel', { i: i + 1, n: v.full.length }));
    $('sbShotStatus').textContent = failed ? tr('sidebar.shotFailed') : '';
    $('sbShotTitle').textContent = v.name || '';
    $('sbShotCounter').textContent = `${v.index + 1} / ${v.full.length}`;
    const hint = $('sbShotHint');
    hint.dataset.pad = activeControllerType();
    const art = shotArtAllowed(v) ? [['alt', 'sidebar.hintShotCover'], ['menu', 'sidebar.hintShotHero']] : [];
    hint.innerHTML = hintChipsHtml([[null, 'sidebar.hintShotStep', '◀▶'], ...art, ['back', 'hint.back']], 'sb-hint');
}

function stepShot(d, repeated) {
    const v = shotView;
    if (!v || v.full.length < 2) return;
    const next = stepIndex(v.index, d, v.full.length, repeated);
    if (next === v.index) return;
    v.index = next;
    feedback('nav', { repeated });
    renderShotViewer();
}

export function handleShotViewerInput(gp) {
    if (!shotView) return;
    const st = shotViewer.states;
    edgeRepeat(st, 'left', gp.buttons[BTN.left]?.pressed, (r) => stepShot(-1, r));
    edgeRepeat(st, 'right', gp.buttons[BTN.right]?.pressed, (r) => stepShot(1, r));
    edge(st, 'square', gp.buttons[BTN.square]?.pressed, () => setShotArt('cover'));
    edge(st, 'triangle', gp.buttons[BTN.triangle]?.pressed, () => setShotArt('hero'));
    const close = () => { feedback('back'); shotViewer.close(gp); };
    edge(st, 'cross', gp.buttons[BTN.cross]?.pressed, close);
    edge(st, 'cancel', edgePressed(gp, 'cancel'), close);
}
