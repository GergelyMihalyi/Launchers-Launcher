// The input gate of the startup splash (#bootSplash, renderer/boot/boot-splash.js), which covers the UI: while it is up NO pad input reaches
// the UI behind it (not even L1/R1 or a PS combo). A NEW press asks it to skip to its final frame (a `splash-skip` DOM event — the boot
// script is outside the bundle). After it is gone, the input stays blocked until every button/stick is released, so the press that skipped
// it does not act on the home screen / the setup wizard (the sticks do not count — see below). `pollGamepad()` (renderer/gamepad.js)
// asks it before any input branch. Background: docs/dev/renderer/home.md#startup-splash

// Returns true while the input is blocked; once released, the gate stays open for good.
let splashGateOpen = false;
let splashPrevPressed = false;
export function splashBlocksInput(gp) {
    if (splashGateOpen) return false;
    // buttons only: a drifting stick / a trigger axis resting at -1 would keep the gate shut for good
    const anyPressed = !!gp && gp.buttons.some((b) => b && b.pressed);
    const splash = document.getElementById('bootSplash');
    if (splash) {
        if (anyPressed && !splashPrevPressed) splash.dispatchEvent(new Event('splash-skip'));
        splashPrevPressed = anyPressed;
        return true;
    }
    if (anyPressed) return true;
    splashGateOpen = true;
    return false;
}
