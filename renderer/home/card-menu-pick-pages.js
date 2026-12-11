// The launcher menu's two pick-one pages (card-menu.js, pages 'category' and 'accent'): the launcher's category (the built-in ones + the
// user-made sections) and its accent colour (a fixed palette). Background: docs/dev/renderer/home.md#launcher-menu

import { navList, stepIndex } from '../controller/controller-edge.js';
import { currentTag, tr } from '../i18n/i18n.js';
import { LAUNCHER_CATEGORIES, customSections } from '../state.js';
import { showStatus } from '../toast.js';
import { $, safeHtml, rawHtml } from '../util.js';
import {
    cardMenu, cardMenuBackToRoot, cardMenuFocus, cardMenuLauncher, cardMenuLauncherId, closeCardMenu, renderCardMenu, setCardMenuFocus,
    setCardMenuPage, setSuppressLaunchersToast,
} from './card-menu.js';

// A fixed palette for the kiosk (not a full HSV picker) — drawn as `.color-swatch` rows. `hex: null` = "Default" (deletes the
// `launcherAccents` entry → back to the default / the global --accent).
export const CARD_ACCENT_PALETTE = [
    { hex: null },
    { hex: '#1a9fff' }, { hex: '#7a5cff' }, { hex: '#ff7a2f' }, { hex: '#2ecc71' },
    { hex: '#ff4f9d' }, { hex: '#e74c3c' }, { hex: '#22d3ee' }, { hex: '#f5b301' },
];

// The category choices: the built-in ones + the user-made sections (`customSections`, renderer/state.js).
export function cardMenuCategoryRows() {
    return [
        ...LAUNCHER_CATEGORIES.map((id) => ({ id, label: tr(`category.${id}`) })),
        ...customSections.map((x) => ({ id: x.id, label: x.name })),
    ];
}

// The display name of a category id (built-in → tr, section → its name).
export function launcherCategoryLabel(id) {
    if (LAUNCHER_CATEGORIES.includes(id)) return tr(`category.${id}`);
    const sec = customSections.find((x) => x.id === id);
    return sec ? sec.name : tr('category.launcher');
}

export function openCardCategoryPage() {
    const cur = (cardMenuLauncher() || {}).category;
    setCardMenuPage('category');
    setCardMenuFocus(Math.max(0, cardMenuCategoryRows().findIndex((r) => r.id === cur)));
    renderCardMenu();
}

export function openCardAccentPage() {
    const cur = (cardMenuLauncher() || {}).accent || null;
    const idx = CARD_ACCENT_PALETTE.findIndex((c) => (c.hex || null) === cur);
    setCardMenuPage('accent');
    setCardMenuFocus(idx >= 0 ? idx : 0);
    renderCardMenu();
}

export function renderCardCategoryPage() {
    const l = cardMenuLauncher();
    const cur = l && l.category;
    $('cardMenuContent').innerHTML = cardMenuCategoryRows().map((r, i) => {
        const tag = r.id === cur ? ` ${currentTag()}` : '';
        return safeHtml`<div class="settings-item ${i === cardMenuFocus ? 'focused' : ''}"><span class="bt-name">${r.label}</span>${rawHtml(tag)}</div>`;
    }).join('');
}

export function renderCardAccentPage() {
    const l = cardMenuLauncher();
    const cur = (l && l.accent) || null;
    $('cardMenuContent').innerHTML = CARD_ACCENT_PALETTE.map((c, i) => {
        const sw = c.hex
            ? safeHtml`<span class="color-swatch"><span style="background:${c.hex}"></span></span>`
            : '';
        const label = c.hex ? c.hex.toUpperCase() : tr('card.accentDefault');
        const tag = (c.hex || null) === cur ? ` ${currentTag()}` : '';
        return safeHtml`<div class="settings-item ${i === cardMenuFocus ? 'focused' : ''}">${rawHtml(sw)}<span class="bt-name">${label}</span>${rawHtml(tag)}</div>`;
    }).join('');
}

export function handleCardCategoryInput(gp) {
    const rows = cardMenuCategoryRows();
    navList(gp, cardMenu.states, {
        count: rows.length,
        move: (d, repeated) => { setCardMenuFocus(stepIndex(cardMenuFocus, d, rows.length, repeated)); renderCardMenu(); },
        onSelect: () => {
            const r = rows[cardMenuFocus];
            if (!r) return;
            setSuppressLaunchersToast(true);
            window.launcher.setLauncherCategory({ id: cardMenuLauncherId, category: r.id });
            showStatus(tr('toast.cardCategorySet', { category: r.label }));
            closeCardMenu(gp);
        },
        onBack: () => cardMenuBackToRoot('category'),
    });
}

export function handleCardAccentInput(gp) {
    const count = CARD_ACCENT_PALETTE.length;
    navList(gp, cardMenu.states, {
        count,
        move: (d, repeated) => { setCardMenuFocus(stepIndex(cardMenuFocus, d, count, repeated)); renderCardMenu(); },
        onSelect: () => {
            const c = CARD_ACCENT_PALETTE[cardMenuFocus];
            setSuppressLaunchersToast(true);
            window.launcher.setLauncherAccent({ id: cardMenuLauncherId, accent: c.hex });
            showStatus(tr('toast.cardAccentSet'));
            closeCardMenu(gp);
        },
        // The rows of the settings page vary per launcher — back onto the "Accent color" row by id.
        onBack: () => cardMenuBackToRoot('accent'),
    });
}
