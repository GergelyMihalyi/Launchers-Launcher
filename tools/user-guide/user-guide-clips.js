'use strict';

// Records the README / user guide clips (docs/user-guide/clips/*.webp) from the REAL UI: the offscreen page of user-guide-harness.js
// with the made-up sample data, driven by the scripted controller of user-guide-pad.js (the app's own input path, the pressed button
// shown on screen) and recorded by user-guide-recorder.js. One clip = one `CLIPS` row: its preference overrides and its button steps.
//
// Run (from the repo root, also works from the agent sandbox):
//   npm run user-guide-clips                    all clips
//   npm run user-guide-clips -- --only=home     only the named ones (comma-separated)
// Output: docs/user-guide/clips/<name>.webp (USER_GUIDE_CLIPS_OUT overrides). Exits non-zero on a renderer error. Re-run only after a
// notable visible change: every committed version of a clip stays in the git history.

const path = require('node:path');
const fs = require('node:fs');
const { app } = require('electron');
const { root, sleep, ev, waitFor, settle, fresh, takeErrors, runMaker } = require('./user-guide-harness.js');
const { TAP_MS, installPad, press } = require('./user-guide-pad.js');
const { startRecording } = require('./user-guide-recorder.js');

const OUT = process.env.USER_GUIDE_CLIPS_OUT || path.join(root, 'docs', 'user-guide', 'clips');
const LEAD_MS = 1200; // the still first frames before the first press
const TAIL_MS = 1600; // the still last frames before the loop starts over
const STEP_MS = 550; // the default pause after a press: time to see what it did

// A step: `btn` (user-guide-pad.js BADGES) pressed for `holdMs`, then `after` ms with nothing pressed.
const tap = (btn, after = STEP_MS) => ({ btn, holdMs: TAP_MS, after });
const hold = (btn, holdMs, after = STEP_MS) => ({ btn, holdMs, after });
const taps = (btn, n, after = STEP_MS) => Array.from({ length: n }, () => tap(btn, after));

const CLIPS = [
    {
        // The home screen: the recent-games strip (the details and the backdrop follow the selection), the buttons under it, the
        // sections (L2/R2) and the menu (○) — and back to the start, so the loop has no seam.
        name: 'home',
        steps: [
            ...taps('right', 2, 900), tap('down', 1000), tap('up', 700), ...taps('left', 2, 700),
            tap('r2', 1300), ...taps('right', 2, 600), tap('r2', 1300),
            tap('circle', 1300), ...taps('up', 2, 600), tap('cross', 1200),
        ],
    },
    {
        // The Games panel (△): every launcher's games in one list, one source (R2) as a cover grid, a favorite (□ held), the
        // filters (△).
        name: 'games-panel',
        steps: [
            tap('triangle', 1300), ...taps('down', 2, 500), ...taps('r2', 2, 1200), ...taps('right', 2, 500), hold('square', 900, 1300),
            tap('down', 800), tap('triangle', 1100), tap('down', 600), tap('right', 1400), tap('circle', 1600), tap('circle', 1000),
        ],
    },
    {
        // Search (Select in the Games panel) with the on-screen keyboard: the list narrows with every letter — "rob".
        name: 'search',
        steps: [
            tap('triangle', 1200), tap('select', 1000),
            tap('down', 250), ...taps('right', 7, 200), tap('cross', 800),
            ...taps('left', 3, 200), tap('cross', 800),
            tap('up', 250), ...taps('left', 3, 200), tap('cross', 1300),
            tap('circle', 1000), ...taps('down', 2, 500), tap('circle', 900), tap('circle', 1000),
        ],
    },
    {
        // "Game strip at the bottom": the art fills the screen, □ opens the game's own page, ▼ its settings and details.
        name: 'game-page',
        prefs: { gameStripBottom: true },
        steps: [
            ...taps('right', 2, 1000), ...taps('left', 2, 900), tap('square', 1500), tap('right', 600), tap('left', 800),
            tap('down', 1300), ...taps('down', 3, 500), ...taps('up', 4, 500), tap('circle', 1000),
        ],
    },
    {
        // Settings (Select): the categories, a category's items, the controls help, a switch flipped in place (✕).
        name: 'settings',
        steps: [
            tap('select', 1300), ...taps('down', 3, 600), tap('right', 900), ...taps('down', 2, 600), tap('cross', 2000),
            tap('circle', 900), ...taps('down', 2, 600), tap('cross', 1300), tap('circle', 700), tap('circle', 1000),
        ],
    },
    {
        // The first-run setup wizard, step by step to "Done": language, keyboard (QWERTY), launchers (one more ticked, ▲ wraps to
        // "Next"), game folder, monitor, audio, controller, controls. Only the middle of the screen — the wizard is a popup.
        name: 'setup-wizard',
        setup: `openSetupWizard(false); return 0;`,
        ready: `setupWizard.isOpen() && wizChoices.selftest.length > 0 && !!wizChoices.emuSetup`,
        record: { crop: { x: 560, y: 60, width: 800, height: 960 }, width: 600 },
        hud: { right: '584px', bottom: '84px' },
        steps: [
            tap('cross', 1300), tap('cross', 1300), tap('down', 700), tap('cross', 1300),
            ...taps('down', 3, 500), tap('cross', 900), ...taps('up', 4, 450), tap('cross', 1300),
            ...taps('cross', 4, 1300), tap('cross', 2400),
        ],
    },
];

async function recordClip(win, clip) {
    await fresh(win, clip.prefs);
    await installPad(win, clip.hud);
    if (clip.setup) await ev(win, clip.setup);
    if (clip.ready) await waitFor(win, clip.ready);
    await settle(win);
    const rec = startRecording(win, clip.record);
    await sleep(LEAD_MS);
    for (const step of clip.steps) await press(win, step.btn, step.holdMs, step.after);
    await sleep(TAIL_MS);
    const out = path.join(OUT, `${clip.name}.webp`);
    const { seconds } = await rec.stop(out);
    const kib = Math.round(fs.statSync(out).size / 1024);
    process.stdout.write(`  ${clip.name}.webp  ${seconds.toFixed(1)} s  ${kib} KiB\n`);
}

function selectedClips() {
    const arg = process.argv.find((a) => a.startsWith('--only='));
    if (!arg) return CLIPS;
    const names = arg.slice('--only='.length).split(',');
    const unknown = names.filter((n) => !CLIPS.some((c) => c.name === n));
    if (unknown.length) throw new Error(`unknown clip: ${unknown.join(', ')} (known: ${CLIPS.map((c) => c.name).join(', ')})`);
    return CLIPS.filter((c) => names.includes(c.name));
}

async function main(win) {
    fs.mkdirSync(OUT, { recursive: true });
    const errors = [];
    for (const clip of selectedClips()) {
        await recordClip(win, clip);
        errors.push(...await takeErrors(win, clip.name));
    }
    if (errors.length) {
        process.stdout.write(`renderer errors:\n${errors.join('\n')}\n`);
        app.exit(1);
        return;
    }
    process.stdout.write(`done: ${OUT}\n`);
    app.exit(0);
}

runMaker(main);
