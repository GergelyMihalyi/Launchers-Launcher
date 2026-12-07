// @ts-check
'use strict';

// The text protocol of an interactive `bluetoothctl` pairing session (lib/bluetooth/bt-pair-session.js): its output → events, the
// user's answer → the stdin line. Pure, no process. The texts come from BlueZ 5.88 `client/agent.c` + `client/main.c`; the
// framing (readline prompt redraws, `\r` erases, colours) from real captures. Background: docs/dev/devices.md#pin-pairing

// CSI sequences (colours, erase) + readline's invisible-prompt markers (\001 / \002) + backspaces.
const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]|[\x01\x02\b]/g;
// The shell prompt redrawn before a line: `[bluetoothctl]> `, `[<default device name>]> ` (older BlueZ: `#`).
const PROMPT_PREFIX_RE = /^\[[^\]]*\][>#] /;

/** @param {string} text */
function stripAnsi(text) {
    return String(text).replace(ANSI_RE, '');
}

/**
 * Splits the raw output buffer at `\r` / `\n`: the finished segments (cleaned) + the unfinished raw rest — a prompt waiting for an
 * answer has no line end, it stays in `rest` until the next chunk.
 * @param {string} raw
 * @returns {{ segments: string[], rest: string }}
 */
function splitAgentOutput(raw) {
    const parts = String(raw).split(/\r|\n/);
    const rest = parts.pop() || '';
    return { segments: parts.map(cleanSegment).filter(Boolean), rest };
}

/** @param {string} segment */
function cleanSegment(segment) {
    return stripAnsi(segment).trim().replace(PROMPT_PREFIX_RE, '').trim();
}

/** @typedef {{ type: string, code?: string|null, mac?: string, error?: string }} AgentEvent */

// One row per line kind. The anchors matter: a nearby device's NAME is printed too (`[NEW] Device <mac> <name>`), so a name like
// "Pairing successful" must not count — every status pattern is anchored to the segment start.
/** @type {Array<{ re: RegExp, event: (m: RegExpExecArray) => AgentEvent }>} */
const AGENT_LINES = [
    { re: /^(?:Agent registered|Agent is already registered|Failed to register agent\b.*)$/, event: () => ({ type: 'agent' }) },
    { re: /^Request PIN code$/, event: () => ({ type: 'pin' }) },
    { re: /^Request passkey$/, event: () => ({ type: 'passkey' }) },
    // numeric comparison: the line, then the prompt carrying the 6 digits (`confirm-code`, may stay unfinished in the rest)
    { re: /^Request confirmation$/, event: () => ({ type: 'confirm-request' }) },
    { re: /^\[agent\] Confirm passkey (\d{6}) \(yes\/no\):?$/, event: (m) => ({ type: 'confirm-code', code: m[1] }) },
    { re: /^Request authorization$/, event: () => ({ type: 'confirm', code: null }) },
    // the device has a keyboard: show the code, the user types it THERE (DisplayPasskey repeats it per typed digit)
    { re: /^\[agent\] PIN code: (\S{1,16})$/, event: (m) => ({ type: 'display', code: m[1] }) },
    { re: /^\[agent\] Passkey: (\d{6})$/, event: (m) => ({ type: 'display', code: m[1] }) },
    { re: /^Request canceled$/, event: () => ({ type: 'cancel' }) },
    { re: /^(?:Pairing successful|Device [0-9A-Fa-f:]{17} is already paired\b.*)$/, event: () => ({ type: 'paired' }) },
    { re: /^Failed to pair(?:: (\S+))?$/, event: (m) => ({ type: 'failed', error: m[1] || 'Failed to pair' }) },
    { re: /^Device ([0-9A-Fa-f:]{17}) not available$/, event: (m) => ({ type: 'unavailable', mac: m[1].toUpperCase() }) },
    { re: /^\[(?:NEW|CHG)\] Device ([0-9A-Fa-f:]{17})\b/, event: (m) => ({ type: 'seen', mac: m[1].toUpperCase() }) },
];

/**
 * One cleaned segment (or the cleaned unfinished rest) → its event, `null` for everything else (echoes, property dumps, prompts).
 * @param {string} segment
 * @returns {AgentEvent|null}
 */
function parseAgentSegment(segment) {
    const text = cleanSegment(segment);
    for (const row of AGENT_LINES) {
        const m = row.re.exec(text);
        if (m) return row.event(m);
    }
    return null;
}

// A legacy PIN is 1–16 characters; letters and digits only — readline drops a line starting with `#` and trims spaces, and every
// PIN seen in device manuals is alphanumeric.
const PIN_RE = /^[0-9A-Za-z]{1,16}$/;
const PASSKEY_RE = /^\d{1,6}$/;

/**
 * The stdin line answering an agent question, or `null` = end the session (BlueZ then cancels the pairing). `pin` has no "no"
 * answer in bluetoothctl (every input IS the PIN), hence a declined / invalid PIN ends the session.
 * @param {{ type: string }|null} request the pending question (`pin` | `passkey` | `confirm`)
 * @param {{ accept?: boolean, value?: unknown }|null} answer
 * @returns {string|null}
 */
function agentAnswerLine(request, answer) {
    if (!request) return null;
    const accept = !!(answer && answer.accept === true);
    if (request.type === 'confirm') return accept ? 'yes' : 'no';
    if (!accept) return request.type === 'passkey' ? 'no' : null;
    const value = String(answer && answer.value != null ? answer.value : '').trim();
    if (request.type === 'pin') return PIN_RE.test(value) ? value : null;
    if (request.type === 'passkey') return PASSKEY_RE.test(value) ? String(Number(value)) : null;
    return null;
}

module.exports = { stripAnsi, splitAgentOutput, parseAgentSegment, agentAnswerLine, PIN_RE };
