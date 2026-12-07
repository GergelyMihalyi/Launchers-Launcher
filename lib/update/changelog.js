// @ts-check
'use strict';

// Extracts the latest non-empty section of CHANGELOG.md for the "What's new" panel. Pure parser — called by the `get-changelog` handler.
// The format is loosely Keep a Changelog: `## [version] - date` headers with `### Added` / `### Changed` / … subsections of `- item` lists.

const HEADER_RE = /^##\s+/;

/** @param {string[]} lines @returns {string[]} */
function trimEmptyLines(lines) {
    let start = 0;
    let end = lines.length;
    while (start < end && lines[start].trim() === '') start++;
    while (end > start && lines[end - 1].trim() === '') end--;
    return lines.slice(start, end);
}

/**
 * The first `## …` section that has content. An empty one is skipped: right after a release the file starts with a fresh, empty
 * `## [Unreleased]`, and the panel must show the release under it, not an empty page.
 * @param {string} md  the whole content of CHANGELOG.md
 * @returns {{ heading: string, lines: string[] }}
 *   heading — text of the section's `## …` header (without `## `), e.g. "[Unreleased]" or "[1.2.0] - 2026-09-11"
 *   lines   — the section's lines with leading/trailing empty lines trimmed (`### ` subheaders + `- ` items kept);
 *             every section empty → the first heading with no lines; no `## ` header at all → `{ heading: '', lines: [] }`
 */
function parseLatestSection(md) {
    const all = String(md == null ? '' : md).split(/\r?\n/);
    /** @type {{ heading: string, lines: string[] } | null} */
    let firstEmpty = null;
    for (let start = 0; start < all.length; start++) {
        if (!HEADER_RE.test(all[start])) continue;
        let end = start + 1;
        while (end < all.length && !HEADER_RE.test(all[end])) end++;
        const section = { heading: all[start].replace(HEADER_RE, '').trim(), lines: trimEmptyLines(all.slice(start + 1, end)) };
        if (section.lines.length) return section;
        if (!firstEmpty) firstEmpty = section;
        start = end - 1;
    }
    return firstEmpty || { heading: '', lines: [] };
}

module.exports = { parseLatestSection };
