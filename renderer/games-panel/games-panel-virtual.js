// The Games panel's windowed (virtualized) display of a long list / grid: above `VIRT_THRESHOLD` rows only a window of `VIRT_HALF_WINDOW`
// rows around the focus goes into the DOM, the place of the skipped rows kept by a padding from the measured row pitch (`gamesVirtPitch*`,
// set by `afterGamesPanelRender`). Used by the ALL view (games-panel-unified.js) and the RetroArch system drill-down (games-panel-render.js —
// a 4,500-ROM system was drawn whole on every nav step). The pure helpers: test/games-panel/games-panel-virtual.test.js.

const VIRT_THRESHOLD = 300;    // below this many rows the full list goes into the DOM

const VIRT_HALF_WINDOW = 120;  // this many items around the focus in BOTH directions

// The actual height of a grid row / a list row in px (measured after rendering, for the padding of the skipped rows outside the window).
// 0 = not known yet.

export let gamesVirtPitchGrid = 0;
/** @param {typeof gamesVirtPitchGrid} v */
export function setGamesVirtPitchGrid(v) { gamesVirtPitchGrid = v; }

export let gamesVirtPitchList = 0;
/** @param {typeof gamesVirtPitchList} v */
export function setGamesVirtPitchList(v) { gamesVirtPitchList = v; }

// The [start, end) range of the windowed display from `n` items, `half` items in both directions around `center`. For a grid (`cols > 1`)
// aligned to FULL rows (start to the row start, end to the row end), so the place of the skipped rows can be filled by a whole number of row
// heights.

export function virtualWindow(n, center, half, cols) {
    cols = Math.max(1, cols);
    let start = Math.max(0, center - half);
    start -= start % cols;
    let end = Math.min(n, center + half + 1);
    end = Math.min(n, start + Math.ceil((end - start) / cols) * cols);
    return { start, end };
}

// Top/bottom padding (px) filling the place of the skipped rows — `pitch` = the height of one row including the gap (measured after
// rendering), 0 = not known yet (corrected after the measurement).

export function virtualPadding(start, end, total, cols, pitch) {
    cols = Math.max(1, cols);
    return {
        top: Math.floor(start / cols) * pitch,
        bottom: Math.ceil((total - end) / cols) * pitch,
    };
}

/**
 * The window of an `n`-row list / grid around row `center` (clamped to the rows), or null at or below `VIRT_THRESHOLD` (the whole list is
 * drawn). `virt` goes to `virtAttrs`.
 * @param {number} n @param {number} center @param {number} cols @param {boolean} grid
 * @returns {{ start: number, end: number, virt: { start: number, end: number, total: number, top: number, bottom: number } } | null}
 */
export function virtualSlice(n, center, cols, grid) {
    if (n <= VIRT_THRESHOLD) return null;
    const c = grid ? Math.max(1, cols) : 1;
    const { start, end } = virtualWindow(n, Math.max(0, Math.min(n - 1, center)), VIRT_HALF_WINDOW, c);
    const pad = virtualPadding(start, end, n, c, grid ? gamesVirtPitchGrid : gamesVirtPitchList);
    return { start, end, virt: { start, end, total: n, top: pad.top, bottom: pad.bottom } };
}

// `virt` (optional, windowed display — `virtualSlice`) is `{start,end,total,top,bottom}`: the `data-virt` attribute is for
// `afterGamesPanelRender()` (row height measurement + padding correction), the inline padding fills the place of the skipped rows.

export function virtAttrs(virt) {
    return virt
        ? ` data-virt="${virt.start},${virt.end},${virt.total}" style="padding-top:${virt.top}px;padding-bottom:${virt.bottom}px"`
        : '';
}

// Sets the padding of the skipped rows of the windowed (`data-virt="start,end,total"`) grid/list with the MEASURED row height
// (`pitch` = row + gap).
export function applyVirtPadding(el, cols, pitch) {
    const [start, end, total] = el.dataset.virt.split(',').map(Number);
    const pad = virtualPadding(start, end, total, cols, pitch);
    el.style.paddingTop = `${pad.top}px`;
    el.style.paddingBottom = `${pad.bottom}px`;
}
