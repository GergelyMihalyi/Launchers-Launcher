// Locale-independent text formatting of a clock time, a date, a byte size, a playtime and a search text (+ the header clock's tick that
// shows the first two). Deterministic on purpose: `toLocaleTimeString` would depend on ICU, and the results must be stable in
// test/format.test.js.

import { $ } from './util.js';

// `formatClock` -> "14:32", `formatDate` -> "2026. 09. 07.".
export function formatClock(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function formatDate(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}. ${p(d.getMonth() + 1)}. ${p(d.getDate())}.`;
}

// Bytes → "4,2 GB" (base 1024, one decimal below 10; used by the game details file size and the save backups). Missing / negative → ''.
export function formatBytes(n) {
    const v = Number(n);
    if (!Number.isFinite(v) || v < 0) return '';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let x = v;
    let i = 0;
    while (x >= 1024 && i < units.length - 1) { x /= 1024; i++; }
    const r = Math.round(x * 10) / 10;
    const num = i === 0 || x >= 10 ? String(Math.round(x)) : String(r).replace('.', ',');
    return `${num} ${units[i]}`;
}

// Playtime ms -> "2h 15m" / "45m" / "0m" (for the Statistics subview). The h/m letters are understood in both UI languages (games UI
// convention). Negative / NaN -> "0m".
export function formatDuration(ms) {
    const totalMin = Math.max(0, Math.floor(Number(ms) / 60000)) || 0;
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

// The search key of the Games panel and the Settings search: lowercase, accents stripped (NFD + combining marks: ő/ű/é/Pokémon match
// too), every non-letter/digit character becomes a space, spaces collapsed. "Zelda: Link's Awakening" -> "zelda link s awakening".
/** @param {unknown} s */
export function normalizeSearchText(s) {
    return String(s == null ? '' : s)
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
}

// Refreshes the #clock element (called by renderer/main.js at startup + every minute).
export function tickClock() {
    const el = $('clock');
    if (!el) return;
    const now = new Date();
    const t = el.querySelector('.clock-time');
    const dt = el.querySelector('.clock-date');
    setTextIfChanged(t, formatClock(now));
    setTextIfChanged(dt, formatDate(now));
}

// The clock ticks every 10 s but its text changes once a minute — a write of the same text would still mutate the DOM (style + layout).
/** @param {Element|null} el @param {string} text */
function setTextIfChanged(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
}
