// The small helpers nearly every renderer view builds its markup with: HTML escaping (`esc`, the `safeHtml` template), `$`, the shared
// loading / empty-state blocks, image URLs and their fallbacks — plus `ignoreError` for fire-and-forget Promises. Formatting is
// renderer/format.js, the popup lifecycle renderer/controller/overlay-lifecycle.js, the arm-to-confirm list
// renderer/controller/armed-action-list.js, the button primitives renderer/controller/controller-edge.js, the toast renderer/toast.js.
// No top-level DOM access.

import { launchers } from './state.js';

// HTML escape for every interpolated text not coming from code (sink description, BT device name, launcher name from the hand-editable
// `customLaunchers` config key): a `<` / `&` / `"` must not break the layout or allow (theoretical) injection into innerHTML. Button
// icon markup stays raw - that comes from code, not external data.
export function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
}

// Safe HTML template: every `${…}` value is escaped automatically, so a forgotten `esc()` cannot let a ROM file name / SSID / BT name
// through as raw HTML. Ready (trusted, code-built) HTML is marked with `rawHtml(...)`; arrays go in item by item (raw strings escaped,
// `rawHtml`s not); `null`/`undefined`/`false` → ''.
//   $('x').innerHTML = safeHtml`<div class="row">${game.name}${rawHtml(tagHtml)}</div>`;
// EVERY renderer HTML template is one of these (`esc()` only outside a template) — test/contracts/html-escape.test.js.
// The result of a nested `safeHtml` is a string — put it into another template as `rawHtml(...)`.
/** @param {string|number|null|undefined} value */
export function rawHtml(value) {
    return { __rawHtml: String(value == null ? '' : value) };
}

/** @param {any} v @returns {string} */
function safeHtmlValue(v) {
    if (v == null || v === false) return '';
    if (Array.isArray(v)) return v.map(safeHtmlValue).join('');
    if (typeof v === 'object' && typeof v.__rawHtml === 'string') return v.__rawHtml;
    return esc(v);
}

/** @param {TemplateStringsArray} strings @param {...any} values @returns {string} */
export function safeHtml(strings, ...values) {
    let out = strings[0];
    for (let i = 0; i < values.length; i++) out += safeHtmlValue(values[i]) + strings[i + 1];
    return out;
}

// Shorthand for document.getElementById (the renderer calls it dozens of times, several times per render for the same element).
// `test/contracts/dom-ids.test.js` checks at source level that every `$('id')` / `getElementById('id')` literal points to an element
// that exists in index.html.
export function $(id) {
    return document.getElementById(id);
}

// --- Launcher icon loader ---
// ONE shared loading indicator everywhere the launcher may load (launch overlay, `await`s of the Settings / Games panel, refresh,
// installer, BT search, startup skeleton): the icons of the ACTIVE launchers in a row, lighting up one after another in a wave (pure CSS,
// `.launcher-loader` in styles/*.css). `[data-motion="off"]` stops the wave → a static icon row remains.
export const LOADER_MAX_ICONS = 7; // with more launchers than this, it takes from the start of the list (so it does not overflow)

// Pure: `list` = [{ id?, icon? }] (the shape of `launchers`), `opts`: size ('sm'|'md'|'lg', default 'md'), activeId (that icon is
// HIGHLIGHTED, not pulsing — the launch overlay's "what is starting" signal), immediate (true: no 150 ms delayed fade-in — for
// long-running / often redrawn places). Empty list → 3× FALLBACK_ICON; missing `icon` → FALLBACK_ICON (a broken file is replaced by the
// delegated `error` listener of renderer/main.js).
export function launcherLoaderHtml(list, opts) {
    const o = opts || {};
    const size = ['sm', 'md', 'lg'].includes(o.size) ? o.size : 'md';
    let items = (Array.isArray(list) ? list : []).filter((l) => l && typeof l === 'object');
    if (items.length > LOADER_MAX_ICONS) {
        const active = o.activeId != null ? items.find((l) => l.id === o.activeId) : null;
        items = items.slice(0, LOADER_MAX_ICONS);
        if (active && !items.includes(active)) items[LOADER_MAX_ICONS - 1] = active;
    }
    if (!items.length) items = [{}, {}, {}];
    const imgs = items.map((l, i) => {
        const src = typeof l.icon === 'string' && l.icon ? l.icon : FALLBACK_ICON;
        const active = o.activeId != null && l.id === o.activeId ? ' loader-icon-active' : '';
        return `<img class="loader-icon${active}" src="${esc(src)}" alt="" style="--i:${i}">`;
    }).join('');
    return `<div class="launcher-loader launcher-loader-${size}${o.immediate ? ' launcher-loader-now' : ''}" aria-hidden="true">${imgs}</div>`;
}

// The loader with the current launcher list's icons (`launchers`, state.js) — what a Settings subview / the Games panel shows while it
// `await`s, instead of a silent "LOADING..." (default size `md`).
export function loadingBlock(size, opts) {
    return launcherLoaderHtml(launchers, Object.assign({ size: size || 'md' }, opts));
}

// Uniform empty state: a faint, centered `title` + an optional `hint` second line. The COMPANION of `renderSubviewError()` (settings.js)
// — that one is the "query failed" case, this one "succeeded, but empty". Every list renderer calls it for 0 items instead of a
// hand-written `<div class="settings-empty">…`. Escapes both texts (not from code); the caller may put a `btnGlyph('back')` into `hint`
// (that is a plain glyph).
export function emptyState(title, hint) {
    const t = `<span class="empty-state-title">${esc(String(title == null ? '' : title))}</span>`;
    const h = hint ? `<span class="empty-state-hint">${esc(String(hint))}</span>` : '';
    return `<div class="settings-empty empty-state">${t}${h}</div>`;
}

// Icon fallback: if a launcher icon is missing / cannot be loaded (broken asset file), this neutral "controller" SVG is shown instead
// of the broken-image sign.
export const FALLBACK_ICON = 'data:image/svg+xml,'
    + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#8b8b9b"><path d="M7 8h10a4.5 4.5 0 0 1 4.43 3.7l1.02 5.6A2.2 2.2 0 0 1 19.1 19l-2-3.4H6.9L4.9 19a2.2 2.2 0 0 1-3.37-1.7l1.02-5.6A4.5 4.5 0 0 1 7 8Zm.5 2.2v1.6H5.9v1.6h1.6v1.6h1.6v-1.6h1.6v-1.6H9.1v-1.6zm9 .3a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2m-2 2.6a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2"/></svg>');

// Cover image error fallback: on an `<img>` load error (or for an image that ALREADY failed, if wiring runs later than the innerHTML
// swap) replaces it with a `.recent-game-noart` caption placeholder (the game details view). `nameOf(img)` gives the caption (default:
// `alt`), `checkAlreadyFailed` (default false) also handles `img.complete && naturalWidth === 0`.
export function wireCoverFallback(container, selector, nameOf, checkAlreadyFailed) {
    if (!container) return;
    const getName = nameOf || ((img) => img.getAttribute('alt') || '');
    container.querySelectorAll(selector).forEach((img) => {
        const swap = () => {
            const span = document.createElement('span');
            span.className = 'recent-game-noart';
            span.textContent = getName(img);
            img.replaceWith(span);
        };
        img.addEventListener('error', swap, { once: true });
        if (checkAlreadyFailed && img.complete && img.naturalWidth === 0) swap();
    });
}

// Local image path -> file:// URL (the CSP img-src 'self' file: allows it). Segments are encoded separately so a space / accent does not
// break the src. Shared by the games-panel cover grid and the sidebar's game art.
// Files rewritten in place while the page lives (a manual cover / background set again under the same name): path → a version `fileUrl`
// appends as `?v=N` — the same URL would keep showing the image the page already decoded (the file loader ignores the query).
const FILE_URL_VERSIONS = new Map();
export function bumpFileUrl(p) {
    if (p) FILE_URL_VERSIONS.set(String(p), (FILE_URL_VERSIONS.get(String(p)) || 0) + 1);
}

export function fileUrl(p) {
    if (!p) return '';
    const v = FILE_URL_VERSIONS.get(String(p));
    return 'file://' + String(p).split('/').map(encodeURIComponent).join('/') + (v ? `?v=${v}` : '');
}

// `.catch(ignoreError)` for fire-and-forget Promises: otherwise the global `unhandledrejection` handler would bring up #fatalOverlay
// (in production: "unknown error" on every button press). A NAME instead of the `() => {}` repeated everywhere — the rule is greppable,
// the intent ("the error is deliberately dropped") readable. The error is logged anyway if the called IPC handler logs it
// (`lib/ipc/ipc-guard.js`).
export function ignoreError() { /* deliberately empty */ }
