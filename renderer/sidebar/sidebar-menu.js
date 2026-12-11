// The sidebar layout's left menu (index.html #sbMenu): collapsed = a narrow icon rail with the active section marked; focused
// (`sbState.menuOpen`) = widened with labels, the content dimmed behind it. ▲▼ step, ✕ / ▶ opens the item, a short ○ closes it (sidebar-home.js
// `onBack`). Rows: the built-in sections (Favorites — the TOP row —, Games, then the user's game collections [`gameCollections`],
// Launchers, Multimedia; the startup view is still Games = the recently played, not the top row) + the user-made sections
// (`customSections`; □ on a collection / section = rename / icon / delete — sidebar-sections.js) + "＋ Custom section" + Settings at the
// bottom. More rows than the screen holds → the rail scrolls the active / focused row into view. The content views are in sidebar-views.js.
// Background: docs/dev/renderer/sidebar.md

import { renderSidebar, renderSidebarHints } from './sidebar-render.js';
import { openSectionManage, startSectionCreate } from './sidebar-sections.js';
import { BTN, edge, edgeRepeat, stepIndex } from '../controller/controller-edge.js';
import { feedback } from '../feedback.js';
import { gameCollections } from '../games-panel/games-panel-collections.js';
import { tr } from '../i18n/i18n.js';
import { openSettings } from '../settings/settings.js';
import { buttonStates, customSections } from '../state.js';
import { $, rawHtml, safeHtml } from '../util.js';

// Lucide-style 24×24 stroke icons (static, trusted markup).
const SB_ICON_ATTRS = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
// The star is shared by the Favorites row and a user-made section's default icon.
const SB_STAR_ICON = `<svg ${SB_ICON_ATTRS}><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z"/></svg>`;
export const SB_ICONS = {
    favorites: SB_STAR_ICON,
    games: `<svg ${SB_ICON_ATTRS}><path d="M6 11h4M8 9v4M15 12h.01M18 10h.01"/><path d="M17.32 5H6.68a4 4 0 0 0-3.98 3.59l-.9 8.1A2.5 2.5 0 0 0 4.29 19.5c.86 0 1.67-.43 2.13-1.16L8 16h8l1.58 2.34c.46.73 1.27 1.16 2.13 1.16a2.5 2.5 0 0 0 2.49-2.81l-.9-8.1A4 4 0 0 0 17.32 5z"/></svg>`,
    launchers: `<svg ${SB_ICON_ATTRS}><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/></svg>`,
    media: `<svg ${SB_ICON_ATTRS}><rect x="2" y="4" width="20" height="16" rx="3"/><path d="M10 9l5 3-5 3z"/></svg>`,
    add: `<svg ${SB_ICON_ATTRS} stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>`,
    settings: `<svg ${SB_ICON_ATTRS}><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
};

// The icons a user-made section / game collection may pick (ids = lib/launcher-list/launcher-list.js SECTION_ICONS — keep the two lists
// together).
export const SB_SECTION_ICONS = {
    star: SB_STAR_ICON,
    heart: `<svg ${SB_ICON_ATTRS}><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78z"/></svg>`,
    folder: `<svg ${SB_ICON_ATTRS}><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`,
    music: `<svg ${SB_ICON_ATTRS}><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`,
    film: `<svg ${SB_ICON_ATTRS}><rect x="2" y="2" width="20" height="20" rx="2.18"/><path d="M7 2v20M17 2v20M2 12h20M2 7h5M2 17h5M17 17h5M17 7h5"/></svg>`,
    tv: `<svg ${SB_ICON_ATTRS}><rect x="2" y="7" width="20" height="15" rx="2"/><path d="M17 2l-5 5-5-5"/></svg>`,
    globe: `<svg ${SB_ICON_ATTRS}><circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>`,
    book: `<svg ${SB_ICON_ATTRS}><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>`,
    cloud: `<svg ${SB_ICON_ATTRS}><path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/></svg>`,
    puzzle: `<svg ${SB_ICON_ATTRS}><path d="M19.44 11.5a2.5 2.5 0 1 0 0-5H18V4a2 2 0 0 0-2-2h-3.5v1.5a2.5 2.5 0 1 1-5 0V2H4a2 2 0 0 0-2 2v3.5h1.5a2.5 2.5 0 1 1 0 5H2V16a2 2 0 0 0 2 2h3.5v-1.5a2.5 2.5 0 1 1 5 0V18H16a2 2 0 0 0 2-2v-4.5z"/></svg>`,
    users: `<svg ${SB_ICON_ATTRS}><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
    smile: `<svg ${SB_ICON_ATTRS}><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01"/></svg>`,
    trophy: `<svg ${SB_ICON_ATTRS}><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6M18 9h1.5a2.5 2.5 0 0 0 0-5H18M4 22h16M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2z"/></svg>`,
    zap: `<svg ${SB_ICON_ATTRS}><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>`,
};

/** @typedef {{ id: string, labelKey?: string, label?: string, icon?: string, section?: boolean, custom?: boolean, dashed?: boolean, bottom?: boolean }} SidebarItem */

// The menu rows, top to bottom. `section: true` = opens a content view (sidebarViewFor); `custom: true` = a user-made section or game
// collection (its own icon, □ = edit); `bottom: true` = pushed to the bottom edge.
/** @returns {SidebarItem[]} */
export function sidebarItems() {
    return [
        { id: 'favorites', labelKey: 'sidebar.favorites', section: true },
        { id: 'games', labelKey: 'sidebar.games', section: true },
        ...gameCollections.map((x) => ({ id: x.id, label: x.name, icon: x.icon, section: true, custom: true })),
        { id: 'launchers', labelKey: 'sidebar.launchers', section: true },
        { id: 'media', labelKey: 'sidebar.media', section: true },
        ...customSections.map((x) => ({ id: x.id, label: x.name, icon: x.icon, section: true, custom: true })),
        { id: 'add', labelKey: 'sidebar.addSection', dashed: true },
        { id: 'settings', labelKey: 'sidebar.settings', bottom: true },
    ];
}
export function sidebarSectionIds() {
    return sidebarItems().filter((it) => it.section).map((it) => it.id);
}
const sidebarItemLabel = (it) => (it.labelKey ? tr(it.labelKey) : it.label);
const sidebarItemIcon = (it) => (it.custom ? SB_SECTION_ICONS[it.icon] || SB_SECTION_ICONS.star : SB_ICONS[it.id] || '');

// The menu's state — one object, since other modules (and the e2e harness) write it: an imported binding is read-only.
export const sbState = {
    section: 'games', // the content view on screen — at startup the recently played (Games), not the top row (Favorites)
    menuOpen: false,  // the menu has the focus (widened)
    menuFocus: 0,     // focused row while open
};

// The neighbouring section (L2/R2), wrapping around. Pure (test/sidebar/sidebar-views.test.js).
export function sidebarSectionStep(current, d, ids) {
    const i = ids.indexOf(current);
    if (i === -1) return ids[0];
    return ids[(((i + d) % ids.length) + ids.length) % ids.length];
}

export function renderSidebarMenu() {
    const el = $('sbMenu');
    if (!el) return;
    // A deleted section cannot stay on screen.
    if (!sidebarSectionIds().includes(sbState.section)) sbState.section = 'games';
    const items = sidebarItems();
    if (sbState.menuFocus >= items.length) sbState.menuFocus = items.length - 1;
    const rows = items.map((it, i) => {
        const label = sidebarItemLabel(it);
        const cls = ['sb-item'];
        if (it.id === sbState.section) cls.push('active');
        if (sbState.menuOpen && i === sbState.menuFocus) cls.push('focused');
        if (it.dashed) cls.push('sb-item-dashed');
        if (it.bottom) cls.push('sb-item-bottom');
        return safeHtml`<div class="${cls.join(' ')}" aria-label="${label}">${rawHtml(sidebarItemIcon(it))}<span class="sb-item-label">${label}</span></div>`;
    }).join('');
    // The logo heads the rail in both states (collapsed: the rocket alone; widened: + the program name).
    el.innerHTML = safeHtml`<div class="sb-brand"><img class="sb-brand-logo" src="assets/logo/logo.svg" alt="" aria-hidden="true"><span class="sb-brand-name">Launchers Launcher</span></div>` + rows;
    document.body.classList.toggle('sb-menu-open', sbState.menuOpen);
    // A long menu (many collections / sections) scrolls: the row in play stays on screen.
    const cur = el.querySelector(sbState.menuOpen ? '.sb-item.focused' : '.sb-item.active');
    if (cur) cur.scrollIntoView({ block: 'nearest' });
}

export function openSidebarMenu() {
    sbState.menuOpen = true;
    sbState.menuFocus = Math.max(0, sidebarItems().findIndex((it) => it.id === sbState.section));
    feedback('nav');
    renderSidebar();
}

export function closeSidebarMenu() {
    sbState.menuOpen = false;
    feedback('back');
    renderSidebar();
}

export function sidebarMenuMove(d, repeated) {
    const next = stepIndex(sbState.menuFocus, d, sidebarItems().length, repeated);
    if (next === sbState.menuFocus) return;
    sbState.menuFocus = next;
    feedback('nav', { repeated });
    renderSidebarMenu();
    renderSidebarHints();
}

// ✕ / ▶ on a menu row.
export function sidebarMenuActivate() {
    const it = sidebarItems()[sbState.menuFocus];
    if (!it) return;
    if (it.section) {
        sbState.section = it.id;
        sbState.menuOpen = false;
        feedback('nav');
        renderSidebar();
        return;
    }
    if (it.id === 'settings') {
        sbState.menuOpen = false;
        renderSidebar();
        feedback('nav');
        openSettings();
        return;
    }
    if (it.id === 'add') {
        feedback('nav');
        startSectionCreate();
    }
}

// □ on a user-made section row: its manage popup (rename / icon / delete).
export function sidebarMenuAlt() {
    const it = sidebarItems()[sbState.menuFocus];
    if (!it || !it.custom) return;
    feedback('nav');
    openSectionManage(it.id);
}

// L2/R2: the previous / next section without opening the menu.
export function sidebarSwitchSection(d) {
    sbState.section = sidebarSectionStep(sbState.section, d, sidebarSectionIds());
    sbState.menuOpen = false;
    feedback('nav');
    renderSidebar();
}

// Gamepad while the menu is open (○ is NOT read here — a short ○ arrives as `homeView.onBack()`, a held one is the TV-mode exit).
export function handleSidebarMenuInput(gp) {
    edgeRepeat(buttonStates, 'up', gp.buttons[BTN.up]?.pressed, (r) => sidebarMenuMove(-1, r));
    edgeRepeat(buttonStates, 'down', gp.buttons[BTN.down]?.pressed, (r) => sidebarMenuMove(1, r));
    edge(buttonStates, 'cross', gp.buttons[BTN.cross]?.pressed, sidebarMenuActivate);
    edge(buttonStates, 'right', gp.buttons[BTN.right]?.pressed, sidebarMenuActivate);
    edge(buttonStates, 'square', gp.buttons[BTN.square]?.pressed, sidebarMenuAlt);
}

