'use strict';

// The repo's file inventory for the source-level tests: one recursive listing, and ONE definition of what counts as source — before,
// the contract tests each walked the tree themselves and disagreed about it (the line-length check saw fewer shell scripts than the
// shellcheck, the colour check only two levels of styles/).

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

// Never walked: the dependencies, git, and the gitignored `.claude/` (agent worktrees — a whole second copy of the repo).
const NEVER = ['node_modules', '.git', '.claude'];
// A file this big is a generated blob, not text a repo-wide scan should read (`skipBlobs`).
const BLOB_BYTES = 2 * 1024 * 1024;

/**
 * Every file under the repo-relative `dir` (`''` = the whole repo) whose name matches `match` (an extension such as `'.js'`, or a
 * RegExp), recursively, sorted, as repo-relative `/` paths. `skip`: more file / folder names to leave out; `skipBlobs`: leave out a
 * file over BLOB_BYTES (a repo-wide text scan).
 * @param {string} dir @param {string | RegExp} match @param {{ skip?: string[], skipBlobs?: boolean }} [opts]
 * @returns {string[]}
 */
function listFiles(dir, match, { skip = [], skipBlobs = false } = {}) {
    const skipped = new Set([...NEVER, ...skip]);
    const matches = typeof match === 'string' ? (/** @type {string} */ name) => name.endsWith(match) : (name) => match.test(name);
    const out = [];
    (function walk(rel) {
        const entries = fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true });
        for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
            if (skipped.has(e.name)) continue;
            const child = rel ? `${rel}/${e.name}` : e.name;
            if (e.isDirectory()) walk(child);
            else if (matches(e.name) && !(skipBlobs && fs.statSync(path.join(ROOT, child)).size > BLOB_BYTES)) out.push(child);
        }
    })(dir);
    return out;
}

/** What counts as source, by kind (`file-size`, `line-length`, `dead-exports`, `shell` … all take it from here). */
const SOURCE_KINDS = {
    js: () => ['main.js', 'preload.js', 'bootstrap.js', ...['lib', 'renderer', 'shared', 'bin', 'tools'].flatMap((d) => listFiles(d, '.js'))],
    css: () => listFiles('styles', '.css'),
    // .githooks/ holds extensionless hook scripts (+ their lib.sh); tools/*.sh: some exist only in the development repository
    sh: () => ['install.sh', 'get-launchers-launcher.sh', ...listFiles('bin', '.sh'), ...listFiles('.githooks', /./),
        ...listFiles('tools', '.sh')],
};

/** The source files of the given kinds, repo-relative. @param {...('js' | 'css' | 'sh')} kinds @returns {string[]} */
function sourceFiles(...kinds) {
    return kinds.flatMap((kind) => SOURCE_KINDS[kind]());
}

/** A repo file's text. @param {string} rel repo-relative */
function readRepoFile(rel) {
    return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

module.exports = { ROOT, listFiles, sourceFiles, readRepoFile };
