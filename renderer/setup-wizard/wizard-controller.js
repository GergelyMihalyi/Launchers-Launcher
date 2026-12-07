// The setup wizard's "Main controller" step: "any controller" + the paired controllers (connected first, like Settings → Main controller),
// a MAC tail on a name clash. Background: docs/dev/renderer/settings.md#setup-wizard

import { tr } from '../i18n/i18n.js';
import { wizChoices, wizData, wizNext } from './setup-wizard.js';

/** The step's rows (setup-wizard.js `wizRows`). */
export function wizControllerRows() {
    const ctrls = [...wizChoices.controllers].sort(
        (a, b) => (Number(b.connected) - Number(a.connected)) || (a.name || '').localeCompare(b.name || ''),
    );
    const nameCounts = {};
    ctrls.forEach((c) => { nameCounts[c.name] = (nameCounts[c.name] || 0) + 1; });
    return [
        {
            label: tr('wizard.anyController'), sub: tr('wizard.noFilter'),
            chosen: !wizData.mainController,
            onSelect: () => { wizData.mainController = null; wizNext(); },
        },
        ...ctrls.map((c) => {
            const disamb = nameCounts[c.name] > 1 ? ` · …${c.mac.slice(-5)}` : '';
            return {
                label: c.name || c.mac,
                sub: (c.connected ? tr('wizard.connected') : tr('wizard.paired')) + disamb,
                icon: c.type,
                chosen: !!(wizData.mainController && wizData.mainController.mac === c.mac),
                onSelect: () => {
                    wizData.mainController = { mac: c.mac, name: c.name, type: c.type };
                    wizNext();
                },
            };
        }),
    ];
}
