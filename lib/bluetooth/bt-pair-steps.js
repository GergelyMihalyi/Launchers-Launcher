// @ts-check
'use strict';

// The pairing session's decisions (lib/bluetooth/bt-pair-session.js does the I/O): one parsed agent event + the session's state → the
// next state and what to do — write a line to bluetoothctl, ask the user, log, (re)arm the rescan timer, finish. Pure.
// Background: docs/dev/devices.md#pin-pairing

/**
 * @typedef {{ type: 'pin'|'passkey'|'confirm'|'display'|'cancel', code?: string|null }} PairRequest
 * @typedef {{ ok: boolean, error?: string }} PairResult
 * @typedef {{ phase: 'starting'|'pairing'|'rescan', pending: { type: string }|null, awaitConfirmCode: boolean,
 *   lastDisplayed: string|null, rescanned: boolean, sawAgent: boolean }} PairState
 * @typedef {{ write: string } | { ask: PairRequest } | { log: string } | { rescanTimer: 'arm'|'clear' } | { finish: PairResult }} PairAction
 */

/** @returns {PairState} */
function initialPairState() {
    return { phase: 'starting', pending: null, awaitConfirmCode: false, lastDisplayed: null, rescanned: false, sawAgent: false };
}

/**
 * @param {PairState} state @param {import('./bt-agent-parse.js').AgentEvent} ev @param {string} target the device's upper-case MAC
 * @returns {{ state: PairState, actions: PairAction[] }}
 */
function pairStep(state, ev, target) {
    const s = { ...state };
    /** @type {PairAction[]} */
    const actions = [];
    /** @param {PairRequest} req a question (pin / passkey / confirm) waits for the answer; display / cancel only inform */
    const ask = (req) => {
        if (req.type !== 'display' && req.type !== 'cancel') s.pending = { type: req.type };
        actions.push({ ask: req });
    };
    switch (ev.type) {
        case 'agent':
            s.sawAgent = true;
            if (s.phase === 'starting') { s.phase = 'pairing'; actions.push({ write: `pair ${target}` }); }
            break;
        case 'unavailable':
            // BlueZ forgets an unpaired device 30 s after the scan — look for it once more, then pair
            if (ev.mac !== target || s.phase !== 'pairing') break;
            if (s.rescanned) { actions.push({ finish: { ok: false, error: 'not-available' } }); break; }
            s.rescanned = true;
            s.phase = 'rescan';
            actions.push({ log: `BT pair: ${target} no longer known, searching again` }, { write: 'scan on' }, { rescanTimer: 'arm' });
            break;
        case 'seen':
            if (ev.mac !== target || s.phase !== 'rescan') break;
            s.phase = 'pairing';
            actions.push({ rescanTimer: 'clear' }, { write: 'scan off' }, { write: `pair ${target}` });
            break;
        case 'pin':
        case 'passkey':
        case 'confirm':
            ask({ type: ev.type, code: ev.code || null });
            break;
        case 'confirm-request':
            s.awaitConfirmCode = true;
            break;
        case 'confirm-code':
            // the prompt is redrawn after every printed line — only the first one after `Request confirmation` is a question
            if (!s.awaitConfirmCode) break;
            s.awaitConfirmCode = false;
            ask({ type: 'confirm', code: ev.code });
            break;
        case 'display':
            if (ev.code === s.lastDisplayed) break; // DisplayPasskey repeats per digit typed on the device
            s.lastDisplayed = ev.code || null;
            ask({ type: 'display', code: ev.code });
            break;
        case 'cancel':
            s.pending = null;
            s.awaitConfirmCode = false;
            ask({ type: 'cancel' });
            break;
        case 'paired':
            actions.push({ finish: { ok: true } });
            break;
        case 'failed':
            actions.push({ finish: { ok: false, error: ev.error } });
            break;
        default:
            break;
    }
    return { state: s, actions };
}

module.exports = { initialPairState, pairStep };
