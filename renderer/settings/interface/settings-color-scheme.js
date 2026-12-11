// Settings → Appearance → "Colour scheme": the palette of the whole surface — `<html data-color-scheme>` re-sets the tokens
// (styles/sidebar/06-sidebar-color-schemes.css; "mint" = the base tokens, no attribute). `colorScheme` pref (lib/prefs.js `COLOR_SCHEMES`).
// A numeric-picker-style pref view: ◀▶ in the item list steps it live, the toast confirms; each row shows its own swatch.

import { safeHtml } from '../../util.js';
import { createPrefSelectSubview } from '../settings-select.js';
import { SETTINGS_VIEWS } from '../settings.js';

export const COLOR_SCHEME_ROWS = [
    { id: 'mint', labelKey: 'sv.colorSchemeMint' },
    { id: 'ocean', labelKey: 'sv.colorSchemeOcean' },
    { id: 'amber', labelKey: 'sv.colorSchemeAmber' },
    { id: 'oled', labelKey: 'sv.colorSchemeOled' },
    { id: 'light', labelKey: 'sv.colorSchemeLight' },
];

// Sets `<html data-color-scheme>` (none for the default mint).
function applyColorScheme(id) {
    const scheme = COLOR_SCHEME_ROWS.some((r) => r.id === id) ? id : 'mint';
    const root = document.documentElement;
    if (scheme === 'mint') root.removeAttribute('data-color-scheme');
    else root.setAttribute('data-color-scheme', scheme);
}

// The row's swatch: background · surface · accent · text of the row's OWN scheme (the attribute re-sets the tokens on the swatch only).
function colorSchemeSwatchHtml(row) {
    return safeHtml`<span class="color-scheme-swatch" data-color-scheme="${row.id}" aria-hidden="true"><i></i><i></i><i></i></span>`;
}

SETTINGS_VIEWS['color-scheme'] = createPrefSelectSubview({
    id: 'color-scheme', pref: 'colorScheme', subheadKey: 'sv.colorSchemeHint', defaultValue: 'mint',
    rows: COLOR_SCHEME_ROWS,
    rowPrefix: colorSchemeSwatchHtml,
    apply: (v) => applyColorScheme(v),
});
