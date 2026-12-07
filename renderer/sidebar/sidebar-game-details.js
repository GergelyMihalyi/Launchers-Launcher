// The SELECTED strip game's details (the sidebar's game strips — sidebar-games.js): the `get-game-details` responses cached per game key
// (fetched lazily + debounced, a stale copy kept on screen while it is refetched) and the facts the strip shows from one (playtime, last
// played, description, hero / logo, genres, achievements, the screenshot slots). Background: docs/dev/renderer/sidebar.md

import { sbState } from './sidebar-menu.js';
import { renderSidebarView } from './sidebar-render.js';
import { sidebarViewFor } from './sidebar-views.js';
import { ignoreError } from '../util.js';

export const sbDetailsCache = new Map(); // game key → the `get-game-details` response
// Keys whose cached details are out of date (a session start / end, a cover push): they STAY on screen while a fresh copy is fetched —
// clearing them blanked the selected game's hero, description and playtime for ~150 ms on every refresh, i.e. a visible flash a few
// times after each return from a game (caught on a live screencast, 2026-12-03).
export const sbDetailsStale = new Set();
const sbDetailsPending = new Set();
let sbDetailsTimer = null;
const SB_DETAILS_DEBOUNCE_MS = 150;

// "Last played" as a day-relative label: `{ key, n? }` (sidebar.today / yesterday / daysAgo for < 30 days) or `{ date }`. Pure.
export function sidebarLastPlayed(ts, now = Date.now()) {
    if (!Number.isFinite(ts) || ts <= 0) return null;
    const day = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
    const days = Math.round((day(now) - day(ts)) / 86400000);
    if (days <= 0) return { key: 'sidebar.today' };
    if (days === 1) return { key: 'sidebar.yesterday' };
    if (days < 30) return { key: 'sidebar.daysAgo', n: days };
    return { date: ts };
}

// The facts the view shows from a details response: playtime (the client's own measurement first, like the details overlay), last
// played (the later of the two), description, developer, hero (+ its logo). Pure.
export function sidebarGameFacts(details) {
    if (!details || details.ok === false) {
        return {
            playtimeMs: 0, lastMs: 0, description: '', developer: '', hero: null, logo: null, genres: [], year: null, achievements: null,
            screenshots: null,
        };
    }
    const nat = details.native || null;
    const la = details.launcher || null;
    const meta = details.metadata || {};
    const playtimeMs = nat && nat.playtimeMs > 0 ? nat.playtimeMs : (la && la.totalMs > 0 ? la.totalMs : 0);
    const lasts = [nat && nat.lastPlayedAt, la && la.lastLaunchedAt ? Date.parse(la.lastLaunchedAt) : null].filter((x) => Number.isFinite(x) && x > 0);
    return {
        playtimeMs,
        lastMs: lasts.length ? Math.max(...lasts) : 0,
        description: meta.description || '',
        developer: meta.developer || '',
        hero: meta.hero || null,
        logo: meta.hero && meta.logo ? meta.logo : null,
        genres: Array.isArray(meta.genres) ? meta.genres : [],
        year: Number.isFinite(meta.year) ? meta.year : null,
        achievements: meta.achievements && meta.achievements.total > 0 ? meta.achievements : null,
        screenshots: sidebarShots(meta.screenshots),
    };
}

// The details' `screenshots` normalized: `{ count, thumbs, full }` (`full` = the zoomed viewer's list; an answer without it → the
// thumbnails), or null. Pure.
export function sidebarShots(raw) {
    if (!raw || !(raw.count > 0) || !Array.isArray(raw.thumbs) || !raw.thumbs.length) return null;
    const full = Array.isArray(raw.full) && raw.full.length ? raw.full : raw.thumbs;
    return { count: raw.count, thumbs: raw.thumbs, full };
}

// The focusable screenshot slots: one per thumbnail + the "+N" tile when the viewer has more than the thumbnails. `start` = the viewer's
// index it opens at (a thumbnail's own full-size copy when `full` holds the same path — an emulator's, which has no thumbnail copies —,
// else its position). Pure.
export function sidebarShotSlots(shots) {
    if (!shots) return [];
    const slots = shots.thumbs.map((t, i) => {
        const j = shots.full.indexOf(t);
        return { thumb: t, start: j >= 0 ? j : i };
    });
    if (shots.full.length > shots.thumbs.length) slots.push({ more: shots.count - shots.thumbs.length, start: shots.thumbs.length });
    return slots;
}

// What the details cache gives for a key: the value to show now (a stale copy too — `null` only if never fetched) + whether to fetch.
// Pure (test/sidebar/sidebar-game-details.test.js).
export function sidebarDetailsLookup(cache, stale, key) {
    const has = cache.has(key);
    return { value: has ? cache.get(key) : null, fetch: !has || stale.has(key) };
}

// The details of the selected game: from the cache, or fetched (debounced — fast stepping does not fire a query per tile). A fresh copy
// only redraws when it differs from what is shown (e.g. the playtime grew).
export function sbDetailsFor(entry) {
    if (!entry) return null;
    const { value, fetch } = sidebarDetailsLookup(sbDetailsCache, sbDetailsStale, entry.key);
    if (fetch && !sbDetailsPending.has(entry.key)) {
        clearTimeout(sbDetailsTimer);
        sbDetailsTimer = setTimeout(() => {
            sbDetailsPending.add(entry.key);
            window.launcher.getGameDetails({ key: entry.key, kind: entry.kind, params: entry.params || {}, name: entry.name || '' }).then((res) => {
                const next = res && res.ok ? res : { ok: false };
                const prev = sbDetailsCache.get(entry.key);
                sbDetailsCache.set(entry.key, next);
                sbDetailsStale.delete(entry.key);
                if (prev && JSON.stringify(prev) === JSON.stringify(next)) return;
                const view = sidebarViewFor(sbState.section);
                const sel = view.selected ? view.selected() : null;
                if (sel && sel.type === 'game' && sel.entry.key === entry.key) renderSidebarView();
            }).catch(ignoreError).finally(() => sbDetailsPending.delete(entry.key));
        }, SB_DETAILS_DEBOUNCE_MS);
    }
    return value;
}

// The screenshot slots of a strip tile (only a game tile whose details are already in).
export function sbTileShotSlots(tile) {
    if (!tile || tile.type !== 'game') return [];
    return sidebarShotSlots(sidebarGameFacts(sbDetailsCache.get(tile.entry.key)).screenshots);
}

