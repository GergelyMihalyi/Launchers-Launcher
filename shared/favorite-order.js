// @ts-check
// The order of the pinned favorites — ONE rule for the main process (lib/recent/favorite-games.js: the stored order) and the renderer
// (renderer/sidebar/sidebar-favorites.js: the draft while a tile is being moved). An ES module: the renderer imports it, the main
// process require()s it (require(esm)).

/**
 * `list` in the order of `keys`: an entry the keys do not name stays in FRONT (in its own order — a pin that arrived meanwhile is the
 * newest), an unknown / repeated key is ignored. No keys → the list itself. Pure.
 * @template {{ key: string }} T @param {T[]} list @param {readonly string[] | null | undefined} keys @returns {T[]}
 */
export function orderFavoritesByKeys(list, keys) {
    if (!keys) return list;
    const byKey = new Map(list.map((e) => [e.key, e]));
    const named = [];
    const seen = new Set();
    for (const k of keys) {
        if (!byKey.has(k) || seen.has(k)) continue;
        seen.add(k);
        named.push(byKey.get(k));
    }
    return [...list.filter((e) => !seen.has(e.key)), ...named];
}
