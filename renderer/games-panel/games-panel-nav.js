// Games panel — the grid / list navigation math, pure: the letter jump (`nextLetterIndex`), the wrapping chip step (`nextInCycle`), a
// source's grid / list mode (`effectiveViewMode`) and the grid's arrow moves (`gridNavIndex`). No DOM, no state
// (test/games-panel/games-panel-nav.test.js). Background: docs/dev/games-panel.md#the-panel-ui

export function firstLetterOf(s) {
    return String(s == null ? '' : s).trim().charAt(0).toUpperCase();
}

// Letter jump: jumps to the START of the next initial-letter group in the `dir` (+1 / -1) direction. Down (dir<0): if we are not at the start
// of the current group, first there; from there to the start of the previous group. Empty/bad index -> unchanged.

export function nextLetterIndex(labels, fromIdx, dir) {
    const n = labels.length;
    if (!n) return 0;
    let i = Math.max(0, Math.min(n - 1, fromIdx));
    const cur = firstLetterOf(labels[i]);
    if (dir > 0) {
        for (let j = i + 1; j < n; j++) {
            if (firstLetterOf(labels[j]) !== cur) return j;
        }
        return n - 1;
    }
    // dir < 0
    let start = i;
    while (start - 1 >= 0 && firstLetterOf(labels[start - 1]) === cur) start--;
    if (start < i) return start; // we were not at the start of the group -> jump to the start of the group
    if (start === 0) return 0;
    const prev = firstLetterOf(labels[start - 1]);
    let j = start - 1;
    while (j - 1 >= 0 && firstLetterOf(labels[j - 1]) === prev) j--;
    return j;
}

// Wrapping step on a list (source filter chips). Unknown/missing `current` -> starts from the beginning of the list.

export function nextInCycle(list, current, dir) {
    if (!list.length) return current;
    let i = list.indexOf(current);
    if (i < 0) i = 0;
    return list[(i + dir + list.length) % list.length];
}

// The actual grid/list mode of source `id` per the `gamesViewMode` config key — the renderer-side mirror of `resolveGamesViewMode()` in
// `lib/prefs.js` (`lib/` and `renderer/` are separate runtimes, no shared require, see "Preload and the sandbox" in docs/dev/architecture.md).
// Missing/invalid entry -> `list` for `all`, `grid` for every other source (the default from BEFORE the switch existed).

export function effectiveViewMode(map, id) {
    const v = map && map[id];
    return v === 'grid' || v === 'list' ? v : (id === 'all' ? 'list' : 'grid');
}

// Grid navigation: optional `headRows` full-width rows above the grid + a grid of `nGames` cells (`cols` columns) + then
// `total - headRows - nGames` list rows (retro systems). Returns the new flat index by `dir` ('up'|'down'|'left'|'right'). From the head row
// down it steps to the start of the grid (or with an empty grid straight to the list); from the bottom edge of the grid down to the first
// list row; from the top of the list up back to the last grid row (or with an empty grid to the head row).

export function gridNavIndex(idx, dir, cols, nGames, total, headRows = 0) {
    cols = Math.max(1, cols);
    let i = Math.max(0, Math.min(total - 1, idx));
    if (i < headRows) {
        if (dir === 'down') return headRows < total ? headRows : i;
        return i; // ◀▶ of the head row is handled by the caller (sub-index within the row)
    }
    if (i < headRows + nGames) {
        const gi = i - headRows;
        if (dir === 'left') return gi % cols === 0 ? i : i - 1;
        if (dir === 'right') return (gi + 1 < nGames && (gi + 1) % cols !== 0) ? i + 1 : i;
        if (dir === 'up') {
            if (gi - cols >= 0) return i - cols;
            return headRows > 0 ? headRows - 1 : i;
        }
        if (dir === 'down') {
            const down = i + cols;
            if (down < headRows + nGames) return down;
            return (headRows + nGames) < total ? headRows + nGames : i; // last grid row -> first retro row
        }
        return i;
    }
    // retro list rows
    if (dir === 'up') {
        if (i - 1 >= headRows + nGames) return i - 1;
        if (nGames > 0) return headRows + nGames - 1;
        if (headRows > 0) return headRows - 1;
        return 0;
    }
    if (dir === 'down') return i + 1 < total ? i + 1 : i;
    return i;
}
