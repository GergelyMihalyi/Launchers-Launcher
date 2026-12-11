// The sidebar's backdrop (#sbBackdrop, darkened by the CSS): the view's image — the selected game's art — on a layer of its own. With
// `fade` (the game strip at the bottom — user request 2026-12-10) a new image fades in over the old one, quick enough for a held
// direction; a layer that is fully in drops the ones under it. Otherwise the image is swapped at once. Background: docs/dev/renderer/sidebar.md

import { sbArtUrl } from './sidebar-strip-html.js';
import { $, ignoreError } from '../util.js';

const BACKDROP_FADE_MS = 200;
const BACKDROP_MAX_LAYERS = 3; // a held direction (95 ms steps): the base + two fading in; more → the oldest goes

let shownUrl = '';

// `img` = a path / URL, or null = no backdrop (the ambient glow; the last art stays on its layer while the backdrop fades out).
export function showSidebarBackdrop(img, fade) {
    const bd = $('sbBackdrop');
    if (!bd) return;
    const wasShown = bd.classList.contains('active');
    bd.classList.toggle('active', !!img);
    if (!img) return;
    const url = `url("${sbArtUrl(img)}")`;
    if (url === shownUrl && bd.lastElementChild) return;
    shownUrl = url;
    const layer = document.createElement('div');
    layer.className = 'sb-backdrop-layer';
    layer.style.backgroundImage = url;
    // Nothing on screen to fade from (the backdrop was off) or no fade → the new image alone.
    if (!fade || !wasShown) bd.replaceChildren(layer);
    else {
        while (bd.children.length >= BACKDROP_MAX_LAYERS) bd.firstElementChild.remove();
        bd.append(layer);
        layer.animate([{ opacity: 0 }, { opacity: 1 }], { duration: BACKDROP_FADE_MS, easing: 'ease-out' }).finished.then(() => {
            while (layer.previousElementSibling) layer.previousElementSibling.remove();
        }).catch(ignoreError);
    }
}
