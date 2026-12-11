// Settings → Appearance → Language subview. ▲▼ = focus, ✕ = switch (live immediately + persisted), ○/PS = back.

import { applyStaticLabels } from '../../i18n/i18n-static-labels.js';
import { LANGUAGES, LANG_LABELS, activeLanguage, currentTag, setActiveLanguage, tr } from '../../i18n/i18n.js';
import { setupWizard } from '../../setup-wizard/setup-wizard.js';
import { renderWizStep } from '../../setup-wizard/wizard-render.js';
import { homeView } from '../../state.js';
import { showStatus } from '../../toast.js';
import { safeHtml, rawHtml } from '../../util.js';
import { renderCategoryItems, renderCategoryList } from '../settings-columns.js';
import { createListSubview } from '../settings-list-subview.js';
import { SETTINGS_VIEWS, runSubviewOpen, settingsPanel, settingsView } from '../settings.js';

const languageView = createListSubview({
    id: 'language',
    titleKey: 'lang.title',
    rows: () => LANGUAGES,
    initialFocus: (rows) => rows.indexOf(activeLanguage()),
    rowHtml: (lang) => safeHtml`<span class="bt-name">${LANG_LABELS[lang] || lang}</span>${rawHtml(lang === activeLanguage() ? ` ${currentTag()}` : '')}`,
    onSelect: (lang) => selectLanguage(lang),
});

function selectLanguage(lang) {
    if (!lang || lang === activeLanguage()) return;
    setActiveLanguage(lang);
    window.launcher.setPref('language', lang);
    showStatus(tr('lang.changed', { lang: LANG_LABELS[lang] || lang }));
    applyLanguageEverywhere();
}

// After a language switch every VISIBLE `tr()`-based surface must be redrawn.
export function applyLanguageEverywhere() {
    homeView.renderHints();
    applyStaticLabels(); // static index.html text nodes (i18n/i18n-static-labels.js)
    homeView.render(); // the home screen's tr() labels (the "Games" card name, press-hint verbs, menu labels)
    if (settingsPanel.isOpen()) {
        renderCategoryList(); // labels of the menu column (always in the DOM)
        renderCategoryItems(); // labels of the right-hand item list (items zone, if that is showing)
        if (settingsView) {
            const v = SETTINGS_VIEWS[settingsView];
            if (v && v.open) runSubviewOpen(settingsView, v); // re-opened: the header / hint in the new language (an async one refetches)
        }
    }
    if (setupWizard.isOpen()) renderWizStep();
}

SETTINGS_VIEWS['language'] = { open: languageView.open, handle: languageView.handle };
