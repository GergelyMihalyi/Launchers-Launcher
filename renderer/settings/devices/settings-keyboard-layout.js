// Settings → Controllers → "Keyboard layout": the on-screen keyboard's letter order — alphabetical (the default), QWERTY or the Hungarian
// QWERTZ (`keyboardLayout` pref, lib/prefs.js `KEYBOARD_LAYOUTS`; renderer/keyboard/keyboard-grid.js `KB_LAYOUTS`). A pref-select view: ◀▶ in the item
// list steps it, the toast confirms; under the rows the focused layout's preview (`keyboardPreviewHtml`). The setup wizard's Keyboard step
// (setup-wizard/wizard-keyboard.js) shows the same rows.

import { keyboardPreviewHtml } from '../../keyboard/keyboard-grid.js';
import { setKeyboardLayout } from '../../keyboard/keyboard.js';
import { createPrefSelectSubview } from '../settings-select.js';
import { SETTINGS_VIEWS } from '../settings.js';

export const KEYBOARD_LAYOUT_ROWS = [
    { id: 'abc', labelKey: 'sv.kbLayoutAbc' },
    { id: 'qwerty', labelKey: 'sv.kbLayoutQwerty' },
    { id: 'qwertz', labelKey: 'sv.kbLayoutQwertz' },
];

SETTINGS_VIEWS['keyboard-layout'] = createPrefSelectSubview({
    id: 'keyboard-layout', pref: 'keyboardLayout', subheadKey: 'sv.keyboardLayoutHint', defaultValue: 'abc',
    rows: KEYBOARD_LAYOUT_ROWS,
    preview: (row) => keyboardPreviewHtml(row.id),
    apply: (v) => setKeyboardLayout(v),
});
