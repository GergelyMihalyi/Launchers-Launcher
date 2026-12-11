// @ts-check
'use strict';

// System-action whitelist (`systemctl poweroff/reboot/suspend`) + the state machine of the session-only sleep timer.
// `createSystemPower({ log, sendToRenderer })`. ⚠️ `systemctl`, NOT `loginctl` (it has no such subcommand); `--no-ask-password`
// (no polkit agent in kiosk). The sleep timer is DELIBERATELY session-only (NOT in the config — a timer auto-arming at startup is
// unwanted on a kiosk): after it expires (30/60/90 min) `suspend`, with a `sleep-timer-warning` push in the last minute.
// The timer runs on the WALL clock, checked every `SLEEP_TIMER_TICK_MS`: a suspend stops the monotonic clock, so a plain `setTimeout`
// fired its remaining minutes AFTER a resume (and suspended again). A deadline passed more than `SLEEP_TIMER_LATE_MS` ago was slept
// through → the timer ends without a suspend (the machine already slept); every end pushes `sleep-timer-changed`.

const { execFileAsync, EXEC_TIMEOUT_MS } = require('./exec.js');
const { SLEEP_TIMER_TICK_MS, SLEEP_TIMER_WARN_MS, SLEEP_TIMER_LATE_MS } = require('./timings.js');

const SYSTEM_ACTIONS = { poweroff: 'poweroff', reboot: 'reboot', suspend: 'suspend' };
const SLEEP_TIMER_OPTIONS = [0, 30, 60, 90];

function createSystemPower({ log, sendToRenderer, exec = execFileAsync }) {
    const logFn = log || (() => {});
    let sleepTimerMinutes = 0;
    let sleepTimerEndsAt = null;
    let sleepTimerTick = null;
    let sleepTimerWarned = false;

    // No `sendToRenderer` on the success branch: by then the machine is powering off/sleeping.
    async function runSystemAction(verb) {
        try {
            logFn(`system-action: systemctl ${verb}`);
            await exec('systemctl', ['--no-ask-password', verb], { timeout: EXEC_TIMEOUT_MS });
        } catch (err) {
            logFn(`system-action (${verb}) error: ${err.message}`);
            sendToRenderer('system-action-failed', { action: verb, message: err.message });
        }
    }

    function dispatchSystemAction(action) {
        // own keys only: `constructor` / `__proto__` from the renderer are no actions
        const verb = typeof action === 'string' && Object.hasOwn(SYSTEM_ACTIONS, action) ? SYSTEM_ACTIONS[action] : null;
        if (!verb) { logFn(`system-action: unknown action: ${String(action).slice(0, 60)}`); return; }
        runSystemAction(verb);
    }

    function clearSleepTimer() {
        if (sleepTimerTick) { clearInterval(sleepTimerTick); sleepTimerTick = null; }
        sleepTimerWarned = false;
        sleepTimerMinutes = 0;
        sleepTimerEndsAt = null;
    }

    function onSleepTimerTick() {
        const left = sleepTimerEndsAt - Date.now();
        if (left > SLEEP_TIMER_WARN_MS) return;
        if (left > 0) {
            if (!sleepTimerWarned) sendToRenderer('sleep-timer-warning', {});
            sleepTimerWarned = true;
            return;
        }
        clearSleepTimer();
        sendToRenderer('sleep-timer-changed', getSleepTimerState());
        if (-left > SLEEP_TIMER_LATE_MS) {
            logFn('Sleep timer: the machine slept through the deadline — ended without a suspend');
            return;
        }
        logFn('Sleep timer expired — suspend');
        runSystemAction('suspend');
    }

    function armSleepTimer(minutes) {
        clearSleepTimer();
        if (!minutes) return;
        sleepTimerMinutes = minutes;
        sleepTimerEndsAt = Date.now() + minutes * 60000;
        sleepTimerTick = setInterval(onSleepTimerTick, SLEEP_TIMER_TICK_MS);
    }

    function getSleepTimerState() {
        return { minutes: sleepTimerMinutes, endsAt: sleepTimerEndsAt };
    }

    // Body of the `set-sleep-timer` handler: whitelisted minute value -> `armSleepTimer` + log
    // + the fresh state (the caller sends it as `sleep-timer-changed`).
    function setSleepTimer(minutes) {
        const m = SLEEP_TIMER_OPTIONS.includes(minutes) ? minutes : 0;
        armSleepTimer(m);
        logFn(`Sleep timer: ${m === 0 ? 'off' : `${m} min`}`);
        return getSleepTimerState();
    }

    return {
        dispatchSystemAction, armSleepTimer, clearSleepTimer, getSleepTimerState, setSleepTimer,
    };
}

module.exports = { createSystemPower, SYSTEM_ACTIONS, SLEEP_TIMER_OPTIONS };
