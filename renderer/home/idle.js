// Idle screensaver: after X minutes of gamepad inactivity a black overlay where the icons of the active launchers spin and bounce + a faint,
// ALSO bouncing clock (a static overlay is itself a burn-in risk on OLED). The motion is compositor animations (renderer/home/attract-motion.js:
// no JavaScript per frame — ~5 % CPU instead of the earlier rAF loop's ~16 %). `lastInputAt`/`noteActivity(gp)` run at the start of
// `pollGamepad()` every frame — any button/stick movement resets it immediately. FOCUS-DEPENDENT: only starts and counts with a focused
// window; on focus return it counts FROM ZERO (`resolveIdleFocus()` detects the edge). `isIdle`/`resolveIdleFocus` are pure
// (test/home/idle.test.js). Background: docs/dev/renderer/home.md#screensaver

import { formatClock } from '../format.js';
import { lastInputAt, setLastInputAt } from '../gamepad.js';
import { sendHeartbeat } from '../heartbeat.js';
import { launchers } from '../state.js';
import { $, FALLBACK_ICON } from '../util.js';
import { animateBounce, animateSpin } from './attract-motion.js';
import { checkIdlePower } from './idle-power.js';

// The idle time is the Settings → Power and network → "Screensaver" picker (`idleTimeout` pref, in minutes, 0 = off) — loaded and refreshed by
// renderer/ipc/pref-pushes.js through `setIdleTimeoutMinutes()`. Default: 3 minutes.
export let idleMs = 3 * 60 * 1000;

export function setIdleTimeoutMinutes(minutes) {
    idleMs = minutes > 0 ? minutes * 60 * 1000 : 0;
}

const ATTRACT_ICON_SIZE = 64; // px, see .attract-icon (styles/*.css)
const ATTRACT_SPEED_MIN = 80; // px/s
const ATTRACT_SPEED_MAX = 150;
const ATTRACT_SPIN_MIN = 30; // deg/s
const ATTRACT_SPIN_MAX = 60;
const ATTRACT_CLOCK_SPEED = 55; // px/s - the clock floats slower than the icons

let idleVisible = false;
let idleHadFocus = true; // whether the window was focused in the previous checkIdle() round (for edge detection)
/** @type {Animation[]} */
let attractAnimations = []; // every running bounce / spin — cancelled on hide (an infinite animation outlives its removed element)
let attractClockTimer = null; // the clock's text refresh (the motion is an animation, the text is not)
let attractRespawn = null; // the `resize` listener while the screensaver is up: the bounce bounds are fixed per spawn

// Is the screensaver up — the `idle` flag of the heartbeat (renderer/heartbeat.js).
export function screensaverVisible() {
    return idleVisible;
}

export function isIdle(lastInputAt, now, thresholdMs) {
    return now - lastInputAt >= thresholdMs;
}

// Processes the focus state transition (pure function): returns whether the screensaver logic should RUN this round (`run`), the next
// round's `hadFocus`, and `lastInputAt` - which is reset to `now` on focus RETURN (`!hadFocus -> hasFocus`), so the time spent in the
// background (while playing) does not count toward the screensaver time.
export function resolveIdleFocus(hasFocus, hadFocus, now, lastInputAt) {
    if (!hasFocus) return { run: false, hadFocus: false, lastInputAt };
    if (!hadFocus) return { run: true, hadFocus: true, lastInputAt: now };
    return { run: true, hadFocus: true, lastInputAt };
}

function randRange(min, max) {
    return min + Math.random() * (max - min);
}

function randSigned(min, max) {
    return (Math.random() < 0.5 ? -1 : 1) * randRange(min, max);
}

// One bouncing mover: an X wrapper (`.attract-mover`, absolutely placed) > a Y wrapper > `content` — each axis its own triangle-wave
// animation (renderer/home/attract-motion.js), so the content's own transform (the icon's spin) stays free. `width` × `height` = the
// content's box (left out: measured after rendering); the speed is a random value in `speedMin`…`speedMax` per axis.
function spawnMover(overlay, content, { width = 0, height = 0, speedMin, speedMax }) {
    const mover = document.createElement('div');
    mover.className = 'attract-mover';
    const yBox = document.createElement('div');
    yBox.appendChild(content);
    mover.appendChild(yBox);
    overlay.appendChild(mover);
    const maxX = Math.max(0, window.innerWidth - (width || content.offsetWidth));
    const maxY = Math.max(0, window.innerHeight - (height || content.offsetHeight));
    const x = animateBounce(mover, 'X', randRange(0, maxX), randSigned(speedMin, speedMax), maxX);
    const y = animateBounce(yBox, 'Y', randRange(0, maxY), randSigned(speedMin, speedMax), maxY);
    for (const anim of [x, y]) if (anim) attractAnimations.push(anim);
}

// The icons of the active (actually launchable) launchers — the `launchers` global of renderer/state.js — + the clock.
function spawnAttract() {
    const overlay = $('idleOverlay');
    for (const l of launchers) {
        const img = document.createElement('img');
        img.className = 'attract-icon';
        img.src = l.icon;
        img.alt = '';
        img.addEventListener('error', () => { img.src = FALLBACK_ICON; }, { once: true });
        spawnMover(overlay, img, {
            width: ATTRACT_ICON_SIZE, height: ATTRACT_ICON_SIZE, speedMin: ATTRACT_SPEED_MIN, speedMax: ATTRACT_SPEED_MAX,
        });
        const spin = animateSpin(img, randRange(0, 360), randSigned(ATTRACT_SPIN_MIN, ATTRACT_SPIN_MAX));
        if (spin) attractAnimations.push(spin);
    }
    // A discreet, faint clock - it BOUNCES too (a static clock would itself be a burn-in risk on OLED), but does NOT spin (readability) and
    // moves slower. Its size is measured after rendering (the font / `vh` clamp decides it); the text is checked once a second.
    const clock = document.createElement('div');
    clock.className = 'attract-clock';
    clock.textContent = formatClock(new Date());
    spawnMover(overlay, clock, { speedMin: ATTRACT_CLOCK_SPEED * 0.8, speedMax: ATTRACT_CLOCK_SPEED * 1.2 });
    attractClockTimer = setInterval(() => {
        const t = formatClock(new Date());
        if (clock.textContent !== t) clock.textContent = t;
    }, 1000);
}

function stopAttract() {
    for (const anim of attractAnimations) anim.cancel();
    attractAnimations = [];
    if (attractClockTimer) { clearInterval(attractClockTimer); attractClockTimer = null; }
    $('idleOverlay').innerHTML = '';
}

function showIdleOverlay() {
    idleVisible = true;
    spawnAttract();
    // A resolution change under the screensaver (TV mode, a monitor hot-plug): the bounce bounds are per spawn → spawn again.
    attractRespawn = () => { stopAttract(); spawnAttract(); };
    window.addEventListener('resize', attractRespawn);
    $('idleOverlay').classList.add('visible');
    sendHeartbeat(); // main hears the screensaver change at once
}

function hideIdleOverlay() {
    idleVisible = false;
    if (attractRespawn) { window.removeEventListener('resize', attractRespawn); attractRespawn = null; }
    stopAttract();
    $('idleOverlay').classList.remove('visible');
    sendHeartbeat();
}

// The launcher window lost the focus (blur - hiding on a game launch, or another window came forward). `checkIdle()` is a no-op from
// here anyway, BUT while the window is hidden requestAnimationFrame (and with it pollGamepad/checkIdle) is paused, so no round would notice
// the focus loss -> the `blur` event explicitly signals that the first `checkIdle()` on return should count from zero. Wired by
// renderer/main.js.
export function onLauncherBlur() {
    idleHadFocus = false;
    if (idleVisible) hideIdleOverlay();
}

// `true` = the screensaver was hidden by input in this frame: the caller swallows that press (it only woke the screen).
/** @returns {boolean} */
export function checkIdle() {
    // The screensaver ONLY counts/starts with a focused window. `document.hasFocus()` covers both the "hidden (game running)" AND the "another
    // window is in front" cases; on focus return `resolveIdleFocus` resets `lastInputAt` to `now` -> a fresh count.
    const now = performance.now(); // the monotonic clock of `lastInputAt` (renderer/gamepad.js)
    const f = resolveIdleFocus(document.hasFocus(), idleHadFocus, now, lastInputAt);
    idleHadFocus = f.hadFocus;
    setLastInputAt(f.lastInputAt);
    // Idle suspend / controller disconnect (renderer/home/idle-power.js) — the same focus decision and timestamp, regardless of whether the
    // screensaver is on or off.
    checkIdlePower(f.run, now, lastInputAt);
    if (!f.run || !idleMs) {
        if (idleVisible) hideIdleOverlay();
        return false;
    }
    const idle = isIdle(lastInputAt, now, idleMs);
    if (idle && !idleVisible) showIdleOverlay();
    else if (!idle && idleVisible) { hideIdleOverlay(); return true; }
    return false;
}
