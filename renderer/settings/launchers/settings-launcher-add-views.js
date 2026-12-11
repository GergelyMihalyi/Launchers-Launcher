// The "+ Add launcher" wizard's step views (settings-launcher-add.js `createLauncherAddFlow`): ONE row per step — `(st, ctx) → { title,
// hint, html }` from the flow's state; the flow writes them into the subview and wires the icon fallback. `ctx`: the flow's `shownApps()`
// (the filtered app list). The `apps` view clamps `st.focus` to its list.

import { btnGlyph, btnIcon } from '../../controller/controller-labels.js';
import { currentTag, tr } from '../../i18n/i18n.js';
import { LAUNCHER_CATEGORIES, customSections } from '../../state.js';
import { FALLBACK_ICON, emptyState, fileUrl, loadingBlock, safeHtml, rawHtml } from '../../util.js';
import { LAUNCHER_ADD_PREVIEW_ROWS, LAUNCHER_ADD_SOURCES, LAUNCHER_ADD_SOURCE_KEYS } from './settings-launcher-add-rules.js';
import { subviewHint } from '../settings-subview-kit.js';

/** A launcher icon `<img>` (a broken file falls back — `data-icon-fallback`). @param {string} src */
export function launcherAddThumb(src) {
    return safeHtml`<img src="${src}" alt="" class="launcher-icon-thumb" aria-hidden="true" data-icon-fallback>`;
}

/** @param {number} i @param {number} focus @param {string} inner */
function launcherAddRow(i, focus, inner) {
    return safeHtml`<div class="settings-item${i === focus ? ' focused' : ''}">${rawHtml(inner)}</div>`;
}

/** The draft's icon: a catalog icon, its program's own file, or the shared fallback. */
function launcherAddIconSrc(d) {
    if (d.builtinIcon) return d.builtinIcon;
    if (d.useOwnIcon && d.iconFile) return fileUrl(d.iconFile);
    return FALLBACK_ICON;
}

function launcherAddIconLabel(d) {
    if (d.builtinIcon) return d.builtinIcon.replace(/^assets\/icons\//, '');
    return tr(d.useOwnIcon && d.iconFile ? 'sv.addIconOwn' : 'sv.addIconNone');
}

// The preview's category value: Automatic (null) / a built-in category / a user-made section's name.
function launcherAddCategoryLabel(id) {
    if (!id) return tr('sv.addCategoryAuto');
    if (LAUNCHER_CATEGORIES.includes(id)) return tr(`category.${id}`);
    const sec = customSections.find((x) => x.id === id);
    return sec ? sec.name : tr('sv.addCategoryAuto');
}

/** @type {Record<string, (st: any, ctx: { shownApps: () => any[] }) => { title: string, hint: string, html: string }>} */
export const LAUNCHER_ADD_STEP_VIEWS = {
    source: (st) => ({
        title: tr('sv.addTitle'),
        hint: subviewHint('hint.select'),
        html: safeHtml`<div class="changelog-para">${tr('sv.addIntro')}</div>`
            + LAUNCHER_ADD_SOURCES.map((s, i) => launcherAddRow(i, st.focus,
                safeHtml`<span class="bt-name">${tr(LAUNCHER_ADD_SOURCE_KEYS[s][0])}</span> <span class="bt-disamb">${tr(LAUNCHER_ADD_SOURCE_KEYS[s][1])}</span>`)).join(''),
    }),
    apps: (st, ctx) => {
        const title = tr('sv.addAppsTitle');
        const hint = subviewHint('hint.select') + safeHtml`<span>${rawHtml(btnIcon('menu'))} ${tr('sv.hintFilter')}</span>`;
        if (!st.apps) return { title, hint, html: loadingBlock() };
        const list = ctx.shownApps();
        const bar = st.filter ? safeHtml`<div class="changelog-para">${tr('sv.addFilterActive', { q: st.filter, back: btnGlyph('back') })}</div>` : '';
        if (!list.length) {
            return { title, hint, html: bar + emptyState(tr(st.filter ? 'sv.addAppsFilterEmpty' : (st.failed ? 'sv.addAppsFailed' : 'sv.addAppsEmpty'), { q: st.filter })) };
        }
        if (st.focus >= list.length) st.focus = list.length - 1;
        return {
            title, hint,
            html: bar + list.map((a, i) => {
                const tag = a.kind === 'flatpak' ? tr('sv.tagFlatpak') : tr('sv.tagNative');
                const known = a.known ? ` ${currentTag(tr('sv.tagAdded'))}` : '';
                return launcherAddRow(i, st.focus, safeHtml`${rawHtml(launcherAddThumb(a.icon ? fileUrl(a.icon) : FALLBACK_ICON))}<span class="bt-name">${a.name}</span>`
                    + safeHtml` <span class="bt-disamb">${tag}</span>${rawHtml(known)}`);
            }).join(''),
        };
    },
    exec: (st) => ({
        title: tr('sv.addExecTitle'),
        hint: subviewHint('hint.select'),
        html: st.items.map((it, i) => launcherAddRow(i, st.focus,
            safeHtml`<span class="bt-name">${it.name}</span> <span class="bt-disamb">${st.dir}</span>`)).join(''),
    }),
    icon: (st) => ({
        title: tr('sv.customIconTitle'),
        hint: subviewHint('hint.select'),
        html: st.rows.map((r, i) => {
            if (r.type === 'own') return launcherAddRow(i, st.focus, safeHtml`${rawHtml(launcherAddThumb(fileUrl(st.draft.iconFile)))}<span class="bt-name">${tr('sv.addIconOwn')}</span>`);
            if (r.type === 'none') return launcherAddRow(i, st.focus, safeHtml`<span class="bt-name">${tr('sv.customNoIcon')}</span>`);
            return launcherAddRow(i, st.focus, safeHtml`${rawHtml(launcherAddThumb(r.path))}<span class="bt-name">${r.path.replace(/^assets\/icons\//, '')}</span>`);
        }).join(''),
    }),
    preview: (st, ctx) => {
        const draft = st.draft;
        const accent = draft.accent ? safeHtml` style="--preview-accent: ${draft.accent}"` : '';
        const cmdLine = [draft.cmd, ...draft.args].join(' ');
        const card = safeHtml`<div class="launcher-add-preview"${rawHtml(accent)}>`
            + safeHtml`<img src="${launcherAddIconSrc(draft)}" alt="" aria-hidden="true" data-icon-fallback>`
            + safeHtml`<div><div class="launcher-add-preview-name">${draft.name}</div>`
            + safeHtml`<div class="bt-disamb">${cmdLine}</div></div></div>`;
        const labels = {
            add: safeHtml`<span class="bt-name">＋ ${tr('sv.addConfirm')}</span>`,
            name: safeHtml`<span class="bt-name">${tr('sv.addRowName')}</span> <span class="bt-disamb">${draft.name}</span>`,
            icon: safeHtml`<span class="bt-name">${tr('sv.addRowIcon')}</span> <span class="bt-disamb">${launcherAddIconLabel(draft)}</span>`,
            category: safeHtml`<span class="bt-name">${tr('sv.addRowCategory')}</span> <span class="bt-disamb">◀ ${launcherAddCategoryLabel(draft.category)} ▶</span>`,
            accent: safeHtml`<span class="bt-name">${tr('sv.addRowAccent')}</span> `
                + (draft.accent ? safeHtml`<span class="launcher-add-swatch" style="background:${draft.accent}"></span>` : safeHtml`<span class="bt-disamb">${tr('sv.addAccentDefault')}</span>`),
        };
        return {
            title: tr('sv.addPreviewTitle'),
            hint: subviewHint('hint.select') + safeHtml`<span>◀▶ ${tr('sv.hintAccent')}</span>`,
            html: card + LAUNCHER_ADD_PREVIEW_ROWS.map((r, i) => launcherAddRow(i, st.focus, labels[r])).join(''),
        };
    },
};
