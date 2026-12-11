'use strict';

// lib/update/git-run.js — the self-update's git calls never prompt: no terminal prompt, no askpass program, ssh in batch mode.

const test = require('node:test');
const assert = require('node:assert/strict');
const { gitEnv, createGitRunner } = require('../../lib/update/git-run.js');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { tmpDir } = require('../helpers/fs.js');

test('gitEnv — no prompt of any kind; the rest of the env and a user\'s own GIT_SSH_COMMAND kept', () => {
    const env = gitEnv({ PATH: '/bin', SSH_ASKPASS: '/usr/bin/ksshaskpass', GIT_ASKPASS: '/x', SSH_AUTH_SOCK: '/run/a' });
    assert.deepEqual(env, {
        PATH: '/bin', SSH_AUTH_SOCK: '/run/a', GIT_TERMINAL_PROMPT: '0', SSH_ASKPASS_REQUIRE: 'never', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes',
    });
    assert.equal(gitEnv({ GIT_SSH_COMMAND: 'ssh -i k' }).GIT_SSH_COMMAND, 'ssh -i k');
    assert.equal(gitEnv({ GIT_SSH: '/bin/my-ssh' }).GIT_SSH_COMMAND, undefined);
    assert.equal(gitEnv({}, true).GIT_SSH_COMMAND, undefined);
});

test('createGitRunner — git runs in the repo with that env (seen from a git alias\'s shell)', async () => {
    process.env.SSH_ASKPASS = '/usr/bin/ksshaskpass';
    const dir = tmpDir('gl-gitrun-');
    const git = createGitRunner(dir);
    const { stdout } = await git(['-c', 'alias.showenv=!env; pwd', 'showenv']);
    assert.match(stdout, /^GIT_TERMINAL_PROMPT=0$/m);
    assert.match(stdout, /^SSH_ASKPASS_REQUIRE=never$/m);
    assert.doesNotMatch(stdout, /^SSH_ASKPASS=/m);
    assert.ok(stdout.trim().endsWith(dir), stdout);
});

test('createGitRunner — the repo\'s own core.sshCommand (a deploy key) is used, not replaced by the batch-mode ssh', async () => {
    const dir = tmpDir('gl-gitrun-ssh-');
    const log = path.join(dir, 'ssh.log');
    const fake = path.join(dir, 'fake-ssh.sh');
    fs.writeFileSync(fake, `#!/bin/sh\necho "$@" >> "${log}"\nexit 1\n`, { mode: 0o755 });
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
    const git = (args) => execFileSync('git', args, { cwd: dir, env, stdio: 'pipe' });
    git(['init', '--quiet']);
    git(['config', 'core.sshCommand', fake]);
    git(['remote', 'add', 'origin', 'ssh://git@nonexistent.invalid/x.git']);
    const saved = process.env.GIT_SSH_COMMAND;
    delete process.env.GIT_SSH_COMMAND;
    try {
        await assert.rejects(createGitRunner(dir)(['fetch', '--quiet']));
    } finally {
        if (saved !== undefined) process.env.GIT_SSH_COMMAND = saved;
    }
    assert.match(fs.readFileSync(log, 'utf8'), /git@nonexistent\.invalid/);
});
