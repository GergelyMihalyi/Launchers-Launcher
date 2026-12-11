// The generic list subview of the Settings panel: the shared skeleton of a "load → rows → ▲▼ / ✕ / ○" subview — the frame (title + hint),
// the entry edge state (`{ cross: true }`), the stale-answer guard, the query-error and empty views, keeping the focus on the same row when
// the data changes, scrolling the focus into view, ○/PS back to the menu, and optionally 2-step (armed) rows. A list subview = one
// `createListSubview({ … })` call; its file keeps only what differs (its rows, a row's HTML, what ✕ does). Background:
// docs/dev/renderer/settings.md#list-subviews

import { createArmedActionList } from '../controller/armed-action-list.js';
import { BTN, edge, edgeRepeat, navList, stepIndex, edgePressed } from '../controller/controller-edge.js';
import { forwardClientError, summarizeError } from '../errors.js';
import { feedback } from '../feedback.js';
import { tr } from '../i18n/i18n.js';
import { $, emptyState, esc, ignoreError, loadingBlock, safeHtml, rawHtml } from '../util.js';
import { moveFocusedRow, renderFlatSections, renderSubviewError, scrollSettingsFocusIntoView, setSubviewFrame } from './settings-subview-kit.js';
import { backToSettingsMenu, settingsView } from './settings.js';

/**
 * Where the focus goes when the rows change: onto the row with the same key (with `keyOf`), else the old index clamped to the list. Pure.
 * @param {any[]} rows @param {number} prevIndex @param {string|null} prevKey @param {((row: any) => string)|undefined} keyOf
 * @returns {number}
 */
export function listFocusAfter(rows, prevIndex, prevKey, keyOf) {
    if (!rows.length) return 0;
    if (keyOf && prevKey != null) {
        const i = rows.findIndex((r) => keyOf(r) === prevKey);
        if (i !== -1) return i;
    }
    return Math.max(0, Math.min(prevIndex, rows.length - 1));
}

/**
 * @typedef {{ gp: any, data: any, render: () => void, reload: () => Promise<void>, setFocus: (i: number) => void }} ListSubviewCtx
 * @typedef {{ title: string, items: any[], ok?: boolean, note?: string, emptyText?: string }} ListSubviewSection
 */

/**
 * @param {Object} cfg
 * @param {string} cfg.id the `settingsView` id (`SETTINGS_VIEWS[id]`)
 * @param {string} [cfg.titleKey] default `menu.<id>`
 * @param {string|null|(() => string)} [cfg.hint] the confirming verb's tr key (default 'hint.select'); null = ▲▼ + back only; a function =
 *   the whole hint HTML
 * @param {() => Promise<any>} [cfg.load] the data (also on `reload()`); `{ ok: false }` or a rejection → the error view (`errorKey`)
 * @param {string} [cfg.errorKey] default 'sv.diagQueryFailed'
 * @param {(data: any) => any[]} [cfg.rows] the focusable rows (default: `data.items`)
 * @param {(data: any) => ListSubviewSection[]} [cfg.sections] instead of `rows`: titled sections with one flat focus (`renderFlatSections`)
 * @param {(row: any, i: number, rows: any[], data: any) => string} [cfg.rowHtml] the INSIDE of a row's `.settings-item` (armed rows draw
 *   themselves; in `sections` only the row is passed)
 * @param {(row: any) => string} [cfg.rowClass] extra classes of a row
 * @param {(data: any, rows: any[]) => string} [cfg.head] HTML above the rows (also above the empty state)
 * @param {(data: any, rows: any[]) => string} [cfg.foot] HTML below the rows
 * @param {string|((data: any) => string)} [cfg.empty] no rows: the empty state's tr key, or its whole HTML
 * @param {(rows: any[], data: any) => number} [cfg.initialFocus] after every load (default: the first row on open, the old one on a reload)
 * @param {(row: any) => string} [cfg.keyOf] keeps the focus on the same row when the data changes (`setData`, a reload)
 * @param {(row: any, ctx: ListSubviewCtx) => void} [cfg.onSelect] the cross button (plain rows): the focused row, or null on an empty / failed list (a
 *   "✕ = refresh" view reloads then too); not while the first answer is pending
 * @param {{ onConfirm: (row: any) => void, onImmediate?: (row: any) => void, isRowArmed?: (row: any) => boolean }} [cfg.armed] 2-step rows
 *   (util.js `createArmedActionList`: the 1st ✕ arms, the 2nd executes; the rows are `{ id, label | labelKey, icon?, sectionKey? }`)
 * @param {() => boolean} [cfg.busy] an action is running: ✕ is ignored and the rows give way to `busyHtml`
 * @param {() => string} [cfg.busyHtml] default `loadingBlock('sm')`
 * @param {(gp: any, states: Record<string, any>, ctx: ListSubviewCtx) => void} [cfg.input] the view's extra buttons (L2/R2, □ …)
 * @param {() => void} [cfg.onOpen] resets the view's own state before the first render
 */
export function createListSubview(cfg) {
    const { id, load, keyOf } = cfg;
    let data = null;
    let loaded = false; // false = the first answer is still pending (the frame shows the loader)
    let failed = false;
    let focus = 0;
    /** @type {Record<string, any>} */
    let states = {};
    const armedList = cfg.armed ? createArmedActionList({
        rows: () => rows(),
        onConfirm: cfg.armed.onConfirm,
        onImmediate: cfg.armed.onImmediate,
        isRowArmed: cfg.armed.isRowArmed,
        rerender: () => render(),
        isStillOpen: () => settingsView === id,
    }) : null;

    const isOpen = () => settingsView === id;
    /** @returns {ListSubviewSection[]|null} */
    const sections = () => (cfg.sections && loaded && !failed ? cfg.sections(data) : null);

    /** @returns {any[]} */
    function rows() {
        if (!loaded || failed) return [];
        const secs = sections();
        if (secs) return secs.flatMap((s) => (s.ok === false ? [] : s.items));
        if (cfg.rows) return cfg.rows(data) || [];
        return (data && Array.isArray(data.items)) ? data.items : [];
    }

    function emptyHtml() {
        if (typeof cfg.empty === 'function') return cfg.empty(data);
        return cfg.empty ? emptyState(tr(cfg.empty)) : '';
    }

    function rowsHtml(list) {
        if (cfg.busy && cfg.busy()) return cfg.busyHtml ? cfg.busyHtml() : loadingBlock('sm');
        if (armedList) return armedList.rowsHtml();
        const secs = sections();
        const rowInner = cfg.rowHtml || ((row) => esc(String(row.label != null ? row.label : tr(row.labelKey))));
        if (secs) return renderFlatSections(secs, focus, rowInner);
        return list.map((row, i) => {
            const cls = ['settings-item'];
            if (cfg.rowClass) cls.push(cfg.rowClass(row));
            if (i === focus) cls.push('focused');
            return safeHtml`<div class="${cls.filter(Boolean).join(' ')}">${rawHtml(rowInner(row, i, list, data))}</div>`;
        }).join('');
    }

    function render() {
        if (!isOpen() || !loaded) return;
        if (failed) { renderSubviewError(tr(cfg.errorKey || 'sv.diagQueryFailed')); return; }
        const list = rows();
        const head = cfg.head ? cfg.head(data, list) : '';
        const foot = cfg.foot ? cfg.foot(data, list) : '';
        const body = list.length || (cfg.busy && cfg.busy()) ? rowsHtml(list) : emptyHtml();
        $('settingsContent').innerHTML = head + body + foot;
        scrollSettingsFocusIntoView();
    }

    // ▲▼ only moves the highlight: no part of the view depends on the focus but the `.focused` class (`rowHtml` / `head` / `foot` get
    // no focus), so the list is not rebuilt per step — a long list (the log, the app updates) redrew every row on every repeat tick.
    // Shown rows that do not match the data rows one to one (busy, armed, a head / foot with its own `.settings-item`) → a full render.
    /** @param {number} next */
    function moveFocus(next) {
        const prev = focus;
        focus = next;
        if (prev === focus || !isOpen()) return;
        if (armedList || (cfg.busy && cfg.busy()) || !moveFocusedRow(prev, focus, rows().length)) render();
    }

    const focusedKey = () => { const row = rows()[focus]; return keyOf && row ? keyOf(row) : null; };

    /** Replaces the data (a push, a live refresh, an action's answer): the focus stays on its row; redraws only an open view. */
    function setData(next) {
        const prevKey = focusedKey();
        data = next;
        failed = !!(next && next.ok === false);
        loaded = true;
        focus = listFocusAfter(rows(), focus, prevKey, keyOf);
        render();
    }

    /** @param {boolean} [first] the open's load (the focus starts from the top) */
    async function reload(first) {
        const prevKey = first ? null : focusedKey();
        let res;
        try {
            res = load ? await load() : data;
        } catch (err) {
            try { forwardClientError(`settings:${id}`, summarizeError(err)); } catch { /* logging is best effort */ }
            res = { ok: false };
        }
        if (!isOpen()) return; // left meanwhile
        data = res;
        failed = !!(res && res.ok === false);
        loaded = true;
        if (armedList) armedList.reset();
        const list = rows();
        focus = cfg.initialFocus ? cfg.initialFocus(list, data) : (first ? 0 : focus);
        focus = listFocusAfter(list, focus, cfg.initialFocus ? null : prevKey, keyOf);
        render();
    }

    function open() {
        states = { cross: true }; // the ✕ that entered from the menu may still be held
        focus = 0;
        data = null;
        failed = false;
        loaded = !load;
        if (armedList) armedList.reset();
        if (cfg.onOpen) cfg.onOpen();
        const hint = cfg.hint;
        setSubviewFrame({
            title: tr(cfg.titleKey || `menu.${id}`),
            hint: typeof hint === 'function' ? undefined : (hint === undefined ? 'hint.select' : hint),
            skeleton: !!load,
        });
        if (typeof hint === 'function') $('settingsPanelHint').innerHTML = hint();
        if (load) return reload(true);
        if (cfg.initialFocus) focus = listFocusAfter(rows(), cfg.initialFocus(rows(), data), null, undefined);
        render();
        return undefined;
    }

    /** A full redraw: its caller changed the rows too (the log's filter — the head shows it even when the focus stays put). @param {number} i clamped */
    function setFocus(i) {
        focus = listFocusAfter(rows(), i, null, undefined);
        if (isOpen()) render();
    }

    const safeReload = () => reload(false).catch(ignoreError);

    function handle(gp) {
        /** @type {ListSubviewCtx} */
        const ctx = { gp, data, render, reload: safeReload, setFocus };
        const busy = !!(cfg.busy && cfg.busy());
        if (armedList) {
            const n = rows().length;
            edgeRepeat(states, 'up', gp.buttons[BTN.up]?.pressed, (rep) => { if (n > 1) armedList.moveFocus(-1, rep); });
            edgeRepeat(states, 'down', gp.buttons[BTN.down]?.pressed, (rep) => { if (n > 1) armedList.moveFocus(1, rep); });
            edge(states, 'cross', gp.buttons[BTN.cross]?.pressed, () => { if (n && !busy) armedList.select(); });
            edge(states, 'cancel', edgePressed(gp, 'cancel'), () => {
                feedback('back');
                armedList.clearArm();
                backToSettingsMenu(gp);
            });
        } else {
            const list = rows();
            navList(gp, states, {
                count: list.length,
                move: (d, repeated) => moveFocus(stepIndex(focus, d, list.length, repeated)),
                onSelect: () => { if (loaded && !busy && cfg.onSelect) cfg.onSelect(list[focus] || null, ctx); },
                onBack: () => backToSettingsMenu(gp),
            });
        }
        if (cfg.input && isOpen()) cfg.input(gp, states, ctx);
    }

    return {
        open, handle, render, reload: safeReload, setData, setFocus,
        data: () => data,
        rows,
        focusedRow: () => rows()[focus] || null,
        armed: armedList, // the 2-step rows' state (null without `armed`) — for the renderer-smoke test
    };
}
