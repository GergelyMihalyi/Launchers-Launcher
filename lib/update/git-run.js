// @ts-check
'use strict';

// The self-update's git calls (lib/update/self-update.js): in the repo, with a time limit, and NEVER interactive. The launcher's env
// carries the session's `SSH_ASKPASS` (KDE: ksshaskpass): with the SSH key not in the agent, `git fetch` would open a passphrase
// dialog that the foreground guard pushes behind the kiosk window within 500 ms — the fetch would hang until its timeout and the
// Update view say "offline". So a missing credential fails at once, with git's own message. Background:
// docs/dev/install-update.md#self-update-and-rollback

/**
 * The env of a git call: no terminal prompt, no askpass program (git's or ssh's), ssh in batch mode (no passphrase / host-key
 * question). An ssh command of the user's own is kept: `GIT_SSH_COMMAND` / `GIT_SSH` in the env, or the repo's `core.sshCommand`
 * (`ownSsh` — a set `GIT_SSH_COMMAND` would override it: a deploy key configured the git way was ignored). Without the batch flag ssh
 * still cannot ask: no askpass, no terminal. Pure.
 * @param {NodeJS.ProcessEnv} env @param {boolean} [ownSsh] the repo has a `core.sshCommand`
 * @returns {NodeJS.ProcessEnv}
 */
function gitEnv(env, ownSsh = false) {
    /** @type {NodeJS.ProcessEnv} */
    const out = { ...env, GIT_TERMINAL_PROMPT: '0', SSH_ASKPASS_REQUIRE: 'never' };
    if (!env.GIT_SSH_COMMAND && !env.GIT_SSH && !ownSsh) out.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes';
    delete out.GIT_ASKPASS;
    delete out.SSH_ASKPASS;
    return out;
}

/**
 * `git <args>` in `repoRoot` — lazily requires lib/exec.js (self-update.js is in `bootstrap.js`'s early require).
 * @param {string} repoRoot
 * @returns {(args: string[], timeoutMs?: number) => Promise<{ stdout: string, stderr: string }>}
 */
function createGitRunner(repoRoot) {
    const { execFileAsync, EXEC_TIMEOUT_MS } = require('../exec.js');
    /** @type {Promise<boolean>|null} */
    let ownSsh = null; // read once: the repo's own `core.sshCommand`
    const hasOwnSsh = () => (ownSsh ||= execFileAsync('git', ['config', '--get', 'core.sshCommand'],
        { cwd: repoRoot, timeout: EXEC_TIMEOUT_MS, env: gitEnv(process.env, true) }).then((r) => !!r.stdout.trim(), () => false));
    return async (args, timeoutMs = EXEC_TIMEOUT_MS) =>
        execFileAsync('git', args, { cwd: repoRoot, timeout: timeoutMs, env: gitEnv(process.env, await hasOwnSsh()) });
}

module.exports = { gitEnv, createGitRunner };
