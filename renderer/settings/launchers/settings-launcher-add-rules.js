// The "+ Add launcher" wizard's pure rules (settings-launcher-add.js `createLauncherAddFlow`): the new launcher's id, the installed-app
// filter, the wizard's output → the `add-launcher` payload, the preview's name guess / icon and category choices, and the step tables.
// Pure — test/settings/launchers/settings-launcher-add-rules.test.js.

// A name → id slice (for the "custom-<slug>" / "flatpak-<appid-slug>" launcher ids).
export function customLauncherSlug(name) {
    return String(name).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'app';
}

// A unique `custom-<slug>[-N]` id next to the already added launchers.
export function customLauncherId(name, existing) {
    const taken = new Set((existing || []).map((l) => l.id));
    const base = `custom-${customLauncherSlug(name)}`;
    if (!taken.has(base)) return base;
    let n = 2;
    while (taken.has(`${base}-${n}`)) n++;
    return `${base}-${n}`;
}

// Case- and accent-insensitive filter key (for the △ filter of the installed-app list).
function addFilterKey(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

// Filters the installed apps by name / appid / command (every word must match). Pure.
export function filterInstalledApps(apps, query) {
    const words = addFilterKey(query).split(/\s+/).filter(Boolean);
    if (!words.length) return apps;
    return apps.filter((a) => {
        const hay = addFilterKey(`${a.name} ${a.appId || ''} ${a.cmd || ''}`);
        return words.every((w) => hay.includes(w));
    });
}

// The wizard's output → the `add-launcher` payload. `existing` = the added launchers (id clash). Pure (the renderer test checks it).
export function launcherAddPayload(draft, existing) {
    const id = draft.kind === 'flatpak' && draft.appId
        ? `flatpak-${customLauncherSlug(draft.appId)}`
        : customLauncherId(draft.name, existing);
    const payload = {
        id, name: draft.name, hint: '', icon: draft.builtinIcon || '',
        cmd: draft.cmd, args: draft.args.slice(), custom: true,
    };
    if (!draft.builtinIcon && draft.useOwnIcon && draft.iconFile) payload.iconFile = draft.iconFile;
    if (draft.accent) payload.accent = draft.accent;
    if (draft.category) payload.category = draft.category; // null = the main-side default (catalog / `launcher`)
    return payload;
}

// A picked program file → the suggested launcher name (no folder, no ".AppImage", no arch / version tail).
export function launcherNameGuess(file) {
    const base = file.split('/').pop() || file;
    return base.replace(/\.appimage$/i, '').replace(/[-_.]?(x86_64|amd64|linux|v?\d[\w.]*)$/ig, '').replace(/[-_]+/g, ' ').trim() || base;
}

// The icon choices of the preview step — the program's own icon (if it has one) → none → the bundled ones (`list-icons`) — and the
// index of the draft's current choice.
export function launcherAddIconRows(draft, icons) {
    /** @type {Array<{ type: string, path?: string }>} */
    const rows = [
        ...(draft.iconFile ? [{ type: 'own' }] : []),
        { type: 'none' },
        ...(Array.isArray(icons) ? icons : []).map((p) => ({ type: 'builtin', path: p })),
    ];
    const cur = draft.builtinIcon
        ? rows.findIndex((r) => r.path === draft.builtinIcon)
        : rows.findIndex((r) => r.type === (draft.useOwnIcon ? 'own' : 'none'));
    return { rows, focus: Math.max(0, cur) };
}

// The category choices of the preview step, in ◀▶ order: automatic (null) → the built-in ones → the user-made sections.
export function launcherAddCategoryChoices(builtins, sections) {
    return [null, ...builtins, ...(Array.isArray(sections) ? sections.map((x) => x.id) : [])];
}

/** The next value of a ◀▶ row: `dir` steps from `current` through `choices` (an unknown current counts as the first), wrapping. */
export function cycleChoice(choices, current, dir) {
    const idx = Math.max(0, choices.indexOf(current));
    return choices[(idx + dir + choices.length) % choices.length];
}

export const LAUNCHER_ADD_SOURCES = ['apps', 'typed', 'browse'];
// source → [label, note] i18n keys
export const LAUNCHER_ADD_SOURCE_KEYS = {
    apps: ['sv.addSrcApps', 'sv.addSrcAppsNote'],
    typed: ['sv.addSrcTyped', 'sv.addSrcTypedNote'],
    browse: ['sv.addSrcBrowse', 'sv.addSrcBrowseNote'],
};
export const LAUNCHER_ADD_PREVIEW_ROWS = ['add', 'name', 'icon', 'category', 'accent'];
