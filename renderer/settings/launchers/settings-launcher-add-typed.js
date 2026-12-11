// The "+ Add launcher" wizard's "Type a custom command" source (settings-launcher-add.js `createLauncherAddFlow`): name → command →
// arguments, each on the on-screen keyboard (an empty name / command cancels with a toast); the filled draft goes on to the preview step.

import { tr } from '../../i18n/i18n.js';
import { openKeyboard } from '../../keyboard/keyboard.js';
import { showStatus } from '../../toast.js';

/**
 * @param {Object} o
 * @param {() => Record<string, boolean>} o.states the flow's CURRENT edge state (the keyboard syncs it on close)
 * @param {() => void} o.onCancel ○ on a step / an empty name or command
 * @param {(draft: Record<string, any>) => void} o.onDone the filled draft → the preview step
 */
export function askTypedLauncher({ states, onCancel, onDone }) {
    const draft = { kind: 'custom', name: '', cmd: '', args: [], iconFile: null, useOwnIcon: false, builtinIcon: '', accent: null, back: 'source' };
    const cancel = onCancel;
    const askArgs = () => openKeyboard({
        title: tr('sv.customArgsTitle'), initial: draft.args.join(' '), maxLength: 400, ownerStates: states(),
        onCancel: cancel,
        onConfirm: (txt) => { draft.args = String(txt).split(/\s+/).filter(Boolean); onDone(draft); },
    });
    const askCmd = () => openKeyboard({
        title: tr('sv.customCmdTitle'), initial: draft.cmd, maxLength: 200, ownerStates: states(),
        onCancel: cancel,
        onConfirm: (txt) => {
            const cmd = String(txt).trim();
            if (!cmd) { showStatus(tr('sv.customCmdRequired'), true); cancel(); return; }
            draft.cmd = cmd;
            askArgs();
        },
    });
    openKeyboard({
        title: tr('sv.customNameTitle'), initial: '', maxLength: 60, ownerStates: states(),
        onCancel: cancel,
        onConfirm: (txt) => {
            const name = String(txt).trim();
            if (!name) { showStatus(tr('sv.customNameRequired'), true); cancel(); return; }
            draft.name = name;
            askCmd();
        },
    });
}
