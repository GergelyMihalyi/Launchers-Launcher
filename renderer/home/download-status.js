// The header's download chips, left of the controller badge: one per launcher that is downloading something (an install, a background
// update, covers, game details — lib/downloads/download-activity.js), its icon with a thin bar under it (the % when known, else a
// sliding segment), at most `DOWNLOAD_CHIPS_MAX` + a "+N"; a finished chip fills and fades, a failed one turns the warning colour
// first. The main side times when a chip shows / ends; here only the drawing — keyed, so a chip's element stays while its launcher
// downloads (the bar's width transition, no image reload). The top level does not touch `window`/`document`.
// Background: docs/dev/renderer/home.md#download-chips

import { tr } from '../i18n/i18n.js';
import { $, FALLBACK_ICON, ignoreError } from '../util.js';

export const DOWNLOAD_CHIPS_MAX = 3;

/**
 * @typedef {{ id: string, kind: 'install'|'update'|'details'|'covers', name: string, icon: string, accent?: string, pct: number|null,
 *   state: 'active'|'done'|'failed' }} DownloadChipItem
 */

/**
 * The chips to draw (in the main side's order) and how many more there are. Pure.
 * @param {unknown} items @param {number} [max]
 * @returns {{ shown: DownloadChipItem[], more: number }}
 */
export function downloadChips(items, max = DOWNLOAD_CHIPS_MAX) {
    const list = Array.isArray(items) ? items.filter((it) => it && typeof it.id === 'string' && it.id) : [];
    return { shown: list.slice(0, max), more: Math.max(0, list.length - max) };
}

/**
 * The bar of a chip (pure): `null` = the sliding segment (no known %), else the fill's width in %.
 * @param {DownloadChipItem} item @returns {number|null}
 */
export function downloadBarWidth(item) {
    if (item.state === 'done') return 100;
    if (typeof item.pct === 'number') return Math.max(0, Math.min(100, item.pct));
    return item.state === 'failed' ? 100 : null;
}

/**
 * A chip's label for the screen reader (pure): "Installing RetroArch, 42%".
 * @param {DownloadChipItem} item @returns {string}
 */
export function downloadChipLabel(item) {
    const what = tr(`download.${item.kind}`, { name: item.name || item.id });
    return typeof item.pct === 'number' && item.state === 'active' ? `${what}, ${item.pct}%` : what;
}

/** @param {DownloadChipItem} item */
function makeDownloadChip(item) {
    const chip = document.createElement('div');
    chip.className = 'dl-chip';
    chip.dataset.dl = item.id;
    chip.setAttribute('role', 'img');
    const plate = document.createElement('div'); // the launcher's accent behind its icon, as on its card (a dark icon on the dark header)
    plate.className = 'dl-plate';
    const icon = document.createElement('img');
    icon.className = 'dl-icon'; // a broken file → FALLBACK_ICON (the capture listener in renderer/main.js)
    icon.alt = '';
    plate.appendChild(icon);
    const bar = document.createElement('div');
    bar.className = 'dl-bar';
    const fill = document.createElement('div');
    fill.className = 'dl-fill';
    bar.appendChild(fill);
    chip.append(plate, bar);
    return chip;
}

/** @param {HTMLElement} chip @param {DownloadChipItem} item */
function updateDownloadChip(chip, item) {
    const icon = /** @type {HTMLImageElement} */ (chip.querySelector('.dl-icon'));
    const src = item.icon || FALLBACK_ICON;
    // compared with the WANTED source, not the attribute: a broken icon already swapped for FALLBACK_ICON (renderer/main.js, once per
    // element) must not be put back by the next push — it stayed broken for good
    if (icon.dataset.want !== src) {
        icon.dataset.want = src;
        delete icon.dataset.fallback; // a new icon may fall back again
        icon.src = src;
    }
    if (/^#[0-9a-f]{6}$/i.test(item.accent || '')) chip.style.setProperty('--sb-card-accent', /** @type {string} */ (item.accent));
    else chip.style.removeProperty('--sb-card-accent');
    const width = downloadBarWidth(item);
    const bar = /** @type {HTMLElement} */ (chip.querySelector('.dl-bar'));
    bar.classList.toggle('sliding', width === null);
    /** @type {HTMLElement} */ (bar.firstElementChild).style.width = width === null ? '' : `${width}%`;
    chip.classList.toggle('done', item.state === 'done');
    chip.classList.toggle('failed', item.state === 'failed');
    chip.setAttribute('aria-label', downloadChipLabel(item));
}

/** Draws the `download-activity-changed` / `get-download-activity` items. @param {unknown} items */
export function renderDownloadStatus(items) {
    const box = $('downloadStatus');
    if (!box) return;
    const { shown, more } = downloadChips(items);
    const chips = /** @type {HTMLElement[]} */ ([...box.querySelectorAll('.dl-chip')]);
    const keep = new Set(shown.map((it) => it.id));
    for (const el of chips) if (!keep.has(el.dataset.dl || '')) el.remove();
    let moreEl = box.querySelector('.dl-more');
    if (more && !moreEl) {
        moreEl = document.createElement('span');
        moreEl.className = 'dl-more';
        box.prepend(moreEl);
    } else if (!more && moreEl) {
        moreEl.remove();
        moreEl = null;
    }
    if (moreEl) moreEl.textContent = `+${more}`;
    /** @type {Element|null} */
    let prev = moreEl;
    for (const item of shown) {
        const chip = chips.find((el) => el.dataset.dl === item.id && el.isConnected) || makeDownloadChip(item);
        const at = prev ? prev.nextElementSibling : box.firstElementChild;
        if (chip !== at) box.insertBefore(chip, at);
        updateDownloadChip(chip, item);
        prev = chip;
    }
    box.hidden = shown.length === 0;
}

/** The push + the current state at startup (a push that arrived first wins over the older query answer). */
export function startDownloadStatus() {
    let pushed = false;
    window.launcher.onDownloadActivity((data) => {
        pushed = true;
        renderDownloadStatus(data && data.items);
    });
    window.launcher.getDownloadActivity()
        .then((res) => { if (!pushed && res && res.ok) renderDownloadStatus(res.items); })
        .catch(ignoreError);
}
