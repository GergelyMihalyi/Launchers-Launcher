// The On/Off switch factories. `createToggleSubview(cfg)` = ONE yes/no preference: by default a QUICK switch only — the item list draws it as a
// switch and ✕ / ▶ flips it in place (settings-columns.js `settingsQuick`), there is no subview; with `warning` (user decision 2026-12-06: a switch
// whose effect needs a word before it is changed, e.g. the force close that may lose unsaved progress) the row shows its value as text and ✕
// opens a subview — the warning on top, the On / Off rows under it. The calling file registers it itself with
// `SETTINGS_VIEWS['<id>'] = createToggleSubview({...})` (`test/contracts/settings-views.test.js` looks for the literal pattern, so the
// registration cannot move into the factory). `createMultiToggleSubview(cfg)` (below) for N independent switches in one list. The "pick
// one" factories (+ the numeric pref picker): settings-select.js. Background: docs/dev/renderer/overview.md#settings-view-factories
//
// `cfg`: { id, pref, defaultOn, warning?: { hintKey, onLabelKey, offLabelKey }, apply?: (on) => void }
//   - id: the SETTINGS_MENU/SETTINGS_VIEWS key (the subview title is `tr('menu.' + id)`); warning: `tr()` keys of the subview
//   - pref: the preference key (lib/prefs.js PREFS — read / written over `getPref` / `setPref`); the confirming push lands in
//     `onPrefPush` (`PREF_VIEWS`, below) with the toast `toast.<pref>On` / `Off` / `Failed`
//   - defaultOn: initial/fallback value (with `true` the stored value is coerced as `!== false`, with `false` as `=== true`)
//   - apply: the renderer-side effect of the value (on a change, a push, and from the startup load — then the view gets a `load()`)

import { navList, stepIndex } from '../controller/controller-edge.js';
import { currentTag, tr } from '../i18n/i18n.js';
import { showStatus } from '../toast.js';
import { $, ignoreError, loadingBlock, safeHtml, rawHtml } from '../util.js';
import { scrollSettingsFocusIntoView, setSubviewFrame } from './settings-subview-kit.js';
import { backToSettingsMenu, refreshSettingsItemsIfShown, settingsView } from './settings.js';

// The pref-backed factory views by preference key — the `pref-changed` dispatcher of renderer/ipc/pref-pushes.js hands a push to `onPrefPush(value, ok)`
// (the value confirmed by main → the view + the toast), and starts the select views' `load()` at startup. Filled by the factories below
// and by `createPrefSelectSubview` (settings-select.js).
/** @type {Record<string, { onPrefPush: (value: any, ok: boolean) => void, load?: () => Promise<void> }>} */
export const PREF_VIEWS = {};

// The on/off switch drawn at the end of a yes/no row (the item list + the multi-toggle subviews). Its colors come from the
// color-scheme tokens (`--accent` / `--dim` / `--text`), so it fits every scheme. `on === null` = the value is not loaded yet (a dimmed, neutral
// switch). The state is spoken through a hidden text (the a11y announcer reads the focused row's text). Static, trusted markup.
/** @param {boolean|null} on */
export function settingsSwitch(on) {
    const cls = on === null ? ' pending' : (on ? ' on' : '');
    const sr = on === null ? '' : safeHtml`<span class="sr-only">${tr(on ? 'settings.valueOn' : 'settings.valueOff')}</span>`;
    return safeHtml`<span class="settings-switch${cls}" aria-hidden="true"><span class="settings-switch-knob"></span></span>${rawHtml(sr)}`;
}

export function createToggleSubview({
    id, pref, defaultOn, warning = null, apply = null,
}) {
    const get = () => window.launcher.getPref(pref);
    const set = (v) => window.launcher.setPref(pref, v);
    let current = defaultOn;
    let loaded = false;   // `current` is the real value (open() / a push / the lazy load below)
    let loading = false;
    let focusIndex = 0;   // the warning subview's row: 0 = On, 1 = Off
    let buttonStates = {};
    const normalize = (v) => (defaultOn ? v !== false : v === true);

    // The push feedback (`onPrefPush`) and the lazy load: `set()` is fire-and-forget and a change sets `current` optimistically — if the
    // actual write failed, this aligns the view back to the real value.
    function setCurrent(value) {
        current = !!value;
        loaded = true;
        if (apply) apply(current);
        focusIndex = current ? 0 : 1;
        if (warning && settingsView === id) render();
        else refreshSettingsItemsIfShown();
    }

    // The real value — loaded lazily on the first ask (null meanwhile; the item list redraws when it arrives).
    function known() {
        if (!loaded && !loading) {
            loading = true;
            get().then((v) => { if (!loaded) setCurrent(normalize(v)); }).catch(ignoreError).finally(() => { loading = false; });
        }
        return loaded ? current : null;
    }

    function change(next) {
        current = next; // immediate live effect (UI)
        focusIndex = current ? 0 : 1;
        if (apply) apply(current);
        set(next);      // persist (+ any sidecar/autostart) + feedback
    }

    /** @param {any} value @param {boolean} ok */
    function onPrefPush(value, ok) {
        setCurrent(normalize(value));
        showStatus(ok ? tr(current ? `toast.${pref}On` : `toast.${pref}Off`) : tr(`toast.${pref}Failed`), !ok);
    }

    function render() {
        if (!warning) return;
        const rowsHtml = [true, false].map((on, i) => {
            const tag = on === current ? ` ${currentTag()}` : '';
            const label = tr(on ? warning.onLabelKey : warning.offLabelKey);
            return safeHtml`<div class="settings-item ${i === focusIndex ? 'focused' : ''}"><span class="bt-name">${label}</span>${rawHtml(tag)}</div>`;
        }).join('');
        $('settingsContent').innerHTML = safeHtml`<div class="settings-subhead">${tr(warning.hintKey)}</div>${rawHtml(rowsHtml)}`;
        scrollSettingsFocusIntoView();
    }

    async function open() {
        setSubviewFrame({ title: tr(`menu.${id}`), hint: 'hint.select', skeleton: true });
        buttonStates = { cross: true };
        const fetched = await get().catch(() => defaultOn);
        if (settingsView !== id) return; // left meanwhile
        setCurrent(normalize(fetched));
    }

    function handle(gp) {
        navList(gp, buttonStates, {
            count: 2,
            move: (d, repeated) => {
                focusIndex = stepIndex(focusIndex, d, 2, repeated);
                render();
            },
            onSelect: () => {
                const next = focusIndex === 0;
                if (next === current) return;
                change(next);
                render();
            },
            onBack: () => backToSettingsMenu(gp),
        });
    }

    const view = warning
        // The item list shows the value as text (`summary`), ✕ opens the subview with the warning.
        ? { open, handle, onPrefPush, summary: () => { const on = known(); return on === null ? '' : tr(on ? 'settings.valueOn' : 'settings.valueOff'); } }
        // A quick switch: `isOn` / `toggle` = the item list's switch (✕ flips it only once the real value is known).
        : { onPrefPush, isOn: known, toggle: () => { if (!loaded) return false; change(!current); return true; } };
    // A renderer-side effect needs the saved value from the start (renderer/ipc/pref-pushes.js runs every `load()`).
    PREF_VIEWS[pref] = Object.assign(view, apply ? { load: async () => setCurrent(normalize(await get())) } : {});
    return view;
}

// "N INDEPENDENT On/Off switches in ONE list" subview factory (settings-feedback/-accessibility/-recent-games/-output-behavior).
// `cfg`: { id, hintKey, rows, getState, setState, persist, afterToggle, preload }
//   - rows: [{ key, labelKey }] OR () => [...] (dynamic row list, e.g. the CEC-guarded rows)
//   - getState()/setState(next): closures over the caller's OWN top-level `let` (the name stays, other files — e.g. renderer/ipc/*-pushes.js —
//     reference it directly after a server feedback)
//   - persist(patch): the `window.launcher.setXxx(patch)` call; afterToggle(row, next): an optional side effect (e.g. an `<html>` attribute)
//   - preload(): optional ASYNC preload on `open()`; if the user left meanwhile (`settingsView !== id`), it does not render
// Returns: `{ open, handle, render, isOn, toggle, quickLabel }` — the caller exposes `render` as its OWN `renderXxxView` (the renderer/ipc/*-pushes.js handlers
// call that NAME; outside the subview it only refreshes the item list). `isOn`/`toggle`/`quickLabel` = the item list's quick switch (named
// after its single row) while ONE row is visible.
/**
 * @param {Object} cfg
 * @param {string} cfg.id
 * @param {string} cfg.hintKey
 * @param {Array<{ key: string, labelKey: string }>|(() => Array<{ key: string, labelKey: string }>)} cfg.rows
 * @param {() => Object} cfg.getState
 * @param {(next: Object) => void} cfg.setState
 * @param {(patch: Object) => void} cfg.persist
 * @param {(row: { key: string, labelKey: string }, next: boolean) => void} [cfg.afterToggle]  AFTER the toggle (e.g. `applyMotionPref`)
 * @param {() => (void|Promise<void>)} [cfg.preload]
 */
export function createMultiToggleSubview({
    id, hintKey, rows, getState, setState, persist, afterToggle, preload,
}) {
    let focusIndex = 0;
    let buttonStates = {};
    let loaded = !preload; // the state behind getState() is real (no preload, or it has run once)
    let loading = false;

    const currentRows = () => (typeof rows === 'function' ? rows() : rows);
    const rowOn = (row) => getState()[row.key] !== false;

    function render() {
        // Not in the subview (a push / a quick flip from the item list): only the item list's switch may need a redraw.
        if (settingsView !== id) { refreshSettingsItemsIfShown(); return; }
        const list = currentRows();
        if (focusIndex >= list.length) focusIndex = 0;
        $('settingsContent').innerHTML = list.map((row, i) => (
            safeHtml`<div class="settings-item settings-row ${i === focusIndex ? 'focused' : ''}"><span class="settings-row-main">`
            + safeHtml`<span class="settings-row-label">${tr(row.labelKey)}</span>${rawHtml(settingsSwitch(rowOn(row)))}</span></div>`
        )).join('');
        scrollSettingsFocusIntoView();
    }

    // One switch flipped: immediate live effect + persist (+ feedback through main's push) + the optional side effect.
    function flip(row) {
        const next = !rowOn(row);
        setState({ ...getState(), [row.key]: next });
        persist({ [row.key]: next });
        if (afterToggle) afterToggle(row, next);
    }

    async function open() {
        setSubviewFrame({ title: tr(`menu.${id}`), hint: hintKey });
        // Entered from the menu with X; while it is held, it must not count as an immediate toggle.
        buttonStates = { cross: true };
        focusIndex = 0;
        if (preload) {
            $('settingsContent').innerHTML = loadingBlock();
            await preload();
            loaded = true;
            if (settingsView !== id) return; // left meanwhile
        }
        render();
    }

    function handle(gp) {
        const list = currentRows();
        navList(gp, buttonStates, {
            count: list.length,
            move: (d, repeated) => {
                focusIndex = stepIndex(focusIndex, d, list.length, repeated);
                render();
            },
            onSelect: () => {
                const row = list[focusIndex];
                if (!row) return;
                flip(row);
                render();
            },
            onBack: () => backToSettingsMenu(gp),
        });
    }

    // The item list's quick actions (settings-columns.js `settingsQuick`): only while exactly ONE row is visible (e.g. the sidebar layout's single
    // "recently played" bar, a machine without CEC) — then the group IS a single yes/no setting and flips in the list; with more rows it stays a
    // subview (`undefined` = not a switch). `null` = the preload has not arrived yet (it runs here lazily, the list redraws when it lands).
    function isOn() {
        const list = currentRows();
        if (list.length !== 1) return undefined;
        if (!loaded) {
            if (!loading) {
                loading = true;
                Promise.resolve(preload()).then(() => { loaded = true; refreshSettingsItemsIfShown(); })
                    .catch(ignoreError).finally(() => { loading = false; });
            }
            return null;
        }
        return rowOn(list[0]);
    }

    function toggle() {
        const list = currentRows();
        if (list.length !== 1 || !loaded) return false;
        flip(list[0]);
        return true;
    }

    // As a single switch the row is named after what it switches (e.g. "Keep the other monitors on"), not the group ("Displays & TV").
    function quickLabel() {
        const list = currentRows();
        return list.length === 1 ? tr(list[0].labelKey) : null;
    }

    return {
        open, handle, render, isOn, toggle, quickLabel,
    };
}
