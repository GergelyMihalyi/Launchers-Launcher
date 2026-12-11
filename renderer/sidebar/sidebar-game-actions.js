// The selected game's BUTTONS + SCREENSHOTS focus zone — the same under the classic strip (sidebar-games.js, ▼ from the strip) and on
// the game page (sidebar-game-page.js): ◀▶ over the buttons, ▶ past the last one = the screenshot thumbnails, ◀ from the first thumbnail
// = back to the last button (a held repeat does not cross between the two); ✕ = the focused button (launch / the game's launcher / back to
// the running game) or the zoomed screenshot viewer. `st` = the view's own focus state `{ zone, action, shot }` (zone 'actions' | 'shots',
// anything else = the strip: ✕ is then the first button). Background: docs/dev/renderer/sidebar.md

import { sbDetailsCache, sbTileShotSlots, sidebarGameFacts } from './sidebar-game-details.js';
import { openShotViewer } from './sidebar-shot-viewer.js';
import { sbGameActions } from './sidebar-strip-html.js';
import { feedback } from '../feedback.js';
import { launchLauncher, launchRecentGame, resumeRunningGame } from '../launching.js';

/** @typedef {{ zone: string, action: number, shot: number }} GameZoneState */

/**
 * After the tile or its details changed: the button index kept within the tile's buttons, the screenshot index within its thumbnails
 * (none any more → the buttons). False = the tile has no buttons at all (the caller puts the focus back on the strip).
 * @param {GameZoneState} st
 */
export function clampGameZone(st, tile) {
    const nAct = sbGameActions(tile).length;
    if (!nAct) return false;
    if (st.action >= nAct) st.action = nAct - 1; // a tile with fewer buttons came under the focus (a session's resume tile)
    if (st.zone === 'shots') {
        const n = sbTileShotSlots(tile).length;
        if (!n) { st.zone = 'actions'; st.action = 0; } else if (st.shot >= n) st.shot = n - 1;
    }
    return true;
}

/**
 * ◀▶ inside the zone: true = moved, null = blocked (the end of the buttons / of the thumbnails).
 * @param {GameZoneState} st
 */
export function stepGameZone(st, tile, dx, repeated = false) {
    if (!dx) return null;
    if (st.zone === 'shots') {
        const next = st.shot + dx;
        if (next < 0) {
            if (repeated) return null;
            st.zone = 'actions';
            st.action = Math.max(0, sbGameActions(tile).length - 1);
            return true;
        }
        if (next >= sbTileShotSlots(tile).length) return null;
        st.shot = next;
        return true;
    }
    const next = st.action + dx;
    if (next >= sbGameActions(tile).length && !repeated && sbTileShotSlots(tile).length) { st.zone = 'shots'; st.shot = 0; return true; }
    if (next < 0 || next >= sbGameActions(tile).length) return null;
    st.action = next;
    return true;
}

/**
 * ✕ in the zone (or on the strip: the first button).
 * @param {GameZoneState} st
 */
export function activateGameZone(st, tile) {
    if (st.zone === 'shots') {
        const slot = sbTileShotSlots(tile)[st.shot];
        const shots = sidebarGameFacts(sbDetailsCache.get(tile.entry.key)).screenshots;
        if (!slot || !shots) return;
        feedback('nav');
        openShotViewer({ name: tile.entry.name, full: shots.full, index: slot.start, entry: tile.entry });
        return;
    }
    const action = sbGameActions(tile)[st.zone === 'actions' ? st.action : 0];
    if (!action) return;
    if (action.id === 'resume') resumeRunningGame();
    else if (action.id === 'launcher') launchLauncher(action.launcherId);
    else launchRecentGame(tile.entry);
}

/** The ✕ hint chip of the zone. @param {GameZoneState} st */
export function gameZoneHint(st) {
    return ['confirm', st.zone === 'shots' ? 'sidebar.hintZoom' : 'sidebar.hintSelect'];
}
