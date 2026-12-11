// Startup splash dismissal (#bootSplash of index.html, styles/08-boot-splash.css): the logo's lift-off animation covers the screen
// until BOTH (1) the home screen is drawn — the menu rail #sbMenu gets its rows (renderSidebar at init) — and (2) the animation has
// played through (the `sp-total` animation on the root ends; it is `cancel`led when `data-motion="off"` / the accessibility setting
// turns the animations off — then the static logo goes away as soon as the menu is ready).
// SKIP: a button press during the splash jumps to the final frame (the finite animations are `finish()`ed — the base style IS the final
// frame), holds it for SKIP_HOLD_MS, then the splash fades out (still only once the home screen is drawn). The gamepad press arrives as a
// `splash-skip` DOM event on the root (renderer/controller/splash-gate.js `splashBlocksInput()` — which also keeps every pad input away from
// the UI behind the splash); a key press is caught here, in the window capture phase, and swallowed.
// START OVER: at startup the window is created HIDDEN while the outputs switch (lib/startup/window-reveal.js) — the page loads, and the
// animation runs, unseen. On `startup-window-shown` the animations restart from their first frame, so the splash is seen whole.
// An EXTERNAL, synchronous `<script src>` after #sbMenu (the CSP has no `'unsafe-inline'`); NOT part of the renderer bundle. No coupling to
// the renderer code: the readiness is observed in the DOM.
(function () {
    const FADE_MS = 450;          // = the `.is-leaving` transition in styles/08-boot-splash.css
    const SKIP_HOLD_MS = 500;     // a skipped splash shows the final frame this long before it fades
    const HARD_TIMEOUT_MS = 20000; // failsafe: a stuck start must not leave the splash up forever (the fatal overlay is above it anyway)
    try {
        const root = document.getElementById('bootSplash');
        const menu = document.getElementById('sbMenu');
        if (!root || !menu) return;

        let animDone = false;
        let homeReady = false;
        let leaving = false;
        let skipped = false;
        let skipHoldDone = false;

        function dismiss() {
            if (leaving) return;
            leaving = true;
            root.classList.add('is-leaving');
            // not `transitionend`: with data-motion="off" the transition is `none` and the event never comes
            setTimeout(function () {
                root.remove();
                window.removeEventListener('keydown', onKey, true);
            }, FADE_MS + 50);
        }
        function check() {
            if (animDone && homeReady && (!skipped || skipHoldDone)) dismiss();
        }
        function skip() {
            if (skipped || leaving) return;
            skipped = true;
            // the finite parts jump to their end (= the base style, the logo); the infinite ones (twinkle, flame flicker) keep running
            try {
                root.getAnimations({ subtree: true }).forEach(function (a) {
                    const timing = a.effect && a.effect.getComputedTiming();
                    if (timing && timing.iterations !== Infinity) a.finish();
                });
            } catch (e) { /* no Web Animations API → the static base style shows anyway after the fade */ }
            animDone = true;
            setTimeout(function () { skipHoldDone = true; check(); }, SKIP_HOLD_MS);
        }
        function onKey(e) {
            // the fatal error overlay (above the splash, renderer/errors.js) keeps its keys
            const fatal = document.getElementById('fatalOverlay');
            if (fatal && fatal.style.display === 'flex') return;
            e.preventDefault();
            e.stopImmediatePropagation();
            if (!e.repeat) skip();
        }
        function startOver() {
            if (animDone || skipped || leaving) return;
            try {
                root.getAnimations({ subtree: true }).forEach(function (a) { a.currentTime = 0; });
            } catch (e) { /* no Web Animations API → it simply plays on */ }
        }
        root.addEventListener('splash-skip', skip);
        window.addEventListener('keydown', onKey, true);
        if (window.launcher && typeof window.launcher.onStartupWindowShown === 'function') window.launcher.onStartupWindowShown(startOver);

        root.addEventListener('animationend', function (e) {
            if (e.target === root && e.animationName === 'sp-total') { animDone = true; check(); }
        });
        root.addEventListener('animationcancel', function (e) {
            if (e.target === root && e.animationName === 'sp-total') { animDone = true; check(); }
        });

        // animations already off at the first style resolve (no `animationcancel` will ever come) → nothing to wait for
        if (getComputedStyle(root).animationName === 'none') animDone = true;

        const observer = new MutationObserver(function () {
            if (menu.children.length > 0) { homeReady = true; observer.disconnect(); check(); }
        });
        observer.observe(menu, { childList: true });

        setTimeout(dismiss, HARD_TIMEOUT_MS);
    } catch (e) { /* the splash is cosmetic — without it the home screen simply shows */ }
})();
