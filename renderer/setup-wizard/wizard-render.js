// The setup wizard's drawing: the current step's title, content (the welcome logo, the button-layout help, the "Done" summary, or the
// step's rows with its intro / note / preview) and the hint row. The steps' rows come from `wizRows()` (setup-wizard.js). Background:
// docs/dev/renderer/settings.md#setup-wizard

import { controlsHelpGridHtml } from '../controller/controller-help.js';
import { CONTROLLER_ICONS } from '../controller/controller-icons.js';
import { btnGlyph, btnIcon } from '../controller/controller-labels.js';
import { currentTag, tr } from '../i18n/i18n.js';
import { $, emptyState, loadingBlock, safeHtml, rawHtml } from '../util.js';
import { setWizFocus, wizChoices, wizFocus, wizIsRerun, wizRows, wizSkippedSteps, wizStep, wizStepReady } from './setup-wizard.js';
import { renderWizDone, wizDoneHasInstall } from './wizard-done.js';
import { wizKeyboardPreview } from './wizard-keyboard.js';
import { wizListNote, wizStepInfo, wizStepLabel } from './wizard-steps.js';

// The intro line above a list step's rows; a step's preview under its rows (for the focused row).
const WIZ_STEP_NOTE = { keyboard: 'wizard.keyboardHint', launchers: 'wizard.launchersHint', games: 'wizard.gamesHint' };
const WIZ_STEP_PREVIEW = { keyboard: (focus) => wizKeyboardPreview(focus) };

export function renderWizStep() {
    const info = wizStepInfo(wizStep, wizSkippedSteps());
    const label = wizStepLabel(info.id);
    $('setupPanelTitle').textContent = info.counter
        ? tr('wizard.title', { counter: info.counter, label })
        : label;

    const el = $('setupContent');
    if (info.id === 'welcome') {
        // the logo (wordmark) above the intro; a static, trusted markup — the alt is empty (decorative, the title says the name)
        el.innerHTML = safeHtml`<img class="wizard-logo" src="assets/logo/logo-wordmark.svg" alt="">${rawHtml(emptyState(tr('wizard.welcome')))}`;
        wizHint(false);
        return;
    }
    if (info.id === 'controls') {
        el.innerHTML = safeHtml`<div class="changelog-para">${tr('wizard.controlsIntro')}</div>${rawHtml(controlsHelpGridHtml())}`;
        wizHint(false);
        return;
    }
    if (!wizStepReady(info.id)) {
        el.innerHTML = loadingBlock(); // its queries are still out (a sleeping NAS): nothing to choose from yet
        wizHint(false);
        return;
    }
    if (info.id === 'done') {
        renderWizDone(el);
        wizHint(false);
        return;
    }

    const rows = wizRows();
    const noteKey = wizListNote(info.id, wizChoices);
    const noteHtml = noteKey ? emptyState(tr(noteKey)) : '';
    const stepNote = WIZ_STEP_NOTE[info.id] ? safeHtml`<div class="changelog-para">${tr(WIZ_STEP_NOTE[info.id], { alt: btnGlyph('alt') })}</div>` : '';
    if (!rows.length) {
        el.innerHTML = noteHtml || emptyState(tr('wizard.noneChoosable', { confirm: btnGlyph('confirm') }));
    } else {
        if (wizFocus >= rows.length) setWizFocus(rows.length - 1);
        el.innerHTML = noteHtml + stepNote + rows.map((r, i) => {
            const box = r.check === true ? '☑ ' : (r.check === false ? '☐ ' : '');
            const icon = r.icon
                ? safeHtml`<span class="bt-icon">${rawHtml(CONTROLLER_ICONS[r.icon] || CONTROLLER_ICONS.generic)}</span>` : '';
            const sub = r.sub ? safeHtml` <span class="bt-disamb">${r.sub}</span>` : '';
            const tag = r.chosen ? ` ${currentTag(tr('wizard.current'))}` : '';
            return safeHtml`<div class="settings-item ${i === wizFocus ? 'focused' : ''}">${box}${rawHtml(icon)}<span class="bt-name">${r.label}</span>${rawHtml(sub)}${rawHtml(tag)}</div>`;
        }).join('') + (WIZ_STEP_PREVIEW[info.id] ? WIZ_STEP_PREVIEW[info.id](wizFocus) : '');
    }
    wizHint(true);
    requestAnimationFrame(() => {
        const f = document.querySelector('#setupContent .settings-item.focused');
        if (f) f.scrollIntoView({ block: 'nearest' });
    });
}

function wizHint(hasList) {
    const back = wizStep > 0 ? tr('wizard.hintPrev') : (wizIsRerun ? tr('wizard.hintCancel') : '');
    const stepId = wizStepInfo(wizStep).id;
    const confirm = stepId === 'done' ? tr('wizard.hintFinish')
        : stepId === 'controls' ? tr('hint.next')
        : stepId === 'launchers' ? tr('wizard.hintToggle')
            : tr('wizard.hintConfirmStep');
    const install = stepId === 'done' && wizDoneHasInstall();
    const focusedRow = hasList ? wizRows()[wizFocus] : null;
    const altKey = focusedRow && focusedRow.onAlt ? focusedRow.altKey : null;
    $('setupPanelHint').innerHTML = safeHtml`
        ${rawHtml(hasList ? safeHtml`<span>▲▼ ${tr('wizard.hintNav')}</span>` : '')}
        <span>${rawHtml(btnIcon('confirm'))} ${confirm}</span>
        ${rawHtml(install ? safeHtml`<span>${rawHtml(btnIcon('alt'))} ${tr('wizard.hintInstall')}</span>` : '')}
        ${rawHtml(altKey ? safeHtml`<span>${rawHtml(btnIcon('alt'))} ${tr(altKey)}</span>` : '')}
        ${rawHtml(back ? safeHtml`<span>${rawHtml(btnIcon('back'))} ${back}</span>` : '')}
    `;
}
