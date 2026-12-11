// @ts-check
'use strict';

// The outputs' timings (one domain file of lib/timings.js — require that, not this): the startup monitor / audio / CEC, the TV-mode
// exit, the monitor switch confirmation.

// --- Startup: outputs, TV, CEC (main.js, lib/output/startup-outputs.js) ---
// We wait at most this long for the startup outputs (monitor + audio) BEFORE showing the (hidden, already
// loading) window — after that it is shown regardless (lib/startup/window-reveal.js).
const STARTUP_OUTPUTS_MAX_WAIT_MS = 7000;
// Own limit of each startup step (monitor or audio device) — shorter than the wait above so a stuck step
// is logged under its own name.
const STARTUP_STEP_TIMEOUT_MS = 6000;
// The second (confirming) round of the startup window move after `did-finish-load` + the reveal.
const STARTUP_WINDOW_MOVE_RETRY_MS = 1500;
// X11 window move (GNOME, `main.js` `moveLauncherToOutput`): waiting for leaving fullscreen
// (`leave-full-screen`), and for a just-enabled monitor to appear in Electron's `screen` list (it updates
// asynchronously after the monitor switch) — at this interval, this many times.
const X11_FULLSCREEN_LEAVE_MS = 600;
const X11_DISPLAY_POLL_MS = 250;
const X11_DISPLAY_POLL_TRIES = 12;
// GPU status check after `did-finish-load` (lib/startup/gpu-fallback.js): by then Chromium has switched to software
// rendering after a failed GPU process.
const GPU_CHECK_DELAY_MS = 3000;
// TV power-on over CEC (`cec-toolbox on` / `cec-ctl --image-view-on`).
const CEC_POWER_ON_TIMEOUT_MS = 6000;
// `cec-ctl` exits 0 even when the TV did not acknowledge, so after each power-on attempt the TV's power state is asked this long later
// (time to start waking: it then reports `to-on` / `on`); without that answer the power-on is sent again, at most this many times in all
// (lib/output/startup-outputs.js `powerOnTvVerified`).
const CEC_POWER_ON_VERIFY_MS = 2500;
const CEC_POWER_ON_TRIES = 3;
// The startup audio device (the TV's HDMI sink) only shows up in PipeWire once the TV has woken up — after the
// CEC power-on, seconds AFTER the launcher started. A missing sink is re-checked at this interval, this many times
// (`audio.waitForStartupSink`, in the background — the window does not wait for it).
const STARTUP_SINK_POLL_MS = 1000;
const STARTUP_SINK_POLL_TRIES = 30;

// --- TV-mode exit (lib/output/tv-mode.js, lib/ipc/tv-mode-ipc.js) ---
// Monitor and audio restore per step; disconnecting the controllers over BT takes longer (several devices,
// `bluetoothctl disconnect` one by one).
const TV_EXIT_STEP_TIMEOUT_MS = 6000;
// A DISABLED monitor can flap its hotplug line (HPD) — the ultrawide on HDMI-A-1 disconnects/reconnects every ~5 s while it gets no
// signal (journal 2026-11-02) — so at the desktop restore it may be "not connected" for a second or two. Re-checked at this interval,
// this many times (together shorter than TV_EXIT_STEP_TIMEOUT_MS).
const MONITOR_RESTORE_RETRY_MS = 500;
const MONITOR_RESTORE_RETRY_TRIES = 8;
// The desktop monitor's own HDMI/DP sink only comes back once that monitor is enabled again (the monitor step runs in parallel) —
// the exact saved sink is re-checked at this interval, this many times (together shorter than TV_EXIT_STEP_TIMEOUT_MS).
const TV_EXIT_SINK_POLL_MS = 500;
const TV_EXIT_SINK_POLL_TRIES = 10;
// …but no later than this from the audio step's start: a slow `pactl` (PipeWire re-enumerating HDMI) must still leave the prefix
// fallback + `set-default-sink` room inside TV_EXIT_STEP_TIMEOUT_MS, or the step times out and the desktop stays on the TV sink.
const TV_EXIT_SINK_POLL_BUDGET_MS = 4000;
// The optional TV standby (`display.standbyOnExit`) AFTER the above.
const CEC_STANDBY_TIMEOUT_MS = 4000;

// --- Monitor switch confirmation (lib/output/monitor-switch.js) ---
// How long to wait for the ✕ confirmation before the previous layout is restored. The timer runs on the
// MAIN side — the renderer may be on a dark screen.
const MONITOR_CONFIRM_MS = 15000;
// If the output to restore (typically the TV turned off meanwhile) is not connected yet, try once more this
// long after the CEC wake-up.
const MONITOR_REVERT_RETRY_MS = 4000;

module.exports = {
    STARTUP_OUTPUTS_MAX_WAIT_MS, STARTUP_STEP_TIMEOUT_MS, STARTUP_WINDOW_MOVE_RETRY_MS, X11_FULLSCREEN_LEAVE_MS, X11_DISPLAY_POLL_MS,
    X11_DISPLAY_POLL_TRIES, GPU_CHECK_DELAY_MS, CEC_POWER_ON_TIMEOUT_MS, CEC_POWER_ON_VERIFY_MS, CEC_POWER_ON_TRIES, STARTUP_SINK_POLL_MS,
    STARTUP_SINK_POLL_TRIES, TV_EXIT_STEP_TIMEOUT_MS, MONITOR_RESTORE_RETRY_MS, MONITOR_RESTORE_RETRY_TRIES, TV_EXIT_SINK_POLL_MS,
    TV_EXIT_SINK_POLL_TRIES, TV_EXIT_SINK_POLL_BUDGET_MS, CEC_STANDBY_TIMEOUT_MS, MONITOR_CONFIRM_MS, MONITOR_REVERT_RETRY_MS,
};
