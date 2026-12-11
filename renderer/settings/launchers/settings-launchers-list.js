// Settings → Launchers: the HTML of the main list (settings-launchers.js draws it) — the active launchers (variant, NOT INSTALLED, the
// armed removal), the catalog entries not added yet (installed variant, where the native program is) and "＋ Add another program…".
// Pure: from the rows (`buildLaunchersRows`), the focus, the catalog and the armed removal.

import { btnGlyph } from '../../controller/controller-labels.js';
import { currentTag, tr } from '../../i18n/i18n.js';
import { emptyState, esc, safeHtml, rawHtml } from '../../util.js';

/**
 * @param {Array<Record<string, any>>} rows
 * @param {{ focus: number, catalog: Array<Record<string, any>>, isArmed: (id: string) => boolean }} o
 * @returns {string}
 */
export function launchersListHtml(rows, { focus, catalog, isArmed }) {
    let html = safeHtml`<div class="settings-subhead">${tr('sv.subActiveLaunchers')}</div>`;
    const catalogCount = rows.filter((r) => r.type === 'catalog').length;
    let availHeadDone = false;
    const availHead = () => {
        if (availHeadDone) return '';
        availHeadDone = true;
        return safeHtml`<div class="settings-subhead">${tr('sv.subAvailableLaunchers')}</div>`;
    };
    rows.forEach((row, i) => {
        const focused = i === focus ? ' focused' : '';
        if (row.type === 'catalog') {
            html += availHead();
            let tag = '';
            if (row.installed === false) tag = safeHtml` <span class="tag-warn">${tr('sv.tagNotInstalled')}</span>`;
            else if (row.installed === 'native') tag = ` ${currentTag(tr('sv.tagInstalledNative'))}`;
            else if (row.installed === 'both') tag = ` ${currentTag(tr('sv.tagInstalledBoth'))}`;
            else if (row.installed) tag = ` ${currentTag(tr('sv.tagInstalled'))}`;
            // where the native program is: the manual path, or an AppImage found in the usual folders
            const cat = catalog.find((c) => c.id === row.id);
            const where = cat && (cat.manualPath || cat.foundAppImage);
            const whereTag = where ? safeHtml` <span class="bt-disamb">${where}</span>` : '';
            html += safeHtml`<div class="settings-item${focused}"><span class="bt-name">${row.name}</span>${rawHtml(tag)}${rawHtml(whereTag)}</div>`;
        } else if (row.type === 'add-wizard') {
            html += availHead();
            if (!catalogCount) html += emptyState(tr('sv.allCatalogAdded'));
            html += safeHtml`<div class="settings-item${focused}"><span class="bt-name">＋ ${row.name}</span></div>`;
        } else {
            const variant = row.variant
                ? safeHtml` <span class="bt-disamb">${tr(row.variant === 'native' ? 'sv.tagVariantNative' : 'sv.tagVariantFlatpak')}</span>` : '';
            if (isArmed(row.id)) {
                const confirm = esc(tr('sv.powerConfirm', { confirm: btnGlyph('confirm') }));
                html += safeHtml`<div class="settings-item${focused} armed"><span class="bt-name">${row.name}</span> <span class="tag-warn">${rawHtml(confirm)}</span></div>`;
            } else {
                // its program is gone (lib/launcher-list/launcher-install-state.js): the warning instead of "added"
                const added = row.missing ? safeHtml`<span class="tag-warn">${tr('sv.tagNotInstalled')}</span>` : currentTag(tr('sv.tagAdded'));
                html += safeHtml`<div class="settings-item${focused}"><span class="bt-name">${row.name}</span> ${rawHtml(added)}${rawHtml(variant)}</div>`;
            }
        }
    });
    return html;
}
