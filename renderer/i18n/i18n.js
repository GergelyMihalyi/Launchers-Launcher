// i18n — the `tr()` logic; the UI string tables live in one file per language (i18n-hu.js / i18n-en.js). `tr(key)` fallback: active
// language → hu → the `key` itself (a missing key shows up immediately during development). Interpolation: `tr('foo', { n: 3 })` turns
// `{n}` in the string into `3`. The active language comes from the `language` key (`get-language` IPC → `setActiveLanguage()`). CONVENTION:
// every user-visible string goes through `tr('<area>.<name>')`; `hu` is COMPLETE. A new key: into BOTH tables. Background:
// docs/dev/renderer/overview.md#html-building-and-i18n

import { safeHtml } from '../util.js';
import { I18N_EN } from './i18n-en.js';
import { I18N_HU } from './i18n-hu.js';

export const LANGUAGES = ['hu', 'en'];
export const LANG_LABELS = { hu: 'Magyar', en: 'English' };

export const I18N = { hu: I18N_HU, en: I18N_EN };

let activeLang = 'hu';

export function setActiveLanguage(lang) {
    activeLang = (lang && I18N[lang]) ? lang : 'hu';
    // The screen reader picks its pronunciation from <html lang>.
    if (typeof document !== 'undefined' && document.documentElement) document.documentElement.lang = activeLang;
    return activeLang;
}

export function activeLanguage() {
    return activeLang;
}

export function tr(key, params) {
    const table = I18N[activeLang] || I18N.hu;
    let s = table[key];
    if (s == null) s = I18N.hu[key];
    if (s == null) return key;
    if (params) {
        for (const [k, v] of Object.entries(params)) {
            s = s.split('{' + k + '}').join(String(v));
        }
    }
    return s;
}

// The shared builder of the "currently selected/active" badge (`<span class="audio-current-tag">…</span>`) — lives here (not in util.js)
// because it calls `tr()`. `opts.paren: true` for the "(CURRENT)" form (the most common), otherwise the raw text without parentheses. The
// caller adds the leading space if needed.
export function currentTag(text, opts) {
    const useParen = (opts && opts.paren) || text == null;
    const shown = text == null ? tr('lang.current') : text;
    return safeHtml`<span class="audio-current-tag">${useParen ? `(${shown})` : shown}</span>`;
}
