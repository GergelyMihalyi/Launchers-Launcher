// The setup wizard's one-choice steps — Language, Startup monitor, Audio device: one row per option (+ "Skip" for the two outputs), ✕ =
// record the choice and step on. The language is previewed live and saved at once; the outputs go through `finish-setup`. Background:
// docs/dev/renderer/settings.md#setup-wizard

import { LANGUAGES, LANG_LABELS, setActiveLanguage, tr } from '../i18n/i18n.js';
import { wizChoices, wizData, wizNext } from './setup-wizard.js';

/** The Language step's rows (setup-wizard.js `wizRows`). */
export function wizLanguageRows() {
    return LANGUAGES.map((lang) => ({
        label: LANG_LABELS[lang] || lang,
        chosen: wizData.language === lang,
        onSelect: () => {
            wizData.language = lang;
            setActiveLanguage(lang);              // live preview
            window.launcher.setPref('language', lang);   // persists immediately too
            wizNext();
        },
    }));
}

/** The Startup monitor step's rows. */
export function wizMonitorRows() {
    return [
        ...wizChoices.monitors.map((m) => ({
            label: m.label, chosen: wizData.monitor === m.name,
            onSelect: () => { wizData.monitor = m.name; wizNext(); },
        })),
        { label: tr('wizard.skip'), onSelect: () => { wizData.monitor = null; wizNext(); } },
    ];
}

/** The Audio device step's rows. */
export function wizSinkRows() {
    return [
        ...wizChoices.sinks.map((s) => ({
            label: s.description || s.name, chosen: wizData.sink === s.name,
            onSelect: () => { wizData.sink = s.name; wizNext(); },
        })),
        { label: tr('wizard.skip'), onSelect: () => { wizData.sink = null; wizNext(); } },
    ];
}
