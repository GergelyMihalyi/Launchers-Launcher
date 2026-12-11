'use strict';

// The scripted controller of a user-guide clip: a fake DualSense behind `navigator.getGamepads`, read by the app's own running poll
// loop (the real input path — edge triggers, repeat, holds), and the on-screen badge that shows the viewer which button it presses.
// The badge and the hidden first-use tip bubble exist only in the recording page; the app itself is untouched.

const { ev, sleep } = require('./user-guide-harness.js');

const TAP_MS = 140; // long enough for the idle-throttled poll (~15 fps) to see the press
const HOLD_LABEL_MS = 350; // a press held this long gets the "HOLD" caption

// Button name → the badge: a pad glyph (`action`, through the app's own btnGlyph) or a text chip. Colors follow the app's hint chips.
const BADGES = {
    cross: { action: 'confirm', color: '#4f7fe0' },
    circle: { action: 'back', color: '#d0463e' },
    square: { action: 'alt', color: '#c065b4' },
    triangle: { action: 'menu', color: '#2fa684' },
    ps: { action: 'home' },
    select: { action: 'view', caption: 'SELECT' },
    start: { action: 'start', caption: 'START' },
    l1: { text: 'L1' }, r1: { text: 'R1' }, l2: { text: 'L2' }, r2: { text: 'R2' },
    up: { text: '▲' }, down: { text: '▼' }, left: { text: '◀' }, right: { text: '▶' },
};

const HUD_CSS = `
#tipBubble { display: none !important; }
#clipHud { position: fixed; right: 3.5rem; bottom: 6.5rem; z-index: 2147483647; display: flex; align-items: center; gap: 0.8rem;
    padding: 0.6rem 1.4rem 0.6rem 0.6rem; border-radius: 4rem; background: rgba(8, 10, 14, 0.85);
    border: 2px solid rgba(255, 255, 255, 0.28); box-shadow: 0 0.6rem 2rem rgba(0, 0, 0, 0.55);
    font: 700 2rem/1 "Inter", sans-serif; color: #fff; opacity: 0; transition: opacity 220ms; }
#clipHud.on { opacity: 1; }
#clipHud.solo { padding-right: 0.6rem; }
#clipHud .clip-hud-btn { min-width: 5.2rem; height: 5.2rem; padding: 0 0.8rem; box-sizing: border-box; border-radius: 2.6rem;
    display: grid; place-items: center; font-size: 2.6rem; background: #3a4150; }
#clipHud .clip-hud-label { letter-spacing: 0.08em; font-size: 1.5rem; opacity: 0.9; }
`;

// Page side: the fake pad (its held buttons in `held`) + the badge; `window.__clipPad.down/up(name)`.
const PAGE_SETUP = `
    const BADGES = ${JSON.stringify(BADGES)};
    const held = new Set();
    const pad = () => ({ index: 0, connected: true, mapping: 'standard', timestamp: performance.now(),
        id: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)',
        buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: held.has(i), touched: held.has(i), value: held.has(i) ? 1 : 0 })),
        axes: [0, 0, 0, 0] });
    navigator.getGamepads = () => [pad()];
    const style = document.createElement('style');
    style.textContent = ${JSON.stringify(HUD_CSS)};
    document.head.append(style);
    const hud = document.createElement('div');
    hud.id = 'clipHud';
    const btn = document.createElement('span');
    btn.className = 'clip-hud-btn';
    const label = document.createElement('span');
    label.className = 'clip-hud-label';
    hud.append(btn, label);
    document.body.append(hud);
    let hideTimer = null;
    let holdTimer = null;
    const setLabel = (text) => { label.textContent = text || ''; hud.classList.toggle('solo', !text); };
    window.__clipPad = {
        down(name) {
            const b = BADGES[name];
            held.add(BTN[name]);
            btn.textContent = b.action ? btnGlyph(b.action) : b.text;
            btn.style.background = b.color || '';
            setLabel(b.caption);
            clearTimeout(hideTimer);
            clearTimeout(holdTimer);
            holdTimer = setTimeout(() => setLabel(b.caption ? b.caption + ' · HOLD' : 'HOLD'), ${HOLD_LABEL_MS});
            hud.classList.add('on');
            btn.animate([{ transform: 'scale(1)' }, { transform: 'scale(0.82)' }, { transform: 'scale(1)' }], { duration: 180 });
        },
        up(name) {
            held.delete(BTN[name]);
            clearTimeout(holdTimer);
            hideTimer = setTimeout(() => hud.classList.remove('on'), 900);
        },
    };
    return 0;`;

// `hud` moves the badge ({ right, bottom } CSS lengths) — into a clip's cropped region.
async function installPad(win, hud = {}) {
    await ev(win, PAGE_SETUP);
    await ev(win, `Object.assign(document.getElementById('clipHud').style, ${JSON.stringify(hud)}); return 0;`);
}

// Presses `name` for `holdMs`, then waits `afterMs` with nothing pressed.
async function press(win, name, holdMs = TAP_MS, afterMs = 0) {
    if (!BADGES[name]) throw new Error(`unknown button: ${name}`);
    await ev(win, `__clipPad.down(${JSON.stringify(name)}); return 0;`);
    await sleep(holdMs);
    await ev(win, `__clipPad.up(${JSON.stringify(name)}); return 0;`);
    await sleep(afterMs);
}

module.exports = { BADGES, TAP_MS, installPad, press };
