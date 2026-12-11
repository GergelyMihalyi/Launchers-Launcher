// @ts-check
'use strict';

// Small pure string helpers shared across lib/: a display text clipped to length, a literal made regex-safe. Background:
// docs/dev/infrastructure.md

// A display text cut to `max` characters with an ellipsis (`\r` dropped, trimmed; a non-string → ''). The metadata modules' limit.
/** @param {unknown} v @param {number} max */
function clipText(v, max) {
    const s = typeof v === 'string' ? v.replace(/\r/g, '').trim() : '';
    return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

// Escapes regex metacharacters (for safely matching a dynamically built pattern — e.g. prefix matching a
// saved sink name or serial).
/** @param {unknown} s */
function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = { clipText, escapeRegExp };
