// Settings → the Bluetooth subviews: the pairing agent's questions while a found device pairs (`bt-pair-request` push) — a PIN or passkey
// on the on-screen keyboard, a code to compare (✕ yes / ○ no) or one to type on the device itself. The answer goes back on
// `bt-pair-respond`; the pairing's end (`bt-device-changed`) clears the question. Background: docs/dev/devices.md#pin-pairing

import { BTN, edge, edgePressed } from '../../controller/controller-edge.js';
import { btnIcon } from '../../controller/controller-labels.js';
import { currentPad } from '../../controller/controller-read.js';
import { feedback } from '../../feedback.js';
import { tr } from '../../i18n/i18n.js';
import { closeKeyboard, keyboardPanel, openKeyboard } from '../../keyboard/keyboard.js';
import { showStatus } from '../../toast.js';
import { rawHtml, safeHtml } from '../../util.js';
import { btState, renderBtDeviceList } from './settings-bt.js';
import { settingsView, viewFor } from '../settings.js';

// The PIN most legacy headsets and pads expect (their manual names it) — prefilled, OK accepts it as is.
const BT_DEFAULT_PIN = '0000';
// The same formats the main side accepts (lib/bluetooth/bt-agent-parse.js `agentAnswerLine`).
const BT_PIN_RE = /^[0-9A-Za-z]{1,16}$/;
const BT_PASSKEY_RE = /^\d{1,6}$/;

// The kind whose PIN / passkey keyboard is open (only that one is closed when BlueZ cancels the question).
let btPairKeyboardKind = null;

function btPairDeviceName(kind, mac) {
    const st = btState[kind];
    const d = (st.found || []).find((x) => x.mac === mac) || st.list.find((x) => x.mac === mac);
    return d ? d.name : mac;
}

// `bt-pair-request` push (renderer/ipc/bt-pushes.js): `{ kind, mac, type, code }`, type ∈ pin | passkey | confirm | display | cancel.
export function onBtPairRequest({ kind, mac, type, code }) {
    const st = btState[kind];
    if (!st) return;
    if (type === 'cancel') { clearBtPairPrompt(kind); return; }
    if (settingsView !== viewFor(kind) || st.busyMac !== mac) {
        // the subview was left: nobody can answer — a question is declined at once (BlueZ then cancels the pairing)
        if (type !== 'display') window.launcher.btPairRespond(mac, false);
        return;
    }
    st.prompt = { type, code: code || null, mac };
    const name = btPairDeviceName(kind, mac);
    if (type === 'pin') {
        askBtPairCode(kind, mac, { title: tr('sv.btPinTitle', { name }), initial: BT_DEFAULT_PIN, maxLength: 16, re: BT_PIN_RE, invalidKey: 'toast.btPinInvalid' });
    } else if (type === 'passkey') {
        askBtPairCode(kind, mac, { title: tr('sv.btPasskeyTitle', { name }), initial: '', maxLength: 6, re: BT_PASSKEY_RE, invalidKey: 'toast.btPasskeyInvalid' });
    }
    renderBtDeviceList(kind);
}

// The on-screen keyboard for a PIN / passkey: an invalid entry reopens it with the text kept, ○ declines (the pairing ends).
function askBtPairCode(kind, mac, opts) {
    btPairKeyboardKind = kind;
    openKeyboard({
        title: opts.title,
        initial: opts.initial,
        maxLength: opts.maxLength,
        ownerStates: btState[kind].buttonStates,
        onCancel: () => { btPairKeyboardKind = null; answerBtPair(kind, false); },
        onConfirm: (txt) => {
            const value = String(txt).trim();
            if (!opts.re.test(value)) {
                showStatus(tr(opts.invalidKey), true);
                askBtPairCode(kind, mac, { ...opts, initial: value });
                return;
            }
            btPairKeyboardKind = null;
            answerBtPair(kind, true, value);
        },
    });
}

function answerBtPair(kind, accept, value) {
    const st = btState[kind];
    const prompt = st.prompt;
    if (!prompt) return;
    // a shown code stays until the pairing ends (the device may still be typing it); a question is answered once
    st.prompt = null;
    window.launcher.btPairRespond(prompt.mac, accept, value);
    if (settingsView === viewFor(kind)) renderBtDeviceList(kind);
}

// BlueZ cancelled the question / the pairing ended: the question disappears, an open PIN keyboard of this kind closes.
export function clearBtPairPrompt(kind) {
    const st = btState[kind];
    if (!st) return;
    st.prompt = null;
    if (btPairKeyboardKind === kind && keyboardPanel.isOpen()) closeKeyboard(currentPad());
    btPairKeyboardKind = null;
    if (settingsView === viewFor(kind)) renderBtDeviceList(kind);
}

// The question block under the device list (renderBtDeviceList): the code to compare / to type on the device, with its buttons.
export function btPairPromptHtml(kind) {
    const prompt = btState[kind].prompt;
    if (!prompt || (prompt.type !== 'confirm' && prompt.type !== 'display')) return '';
    const name = btPairDeviceName(kind, prompt.mac);
    const head = prompt.type === 'confirm'
        ? tr(prompt.code ? 'sv.btConfirmCode' : 'sv.btConfirmPairing', { name })
        : tr('sv.btTypeCode', { name });
    const keys = prompt.type === 'confirm'
        ? rawHtml(safeHtml`<div class="bt-pair-keys">${rawHtml(btnIcon('confirm'))} ${tr('sv.btPairYes')} &nbsp; &nbsp; ${rawHtml(btnIcon('back'))} ${tr('sv.btPairNo')}</div>`)
        : '';
    return safeHtml`<div class="settings-subhead">${tr('sv.btPairHead')}</div>
        <div class="settings-item focused bt-pair-prompt" role="alert"><span class="bt-name">${head}</span>
        ${prompt.code ? rawHtml(safeHtml`<span class="bt-pair-code">${prompt.code}</span>`) : ''}${keys}</div>`;
}

// Input while a code-comparison question is shown (handleBtDeviceInput hands over): ✕ = it matches, ○ / PS = it does not.
// `true` = the frame was taken.
export function handleBtPairInput(gp, kind) {
    const st = btState[kind];
    if (!st.prompt || st.prompt.type !== 'confirm') return false;
    edge(st.buttonStates, 'cross', gp.buttons[BTN.cross]?.pressed, () => { feedback('nav'); answerBtPair(kind, true); });
    edge(st.buttonStates, 'cancel', edgePressed(gp, 'cancel'), () => {
        feedback('back');
        answerBtPair(kind, false);
    });
    return true;
}
