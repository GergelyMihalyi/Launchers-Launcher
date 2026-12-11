// The "game strip at the bottom" strip's scrolling (sidebar-render.js places it after every draw): the selection walks right until the
// strip's middle, then it stays there and the tiles slide under it until the last one is in view — from there the selection walks on;
// back the same way (user request 2026-12-10). The tiles sit on a track (`.sb-strip-track`, sidebar-games.js), the slide is its
// compositor animation. The offset is pure (test/sidebar/sidebar-strip-scroll.test.js). Background: docs/dev/renderer/sidebar.md

const STRIP_SLIDE_MS = 180;

// The last placed strip: its section (`key`) and offset — a step on the same strip slides from the drawn place, another one is placed.
let stripPlace = { key: '', offset: 0 };

// The track's offset (px, ≥ 0) that puts the selected tile's middle on the view's middle, held between the track's two ends — a track
// narrower than the view stays at 0. Pure.
export function stripScrollOffset(selStart, selWidth, viewWidth, trackWidth) {
    const max = Math.max(0, trackWidth - viewWidth);
    return Math.round(Math.min(max, Math.max(0, selStart + selWidth / 2 - viewWidth / 2)));
}

// The track's offset as drawn right now (mid-slide too) — read before #sbView is rebuilt: the next slide starts from there, so a held
// direction glides on instead of jumping back. null = no track.
export function stripDrawnOffset(root) {
    const track = root.querySelector('.sb-strip-track');
    if (!track) return null;
    const t = getComputedStyle(track).transform;
    return !t || t === 'none' ? 0 : -new DOMMatrixReadOnly(t).m41;
}

// Places the drawn bottom strip's track; false = no track (the classic strip / another view — the caller scrolls the focus into view).
// `key` = the strip (the section); `from` = stripDrawnOffset before the redraw.
export function placeStripTrack(root, key, from) {
    const track = /** @type {HTMLElement|null} */ (root.querySelector('.sb-strip-track'));
    const strip = track && track.parentElement;
    if (!track || !strip) { stripPlace = { key: '', offset: 0 }; return false; }
    const sel = track.querySelector('.sb-tile.selected');
    const style = getComputedStyle(strip);
    const viewWidth = strip.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
    const t = track.getBoundingClientRect();
    const s = sel ? sel.getBoundingClientRect() : null;
    const offset = s ? stripScrollOffset(s.left - t.left, s.width, viewWidth, t.width) : 0;
    if (track.dataset.offset === String(offset)) return true; // an identical redraw: already there (or sliding there)
    const start = key === stripPlace.key && from != null ? from : offset;
    stripPlace = { key, offset };
    track.dataset.offset = String(offset);
    track.style.transform = `translateX(${-offset}px)`;
    if (Math.abs(start - offset) >= 1) {
        track.animate([{ transform: `translateX(${-start}px)` }, { transform: `translateX(${-offset}px)` }],
            { duration: STRIP_SLIDE_MS, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' });
    }
    return true;
}
