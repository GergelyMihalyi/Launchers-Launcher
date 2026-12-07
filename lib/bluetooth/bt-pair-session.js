// @ts-check
'use strict';

// One pairing as an interactive `bluetoothctl` session with its own pairing agent: the agent's questions go to `onRequest`, the answers
// (`respond`) to its stdin. Background: docs/dev/devices.md#pin-pairing
//
// Why a session and not `bluetoothctl pair <mac>`: a command-line call registers NO agent (BlueZ then falls back to the desktop's
// default agent, or to Just Works), so a PIN device failed. Without arguments bluetoothctl is interactive even on a pipe, registers a
// KeyboardDisplay agent at start, and BlueZ asks the agent of the `Pair` CALLER — the desktop's default agent is not replaced. Each
// question is a fixed line + a readline prompt; the next stdin line answers it. stdin EOF quits bluetoothctl (the agent goes with it).

const { spawn } = require('child_process');
const { splitAgentOutput, parseAgentSegment, agentAnswerLine } = require('./bt-agent-parse.js');
const { checkParsed } = require('../host-deps/format-drift.js');
const { BT_PAIR_SESSION_TIMEOUT_MS, BT_PAIR_RESCAN_MS, BT_SESSION_EXIT_GRACE_MS } = require('../timings.js');

// Kept for the format alarm only (a stuck session's output is small; this bounds a chatty one).
const RAW_KEEP_BYTES = 64 * 1024;

/**
 * @typedef {{ type: 'pin'|'passkey'|'confirm'|'display'|'cancel', code?: string|null }} PairRequest
 * @typedef {{ ok: boolean, error?: string }} PairResult
 * @typedef {{ mac: string, done: Promise<PairResult>, respond: (answer: { accept?: boolean, value?: unknown }) => boolean,
 *   cancel: () => void }} PairSession
 */

/**
 * @param {string} mac a validated MAC address
 * @param {{ onRequest?: (req: PairRequest) => void, log?: (msg: string) => void, spawnFn?: typeof spawn, timeoutMs?: number,
 *   rescanMs?: number }} [opts]
 * @returns {PairSession}
 */
function startPairSession(mac, opts = {}) {
    const { onRequest = () => {}, log = () => {}, spawnFn = spawn } = opts;
    const timeoutMs = opts.timeoutMs || BT_PAIR_SESSION_TIMEOUT_MS;
    const rescanMs = opts.rescanMs || BT_PAIR_RESCAN_MS;
    const target = String(mac).toUpperCase();

    let phase = 'starting'; // starting → pairing (→ rescan → pairing)
    /** @type {{ type: string }|null} the question waiting for the user */
    let pending = null;
    let awaitConfirmCode = false;
    let lastDisplayed = null;
    let rescanned = false;
    let sawAgent = false;
    let finished = false;
    let buf = '';
    let raw = '';
    /** @type {NodeJS.Timeout|null} */
    let rescanTimer = null;
    /** @type {(r: PairResult) => void} */
    let settle = () => {};
    /** @type {Promise<PairResult>} */
    const done = new Promise((resolve) => { settle = resolve; });

    /** @type {import('child_process').ChildProcessWithoutNullStreams|null} */
    let child = null;
    try {
        child = /** @type {any} */ (spawnFn('bluetoothctl', [], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, LC_ALL: 'C' } }));
    } catch (err) {
        settle({ ok: false, error: err.message });
        return { mac: target, done, respond: () => false, cancel: () => {} };
    }
    const proc = /** @type {import('child_process').ChildProcessWithoutNullStreams} */ (child);
    const overall = setTimeout(() => finish({ ok: false, error: 'timeout' }), timeoutMs);

    /** @param {PairResult} result */
    function finish(result) {
        if (finished) return;
        finished = true;
        clearTimeout(overall);
        if (rescanTimer) clearTimeout(rescanTimer);
        checkParsed('bluetoothctl-agent', raw, sawAgent ? 1 : 0);
        try { proc.stdin.end(); } catch (_) { /* already closed */ }
        if (proc.exitCode == null && proc.signalCode == null) {
            const kill = setTimeout(() => { try { proc.kill('SIGTERM'); } catch (_) { /* gone */ } }, BT_SESSION_EXIT_GRACE_MS);
            proc.once('exit', () => clearTimeout(kill));
        }
        settle(result);
    }

    /** @param {string} line */
    function write(line) {
        if (finished) return;
        try { proc.stdin.write(line + '\n'); } catch (_) { /* the exit/error handler settles */ }
    }

    /** @param {PairRequest} req */
    function ask(req) {
        if (req.type !== 'display' && req.type !== 'cancel') pending = { type: req.type };
        try { onRequest(req); } catch (err) { log(`BT pair: request handler error: ${err.message}`); }
    }

    /** @param {import('./bt-agent-parse.js').AgentEvent} ev */
    function onEvent(ev) {
        switch (ev.type) {
            case 'agent':
                sawAgent = true;
                if (phase === 'starting') { phase = 'pairing'; write(`pair ${target}`); }
                break;
            case 'unavailable':
                // BlueZ forgets an unpaired device 30 s after the scan — look for it once more, then pair
                if (ev.mac !== target || phase !== 'pairing') break;
                if (rescanned) { finish({ ok: false, error: 'not-available' }); break; }
                rescanned = true;
                phase = 'rescan';
                log(`BT pair: ${target} no longer known, searching again`);
                write('scan on');
                rescanTimer = setTimeout(() => finish({ ok: false, error: 'not-available' }), rescanMs);
                break;
            case 'seen':
                if (ev.mac !== target || phase !== 'rescan') break;
                if (rescanTimer) clearTimeout(rescanTimer);
                phase = 'pairing';
                write('scan off');
                write(`pair ${target}`);
                break;
            case 'pin':
            case 'passkey':
            case 'confirm':
                ask({ type: ev.type, code: ev.code || null });
                break;
            case 'confirm-request':
                awaitConfirmCode = true;
                break;
            case 'confirm-code':
                // the prompt is redrawn after every printed line — only the first one after `Request confirmation` is a question
                if (!awaitConfirmCode) break;
                awaitConfirmCode = false;
                ask({ type: 'confirm', code: ev.code });
                break;
            case 'display':
                if (ev.code === lastDisplayed) break; // DisplayPasskey repeats per digit typed on the device
                lastDisplayed = ev.code || null;
                ask({ type: 'display', code: ev.code });
                break;
            case 'cancel':
                pending = null;
                awaitConfirmCode = false;
                ask({ type: 'cancel' });
                break;
            case 'paired':
                finish({ ok: true });
                break;
            case 'failed':
                finish({ ok: false, error: ev.error });
                break;
            default:
                break;
        }
    }

    /** @param {Buffer|string} chunk */
    function onData(chunk) {
        const text = String(chunk);
        if (raw.length < RAW_KEEP_BYTES) raw += text.slice(0, RAW_KEEP_BYTES - raw.length);
        const { segments, rest } = splitAgentOutput(buf + text);
        buf = rest;
        for (const seg of segments) {
            const ev = parseAgentSegment(seg);
            if (ev && !finished) onEvent(ev);
        }
        // a question's prompt has no line end yet: the numeric-comparison code is only there
        const tail = parseAgentSegment(buf);
        if (tail && tail.type === 'confirm-code' && !finished) onEvent(tail);
    }

    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.stdin.on('error', () => { /* EPIPE after exit — the exit handler settles */ });
    proc.on('error', (err) => finish({ ok: false, error: err.message }));
    // `close`, not `exit`: the last lines ("Pairing successful") may still be in the pipe at `exit`
    proc.on('close', () => finish({ ok: false, error: 'bluetoothctl exited' }));

    return {
        mac: target,
        done,
        // The user's answer to the pending question; `false` if nothing is pending (a late / duplicate answer).
        respond(answer) {
            if (finished || !pending) return false;
            const line = agentAnswerLine(pending, answer);
            pending = null;
            if (line == null) finish({ ok: false, error: 'canceled' });
            else write(line);
            return true;
        },
        cancel() { finish({ ok: false, error: 'canceled' }); },
    };
}

module.exports = { startPairSession };
