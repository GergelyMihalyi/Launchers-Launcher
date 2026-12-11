// The setup wizard's "Keyboard" step (right after Language): which on-screen keyboard layout to type with — alphabetical, QWERTY or QWERTZ
// — with the FOCUSED row's layout drawn under the list (`keyboardPreviewHtml`, renderer/keyboard/keyboard-grid.js). The choice is saved at
// once (like the language); Settings → Controllers → Keyboard layout changes it later (the same rows: settings-keyboard-layout.js).
// Background: docs/dev/renderer/settings.md#setup-wizard

import { tr } from '../i18n/i18n.js';
import { keyboardPreviewHtml } from '../keyboard/keyboard-grid.js';
import { kbLayoutId, setKeyboardLayout } from '../keyboard/keyboard.js';
import { KEYBOARD_LAYOUT_ROWS } from '../settings/devices/settings-keyboard-layout.js';
import { wizNext } from './setup-wizard.js';

/** The step's rows (setup-wizard.js `wizRows`). */
export function wizKeyboardRows() {
    return KEYBOARD_LAYOUT_ROWS.map((row) => ({
        label: tr(row.labelKey),
        chosen: kbLayoutId === row.id,
        onSelect: () => {
            setKeyboardLayout(row.id);
            window.launcher.setPref('keyboardLayout', row.id);
            wizNext();
        },
    }));
}

/** The preview under the rows: the layout of the focused row. */
export function wizKeyboardPreview(focus) {
    const row = KEYBOARD_LAYOUT_ROWS[focus];
    return row ? keyboardPreviewHtml(row.id) : '';
}
