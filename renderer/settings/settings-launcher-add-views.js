// The "+ Add launcher" wizard's step views (settings-launcher-add.js `createLauncherAddFlow`): ONE row per step — `(st, ctx) → { title,
// hint, html }` from the flow's state; the flow writes them into the subview and wires the icon fallback. `ctx`: the flow's `shownApps()`
// (the filtered app list) and `categoryLabel(id)`. The `apps` view clamps `st.focus` to its list.

import { btnGlyph, btnIcon } from '../controller/controller-labels.js';
import { currentTag, tr } from '../i18n/i18n.js';
import { FALLBACK_ICON, emptyState, esc, fileUrl, skeletonList } from '../util.js';
import { LAUNCHER_ADD_PREVIEW_ROWS, LAUNCHER_ADD_SOURCES, LAUNCHER_ADD_SOURCE_KEYS } from './settings-launcher-add.js';
import { subviewHint } from './settings-subview-kit.js';

/** A launcher icon `<img>` (a broken file falls back — `data-icon-fallback`). @param {string} src */
export function launcherAddThumb(src) {
    return `<img src="${esc(src)}" alt="" class="launcher-icon-thumb" aria-hidden="true" data-icon-fallback>`;
}

/** @param {number} i @param {number} focus @param {string} inner */
function launcherAddRow(i, focus, inner) {
    return `<div class="settings-item${i === focus ? ' focused' : ''}">${inner}</div>`;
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

/** @type {Record<string, (st: any, ctx: { shownApps: () => any[], categoryLabel: (id: any) => string }) => { title: string, hint: string, html: string }>} */
export const LAUNCHER_ADD_STEP_VIEWS = {
    source: (st) => ({
        title: tr('sv.addTitle'),
        hint: subviewHint('hint.select'),
        html: `<div class="changelog-para">${esc(tr('sv.addIntro'))}</div>`
            + LAUNCHER_ADD_SOURCES.map((s, i) => launcherAddRow(i, st.focus,
                `<span class="bt-name">${esc(tr(LAUNCHER_ADD_SOURCE_KEYS[s][0]))}</span> <span class="bt-disamb">${esc(tr(LAUNCHER_ADD_SOURCE_KEYS[s][1]))}</span>`)).join(''),
    }),
    apps: (st, ctx) => {
        const title = tr('sv.addAppsTitle');
        const hint = subviewHint('hint.select') + `<span>${btnIcon('menu')} ${esc(tr('sv.hintFilter'))}</span>`;
        if (!st.apps) return { title, hint, html: skeletonList() };
        const list = ctx.shownApps();
        const bar = st.filter ? `<div class="changelog-para">${esc(tr('sv.addFilterActive', { q: st.filter, back: btnGlyph('back') }))}</div>` : '';
        if (!list.length) {
            return { title, hint, html: bar + emptyState(tr(st.filter ? 'sv.addAppsFilterEmpty' : (st.failed ? 'sv.addAppsFailed' : 'sv.addAppsEmpty'), { q: st.filter })) };
        }
        if (st.focus >= list.length) st.focus = list.length - 1;
        return {
            title, hint,
            html: bar + list.map((a, i) => {
                const tag = a.kind === 'flatpak' ? tr('sv.tagFlatpak') : tr('sv.tagNative');
                const known = a.known ? ` ${currentTag(tr('sv.tagAdded'))}` : '';
                return launcherAddRow(i, st.focus, `${launcherAddThumb(a.icon ? fileUrl(a.icon) : FALLBACK_ICON)}<span class="bt-name">${esc(a.name)}</span>`
                    + ` <span class="bt-disamb">${esc(tag)}</span>${known}`);
            }).join(''),
        };
    },
    exec: (st) => ({
        title: tr('sv.addExecTitle'),
        hint: subviewHint('hint.select'),
        html: st.items.map((it, i) => launcherAddRow(i, st.focus,
            `<span class="bt-name">${esc(it.name)}</span> <span class="bt-disamb">${esc(st.dir)}</span>`)).join(''),
    }),
    icon: (st) => ({
        title: tr('sv.customIconTitle'),
        hint: subviewHint('hint.select'),
        html: st.rows.map((r, i) => {
            if (r.type === 'own') return launcherAddRow(i, st.focus, `${launcherAddThumb(fileUrl(st.draft.iconFile))}<span class="bt-name">${esc(tr('sv.addIconOwn'))}</span>`);
            if (r.type === 'none') return launcherAddRow(i, st.focus, `<span class="bt-name">${esc(tr('sv.customNoIcon'))}</span>`);
            return launcherAddRow(i, st.focus, `${launcherAddThumb(r.path)}<span class="bt-name">${esc(r.path.replace(/^assets\/icons\//, ''))}</span>`);
        }).join(''),
    }),
    preview: (st, ctx) => {
        const d = st.draft;
        const accent = d.accent ? ` style="--preview-accent: ${esc(d.accent)}"` : '';
        const cmdLine = [d.cmd, ...d.args].join(' ');
        const card = `<div class="launcher-add-preview"${accent}>`
            + `<img src="${esc(launcherAddIconSrc(d))}" alt="" aria-hidden="true" data-icon-fallback>`
            + `<div><div class="launcher-add-preview-name">${esc(d.name)}</div>`
            + `<div class="bt-disamb">${esc(cmdLine)}</div></div></div>`;
        const labels = {
            add: `<span class="bt-name">＋ ${esc(tr('sv.addConfirm'))}</span>`,
            name: `<span class="bt-name">${esc(tr('sv.addRowName'))}</span> <span class="bt-disamb">${esc(d.name)}</span>`,
            icon: `<span class="bt-name">${esc(tr('sv.addRowIcon'))}</span> <span class="bt-disamb">${esc(launcherAddIconLabel(d))}</span>`,
            category: `<span class="bt-name">${esc(tr('sv.addRowCategory'))}</span> <span class="bt-disamb">◀ ${esc(ctx.categoryLabel(d.category))} ▶</span>`,
            accent: `<span class="bt-name">${esc(tr('sv.addRowAccent'))}</span> `
                + (d.accent ? `<span class="launcher-add-swatch" style="background:${esc(d.accent)}"></span>` : `<span class="bt-disamb">${esc(tr('sv.addAccentDefault'))}</span>`),
        };
        return {
            title: tr('sv.addPreviewTitle'),
            hint: subviewHint('hint.select') + `<span>◀▶ ${esc(tr('sv.hintAccent'))}</span>`,
            html: card + LAUNCHER_ADD_PREVIEW_ROWS.map((r, i) => launcherAddRow(i, st.focus, labels[r])).join(''),
        };
    },
};
