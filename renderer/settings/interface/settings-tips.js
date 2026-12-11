// Settings → Appearance → "Tips" subview: the seen/total count of the first-use tips (renderer/home/tips.js) + "Show tips again" (✕ → the
// seen list is cleared, the tips pop up again).

import { BTN, edge, edgePressed } from '../../controller/controller-edge.js';
import { feedback } from '../../feedback.js';
import { TIPS, resetSeenTips, seenTips } from '../../home/tips.js';
import { tr } from '../../i18n/i18n.js';
import { showStatus } from '../../toast.js';
import { $, safeHtml } from '../../util.js';
import { setSubviewFrame } from '../settings-subview-kit.js';
import { SETTINGS_VIEWS, backToSettingsMenu } from '../settings.js';

let tipsButtonStates = {};

function openTipsView() {
    tipsButtonStates = { cross: true }; // entered from the menu with ✕ — do not take it as an immediate execution
    setSubviewFrame({ title: tr('menu.tips'), hint: 'hint.select' });
    renderTipsView();
}

function renderTipsView() {
    const seen = TIPS.filter((t) => seenTips.has(t.id)).length;
    $('settingsContent').innerHTML = safeHtml`<div class="settings-subhead">${tr('sv.tipsHint')}</div>`
        + safeHtml`<div class="changelog-para">${tr('sv.tipsSeen', { n: seen, total: TIPS.length })}</div>`
        + safeHtml`<div class="settings-item focused"><span class="bt-name">↺ ${tr('sv.tipsReset')}</span></div>`;
}

function handleTipsInput(gp) {
    edge(tipsButtonStates, 'cross', gp.buttons[BTN.cross]?.pressed, () => {
        feedback('launch');
        resetSeenTips();
        showStatus(tr('toast.tipsReset'));
        renderTipsView();
    });
    edge(tipsButtonStates, 'cancel', edgePressed(gp, 'cancel'), () => {
        feedback('back');
        backToSettingsMenu(gp);
    });
}

SETTINGS_VIEWS['tips'] = { open: openTipsView, handle: handleTipsInput };
