'use strict';

// lib/steam-env/steam-launch-option.js — the wrapper in a Steam launch option.

const test = require('node:test');
const assert = require('node:assert/strict');
const { launchOptionHasWrapper, withWrapper, launchOptionEnv, shellWord } = require('../../lib/steam-env/steam-launch-option.js');

const W = '/home/u/.local/share/launchers-launcher/steam-env.sh';

test('launchOptionHasWrapper — any form of the path; not a look-alike', () => {
    assert.equal(launchOptionHasWrapper(`${W} %command%`), true);
    assert.equal(launchOptionHasWrapper('X=1 ~/.local/share/launchers-launcher/steam-env.sh %command%'), true);
    assert.equal(launchOptionHasWrapper("'/a b/launchers-launcher/steam-env.sh' %command%"), true);
    assert.equal(launchOptionHasWrapper('/x/launchers-launcher/steam-env.sh.bak %command%'), false);
    assert.equal(launchOptionHasWrapper('mangohud %command%'), false);
    assert.equal(launchOptionHasWrapper(null), false);
});

test('withWrapper — right before %command%, the user\'s text kept; the old args-only form; already there → unchanged', () => {
    assert.equal(withWrapper('', W), `${W} %command%`);
    assert.equal(withWrapper('PROTON_ENABLE_HDR=1 mangohud %command% -novid', W), `PROTON_ENABLE_HDR=1 mangohud ${W} %command% -novid`);
    assert.equal(withWrapper('-novid -console', W), `${W} %command% -novid -console`);
    assert.equal(withWrapper(`  ${W} %command%  `, W), `${W} %command%`);
    assert.equal(withWrapper('', "/home/a b/it's/steam-env.sh"), "'/home/a b/it'\\''s/steam-env.sh' %command%");
});

test('shellWord — plain paths bare, the rest single-quoted', () => {
    assert.equal(shellWord('/a/b-c_d.sh'), '/a/b-c_d.sh');
    assert.equal(shellWord('/a b/$x'), "'/a b/$x'");
});

test('launchOptionEnv — the leading NAME=value words only', () => {
    assert.deepEqual(launchOptionEnv('PROTON_ENABLE_WAYLAND=1 PROTON_FSR4_UPGRADE="4.1" mangohud X=2 %command%'),
        { PROTON_ENABLE_WAYLAND: '1', PROTON_FSR4_UPGRADE: '4.1' });
    assert.deepEqual(launchOptionEnv('%command% A=1'), {});
    assert.deepEqual(launchOptionEnv('A="open'), {});
    assert.deepEqual(launchOptionEnv(undefined), {});
});
