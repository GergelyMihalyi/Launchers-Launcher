// @ts-check
'use strict';

// Drift of the files install.sh copies OUT of the repo: the table of those copies (a mirror of install.sh —
// test/contracts/installed-copies-mirror.test.js) and the pure comparison of an installed copy with what install.sh would write
// today. Report-only (Settings → System → Diagnostics, `get-app-info`); the file reads are lib/update/installed-copies-check.js.

const path = require('path');

// install.sh `install_unit()` rewrites this default repo path of the unit templates to the real folder. systemd expands `%h` itself, so
// an unrendered (hand-copied) unit is right as long as ~/launchers-launcher is the repo (a symlink to it, too).
const UNIT_REPO_TOKEN = '%h/launchers-launcher';
// install.sh `setup_desktop_entry()` rewrites this token of share/launchers-launcher.desktop (no meaning unrendered).
const DESKTOP_REPO_TOKEN = '@REPO@';
// The default install folder under the home — what an unrendered unit's `%h/launchers-launcher` points to.
const DEFAULT_REPO_DIR_NAME = 'launchers-launcher';

/**
 * @typedef {Object} InstalledCopy
 * @property {string} id
 * @property {string} source repo-relative path of the copied file / the template
 * @property {(home: string) => string} dest where install.sh puts it
 * @property {string|null} token the repo-path token install.sh's `sed` replaces; `null` = a verbatim `cp`, compared byte for byte
 * @property {boolean} unrenderedOk the unrendered token works too (systemd's `%h`) when the default folder is the repo
 * @property {RegExp|null} comment the comment lines the file's reader ignores — the copy is compared without them and without blank
 *   lines (a template comment edited later is no drift); `null` = byte for byte
 * @property {'sudo-cp'|'install-sh'} fix how to copy it again
 */

/** @type {ReadonlyArray<InstalledCopy>} */
const INSTALLED_COPIES = Object.freeze([
    {
        // RUNS from /usr/local/bin: a repo change is not live until it is copied (and the watcher unit restarts).
        id: 'watcher-script', source: 'bin/launchers-launcher-watcher.sh',
        dest: () => '/usr/local/bin/launchers-launcher-watcher.sh',
        token: null, unrenderedOk: false, comment: null, fix: 'sudo-cp',
    },
    {
        id: 'watcher-unit', source: 'systemd/launchers-launcher-watcher.service',
        dest: (home) => path.join(home, '.config', 'systemd', 'user', 'launchers-launcher-watcher.service'),
        token: UNIT_REPO_TOKEN, unrenderedOk: true, comment: /^\s*[#;]/, fix: 'install-sh',
    },
    {
        id: 'bt-trigger-unit', source: 'systemd/launchers-launcher-bt-trigger.service',
        dest: (home) => path.join(home, '.config', 'systemd', 'user', 'launchers-launcher-bt-trigger.service'),
        token: UNIT_REPO_TOKEN, unrenderedOk: true, comment: /^\s*[#;]/, fix: 'install-sh',
    },
    {
        id: 'desktop-entry', source: 'share/launchers-launcher.desktop',
        dest: (home) => path.join(home, '.local', 'share', 'applications', 'launchers-launcher.desktop'),
        token: DESKTOP_REPO_TOKEN, unrenderedOk: false, comment: /^\s*#/, fix: 'install-sh',
    },
]);

/** install.sh's `sed "s|<token>|<repo>|g"`: a literal, global replace (install.sh refuses a repo path with sed-special characters). */
function renderTemplate(text, token, repoPath) {
    return text.split(token).join(repoPath);
}

/** The lines the file's reader acts on: without comment and blank lines, trailing whitespace trimmed. */
function effectiveText(text, comment) {
    return text.split(/\r?\n/).map((l) => l.replace(/\s+$/, '')).filter((l) => l && !comment.test(l)).join('\n');
}

/**
 * One installed copy against the repo. `repoPaths` = every spelling of the repo folder an install may have written (its real path, the
 * path the app runs from, ~/launchers-launcher when that resolves to the repo); `defaultIsRepo` = ~/launchers-launcher is the repo.
 * @param {InstalledCopy} copy
 * @param {{ template: string|null, installed: string|null, repoPaths: string[], defaultIsRepo: boolean }} input
 *   `null` = the file does not exist
 * @returns {'same'|'differs'|'missing'|'unknown'}
 */
function compareInstalledCopy(copy, { template, installed, repoPaths, defaultIsRepo }) {
    if (installed == null) return 'missing';
    if (template == null) return 'unknown';
    const norm = (t) => (copy.comment ? effectiveText(t, copy.comment) : t);
    if (!copy.token) return norm(installed) === norm(template) ? 'same' : 'differs';
    const token = copy.token;
    const subs = [...repoPaths, ...(copy.unrenderedOk && defaultIsRepo ? [token] : [])];
    const have = norm(installed);
    return subs.some((p) => norm(renderTemplate(template, token, p)) === have) ? 'same' : 'differs';
}

/**
 * The overall state of the Diagnostics row: any copy differs → `differs`; one could not be read → `unknown`; none is installed (the repo
 * runs without install.sh) → `not-installed` — neutral, not an error; otherwise `up-to-date` (a missing one among installed ones, e.g. no
 * auto-start chain next to the menu icon, is neutral too).
 * @param {Array<{ status: string }>} copies
 * @returns {'up-to-date'|'differs'|'not-installed'|'unknown'}
 */
function installedCopiesState(copies) {
    if (copies.some((c) => c.status === 'differs')) return 'differs';
    if (copies.some((c) => c.status === 'unknown')) return 'unknown';
    if (copies.every((c) => c.status === 'missing')) return 'not-installed';
    return 'up-to-date';
}

// A path for a command to copy: under the home as `~/…`; quoted only when it has a shell-special character.
function shellPath(p, home) {
    if (!/^[\w@%+=:,./-]+$/.test(p)) return `'${p.replace(/'/g, `'\\''`)}'`;
    const rel = path.relative(home, p);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? `~/${rel}` : p;
}

/**
 * The command that copies `copy` again: the watcher script by hand (`sudo cp`, only that one needs root), the rendered ones by running
 * install.sh again (it re-renders the menu icon always, the units with the auto-start step).
 * @param {InstalledCopy} copy
 * @param {{ repoDir: string, home: string }} ctx
 */
function fixCommand(copy, { repoDir, home }) {
    if (copy.fix === 'sudo-cp') return `sudo cp ${shellPath(path.join(repoDir, copy.source), home)} ${path.dirname(copy.dest(home))}/`;
    return shellPath(path.join(repoDir, 'install.sh'), home);
}

/**
 * The differing copies grouped by their fix command, in table order: `[{ ids, cmd }]`.
 * @param {Array<{ id: string, status: string }>} copies
 * @param {{ repoDir: string, home: string }} ctx
 */
function installedCopyFixes(copies, ctx) {
    /** @type {Array<{ ids: string[], cmd: string }>} */
    const fixes = [];
    for (const c of copies) {
        const copy = INSTALLED_COPIES.find((r) => r.id === c.id);
        if (!copy || c.status !== 'differs') continue;
        const cmd = fixCommand(copy, ctx);
        const group = fixes.find((f) => f.cmd === cmd);
        if (group) group.ids.push(c.id);
        else fixes.push({ ids: [c.id], cmd });
    }
    return fixes;
}

module.exports = {
    INSTALLED_COPIES, UNIT_REPO_TOKEN, DESKTOP_REPO_TOKEN, DEFAULT_REPO_DIR_NAME,
    renderTemplate, effectiveText, compareInstalledCopy, installedCopiesState, fixCommand, installedCopyFixes,
};
