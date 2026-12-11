// The details view's "Versions" row + its list: the region / revision / beta versions of a RetroArch title that main collapsed into one
// entry (lib/games/retroarch-lists.js → the representative's `variants`, best first). Choosing a version SWITCHES the details view to it —
// launch, pin, hide and cover then all apply to that version. The pure helpers are exported
// (test/games-panel/games-panel-variants.test.js). Background: docs/dev/games-panel.md#versions-of-a-retroarch-game

import { retroarchEntryKey } from '../../shared/game-key.js';
import { navList, stepIndex } from '../controller/controller-edge.js';
import { feedback } from '../feedback.js';
import { currentTag, tr } from '../i18n/i18n.js';
import { $, rawHtml, safeHtml } from '../util.js';
import { favoriteKeySet } from './games-panel-favorites.js';

export let variantsList = null; // the version list inside the details view: null = closed, else { focus }

/** The versions of a details entry — only a collapsed RetroArch title has more than one. Pure. */
export function entryVariants(entry) {
    const list = entry && entry.kind === 'retroarch' && Array.isArray(entry.variants) ? entry.variants : [];
    return list.length > 1 ? list : [];
}

/** The details row (none for a single version). Pure (`t` is `tr` — overridable for tests). */
export function variantsDetailsActions(entry, t = tr) {
    const list = entryVariants(entry);
    return list.length ? [{ id: 'variants', label: t('games.detailsVariants', { n: list.length }) }] : [];
}

/** The details entry of one version: the same system and version list, its own key / name / ROM path / cover. Pure. */
export function variantEntry(entry, v) {
    const params = entry.params || {};
    return {
        ...entry, key: retroarchEntryKey(params.system, v.label), name: v.label, cover: v.cover || null, params: { ...params, path: v.path },
    };
}

export function variantsListOpen() {
    return !!variantsList;
}

export function openVariantsList(entry) {
    variantsList = { focus: Math.max(0, entryVariants(entry).findIndex((v) => v.label === entry.name)) };
}

export function closeVariantsList() {
    variantsList = null;
}

export function renderVariantsList(entry) {
    const list = entryVariants(entry);
    const pinned = favoriteKeySet();
    const system = entry.params && entry.params.system;
    const items = list.map((v, i) => {
        const cls = i === variantsList.focus ? ' focused' : '';
        const star = pinned.has(retroarchEntryKey(system, v.label)) ? '★ ' : '';
        const cur = v.label === entry.name ? ` ${currentTag()}` : '';
        return safeHtml`<div class="settings-item${cls}">${star}<span class="bt-name">${v.label}</span>${rawHtml(cur)}</div>`;
    }).join('');
    $('gamesDetailsContent').innerHTML = safeHtml`<div class="settings-subhead">${tr('games.variantsTitle')}</div>` + items;
    const f = document.querySelector('#gamesDetailsContent .settings-item.focused');
    if (f) f.scrollIntoView({ block: 'nearest' });
}

/** Input while the list is open: ✕ switches the details view to the version (`onPick(entry)`), ○ back to the details rows. */
export function handleVariantsListInput(gp, states, entry, rerender, onPick) {
    const list = entryVariants(entry);
    navList(gp, states, {
        count: list.length,
        move: (d, repeated) => { variantsList.focus = stepIndex(variantsList.focus, d, list.length, repeated); rerender(); },
        onSelect: () => {
            const v = list[variantsList.focus];
            closeVariantsList();
            if (v && v.label !== entry.name) { feedback('nav'); onPick(variantEntry(entry, v)); } else rerender();
        },
        onBack: () => { closeVariantsList(); rerender(); },
    });
}
