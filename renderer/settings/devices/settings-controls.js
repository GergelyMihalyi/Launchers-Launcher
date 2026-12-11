// Settings → Controllers → "Button layout" subview — read-only: the buttons of the home screen, the PS combos and the Games panel
// (`CONTROLS_HELP` of renderer/controller/controller-help.js — the same table as the setup wizard's "Button layout" step). The glyphs
// follow the active controller type. ▲▼ = scroll (the focus steps on the rows), ○/PS = back.

import { CONTROLS_HELP, controlsHelpKeysHtml } from '../../controller/controller-help.js';
import { tr } from '../../i18n/i18n.js';
import { safeHtml, rawHtml } from '../../util.js';
import { createListSubview } from '../settings-list-subview.js';
import { SETTINGS_VIEWS } from '../settings.js';

export const controlsHelpView = createListSubview({
    id: 'controls',
    hint: null,
    sections: () => CONTROLS_HELP.map((sec) => ({ title: tr(sec.titleKey), ok: true, items: sec.rows })),
    rowHtml: (row) => safeHtml`<span class="controls-help-row"><span class="controls-help-keys">${rawHtml(controlsHelpKeysHtml(row))}</span>`
        + safeHtml`<span class="bt-name">${tr(row.textKey, row.params ? row.params() : undefined)}</span></span>`,
});

SETTINGS_VIEWS['controls'] = { open: controlsHelpView.open, handle: controlsHelpView.handle };
