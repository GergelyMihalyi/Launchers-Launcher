// The "pick one" subview factories: `createSelectSubview(cfg)` = N options whose current value is kept OUTSIDE (ui-scale, sleep-timer),
// `createPrefSelectSubview(cfg)` = the same on a lib/prefs.js `PREFS` key, keeping the value itself (registered in `PREF_VIEWS` of
// settings-toggle.js, where the `pref-changed` push lands). The calling file registers the view itself with
// `SETTINGS_VIEWS['<id>'] = create…Subview({...})` (`test/contracts/settings-views.test.js` looks for the literal pattern). The on/off
// switch factories: settings-toggle.js. Background: docs/dev/renderer/overview.md#settings-view-factories

import { navList, stepIndex } from '../controller/controller-edge.js';
import { currentTag, tr } from '../i18n/i18n.js';
import { showStatus } from '../toast.js';
import { $, ignoreError, safeHtml, rawHtml } from '../util.js';
import { scrollSettingsFocusIntoView, setSubviewFrame } from './settings-subview-kit.js';
import { PREF_VIEWS } from './settings-toggle.js';
import { backToSettingsMenu, refreshSettingsItemsIfShown, settingsView } from './settings.js';

// N-item "pick one" subview factory (ui-scale, sleep-timer). The current value is maintained OUTSIDE (`getCurrent()`), not loaded on `open()`.
// cfg: { id, subheadKey?, rows: [{ id, labelKey }], getCurrent, onSelect, tagFor?, rowPrefix?, preview? }
//   - onSelect(row): live apply and/or persist — the caller decides whether it runs on a repeated selection too
//   - tagFor(row, isCurrent): optional row-end badge HTML (default: `currentTag()` for the current one; the sleep timer's live countdown label)
//   - rowPrefix(row): optional trusted HTML before the label (the colour scheme's swatch)
//   - preview(row): optional trusted HTML below the rows for the FOCUSED row (the keyboard layout's mini keyboard)
/**
 * @param {Object} cfg
 * @param {string} cfg.id
 * @param {string} [cfg.subheadKey]
 * @param {Array<Object>} cfg.rows
 * @param {() => any} cfg.getCurrent
 * @param {(row: any) => void} cfg.onSelect
 * @param {(row: any, isCurrent: boolean) => string} [cfg.tagFor]
 * @param {(row: any) => string} [cfg.rowPrefix]
 * @param {(row: any) => string} [cfg.preview]
 */
export function createSelectSubview({
    id, subheadKey, rows, getCurrent, onSelect, tagFor, rowPrefix, preview,
}) {
    let focusIndex = 0;
    let buttonStates = {};

    function render() {
        const current = getCurrent();
        const rowsHtml = rows.map((row, i) => {
            const isCurrent = row.id === current;
            const tag = tagFor ? tagFor(row, isCurrent) : (isCurrent ? ` ${currentTag()}` : '');
            const prefix = rowPrefix ? rowPrefix(row) : '';
            return safeHtml`<div class="settings-item ${i === focusIndex ? 'focused' : ''}">${rawHtml(prefix)}<span class="bt-name">${tr(row.labelKey)}</span>${rawHtml(tag)}</div>`;
        }).join('');
        const previewHtml = preview && rows[focusIndex] ? preview(rows[focusIndex]) : '';
        $('settingsContent').innerHTML = (subheadKey ? safeHtml`<div class="settings-subhead">${tr(subheadKey)}</div>` : '') + rowsHtml + previewHtml;
        scrollSettingsFocusIntoView();
    }

    function open() {
        setSubviewFrame({ title: tr(`menu.${id}`), hint: 'hint.select' });
        buttonStates = { cross: true };
        focusIndex = Math.max(0, rows.findIndex((r) => r.id === getCurrent()));
        render();
    }

    function handle(gp) {
        navList(gp, buttonStates, {
            count: rows.length,
            move: (d, repeated) => { focusIndex = stepIndex(focusIndex, d, rows.length, repeated); render(); },
            onSelect: () => { const row = rows[focusIndex]; if (row) onSelect(row); render(); },
            onBack: () => backToSettingsMenu(gp),
        });
    }

    // The docked item list shows the current row's label (settings-columns.js `settingsQuick`); a plain select has no quick ◀▶ — choosing may have
    // side effects (the sleep timer re-arms, the layout reloads the page).
    function summary() {
        const row = rows.find((r) => r.id === getCurrent());
        return row ? tr(row.labelKey) : null;
    }

    return { open, handle, render, summary };
}

// A numeric "pick one" pref persisted in main (screensaver / volume step / volume cap / TV-mode exit time) — builds on `createSelectSubview`, but
// keeps the current value ITSELF: `load()` at startup (renderer/ipc/pref-pushes.js), `onPrefPush` on the `pref-changed` push (the value confirmed by
// main + the toast "<MENU ITEM>: <VALUE>"). `apply(v)` is the renderer-side live effect (may be omitted for a pref with a main-side effect).
// cfg: { id, pref, subheadKey?, rows: [{ id, labelKey }], defaultValue, apply?, rowPrefix?, preview? } — `pref`: the lib/prefs.js PREFS key;
// `rowPrefix` / `preview`: as in `createSelectSubview`
/**
 * @param {Object} cfg
 * @param {string} cfg.id
 * @param {string} [cfg.subheadKey]
 * @param {Array<{ id: any, labelKey: string }>} cfg.rows
 * @param {any} cfg.defaultValue
 * @param {string} cfg.pref
 * @param {(v: any) => void} [cfg.apply]
 * @param {(row: any) => string} [cfg.rowPrefix]
 * @param {(row: any) => string} [cfg.preview]
 */
export function createPrefSelectSubview({
    id, pref, subheadKey, rows, defaultValue, apply, rowPrefix, preview,
}) {
    const get = () => window.launcher.getPref(/** @type {any} */ (pref));
    const set = (v) => window.launcher.setPref(/** @type {any} */ (pref), v);
    let current = defaultValue;
    const normalize = (v) => (rows.some((r) => r.id === v) ? v : defaultValue);

    const view = createSelectSubview({
        id,
        subheadKey,
        rows,
        rowPrefix,
        preview,
        getCurrent: () => current,
        onSelect: (row) => {
            if (row.id === current) return;
            setCurrent(row.id); // immediate live effect
            set(row.id);        // persist + feedback
        },
    });

    function setCurrent(value) {
        current = normalize(value);
        if (apply) apply(current);
        if (settingsView === id) view.render();
        else refreshSettingsItemsIfShown();
    }

    // The docked item list's ◀▶ (settings-columns.js `settingsQuick`): the neighbouring row, clamped at the ends; true = changed.
    function step(d) {
        const i = rows.findIndex((r) => r.id === current);
        const next = rows[Math.max(0, Math.min(rows.length - 1, i + d))];
        if (!next || next.id === current) return false;
        setCurrent(next.id); // immediate live effect
        set(next.id);        // persist + feedback
        return true;
    }

    function load() {
        return get().then(setCurrent).catch(ignoreError);
    }

    // For the toast: the value's label (`tr` key), for an unknown one the default row's.
    function labelKeyFor(value) {
        const row = rows.find((r) => r.id === normalize(value));
        return row ? row.labelKey : '';
    }

    /** @param {any} value @param {boolean} ok */
    function onPrefPush(value, ok) {
        setCurrent(value);
        showStatus(ok
            ? tr('toast.prefValue', { name: tr('menu.' + id), value: tr(labelKeyFor(value)) }).toUpperCase()
            : tr('toast.prefFailed'), !ok);
    }

    const prefView = {
        ...view, setCurrent, load, labelKeyFor, step, onPrefPush,
    };
    PREF_VIEWS[pref] = prefView;
    return prefView;
}
