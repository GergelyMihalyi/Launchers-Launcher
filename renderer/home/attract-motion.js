// The screensaver's motion as compositor animations (Web Animations): an icon / the clock bounces off the screen edges and an icon spins,
// with NO JavaScript per frame. The wall bounce of one axis at a constant speed is a triangle wave — 0 → max, `alternate`, infinite —
// and the starting position + direction become a negative delay (time already "elapsed" in the cycle); X and Y are two nested elements
// (renderer/home/idle.js builds them), the spin a third. Measured 2026-12-08 (nested KWin, 7 icons): the earlier per-frame JS loop with the
// icons' `drop-shadow` cost ~16 % CPU at 1080p (~15 % at 4K), this ~5 %, the glow kept — a compositor animation rasterizes the filtered
// icon once and only moves the texture. The pure timing functions are tested (test/home/attract-motion.test.js).

/**
 * One axis: from `pos` (clamped to 0…max) at `v` px/s (the sign = the direction), bouncing between 0 and `max`.
 * `null` when there is nowhere to move (`max` ≤ 0) or no speed.
 * @param {number} pos @param {number} v @param {number} max
 * @returns {{ durationMs: number, delayMs: number } | null}
 */
export function bounceTiming(pos, v, max) {
    const speed = Math.abs(v);
    if (!(max > 0) || !(speed > 0)) return null;
    const p = Math.min(Math.max(pos, 0), max);
    const leg = max / speed; // seconds for one wall-to-wall run
    const elapsed = v > 0 ? p / speed : leg + (max - p) / speed;
    return { durationMs: leg * 1000, delayMs: -elapsed * 1000 };
}

/**
 * The spin: from `rot` degrees at `vr` deg/s (negative = counter-clockwise). `null` without speed.
 * @param {number} rot @param {number} vr
 * @returns {{ durationMs: number, delayMs: number, direction: 'normal'|'reverse' } | null}
 */
export function spinTiming(rot, vr) {
    const speed = Math.abs(vr);
    if (!(speed > 0)) return null;
    const angle = ((rot % 360) + 360) % 360;
    // `reverse` plays 360 → 0, so the elapsed time is measured from 360.
    const elapsed = vr > 0 ? angle / speed : (360 - angle) / speed;
    return { durationMs: (360 / speed) * 1000, delayMs: -elapsed * 1000, direction: vr > 0 ? 'normal' : 'reverse' };
}

/**
 * Starts the endless bounce of `el` along `axis` (a `translateX` / `translateY` transform); without motion it is only placed. The caller
 * `cancel()`s the returned animation — an infinite one stays in the timeline even after its element is removed.
 * @param {Element} el @param {'X'|'Y'} axis @param {number} pos @param {number} v @param {number} max
 * @returns {Animation|null}
 */
export function animateBounce(el, axis, pos, v, max) {
    const timing = bounceTiming(pos, v, max);
    if (!timing) {
        /** @type {HTMLElement} */ (el).style.transform = `translate${axis}(${Math.max(0, pos)}px)`;
        return null;
    }
    return el.animate([{ transform: `translate${axis}(0px)` }, { transform: `translate${axis}(${max}px)` }], {
        duration: timing.durationMs, delay: timing.delayMs, iterations: Infinity, direction: 'alternate', easing: 'linear',
    });
}

/**
 * Starts the endless spin of `el` (the caller `cancel()`s it, as above). No-op without speed.
 * @param {Element} el @param {number} rot @param {number} vr
 * @returns {Animation|null}
 */
export function animateSpin(el, rot, vr) {
    const timing = spinTiming(rot, vr);
    if (!timing) return null;
    return el.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], {
        duration: timing.durationMs, delay: timing.delayMs, iterations: Infinity, direction: timing.direction, easing: 'linear',
    });
}
