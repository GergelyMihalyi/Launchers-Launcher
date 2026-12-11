'use strict';

// Shared fake `deps` of the launcher-list IPC modules (lib/ipc/launcher-manage-ipc.js + launcher-variant-ipc.js + launcher-sections-ipc.js):
// a mocked `lib/launcher-list/launcher-list.js` (the pure `checkLauncherPayload`/`nativeCmdsOf` are the real ones),
// fake flatpak/config/log/sendToRenderer, and the caller-side launcher-list state (`seedRaw`).

const path = require('node:path');
const realLib = require('../../lib/launcher-list/launcher-list.js');
const { checkLauncherPayload } = realLib;

function fakeDeps(overrides = {}) {
    const customLaunchers = [];
    let orderIds = [];
    let launchersRaw = [];
    let launchers = [];
    const sent = [];
    const logs = [];
    const reloadCalls = [];
    let accents = {};
    const store = {}; // the other config keys (launcherCategories, …)
    let sections = [];

    const base = {
        sent, logs, customLaunchers, reloadCalls,
        launchersLib: {
            writeLauncherOrder: (ids) => { orderIds = ids; },
            readLauncherOrder: () => orderIds.slice(),
            orderLaunchers: (ids, raw) => {
                const byId = new Map(raw.map((l) => [l.id, l]));
                const out = ids.map((id) => byId.get(id)).filter(Boolean);
                for (const l of raw) if (!out.includes(l)) out.push(l);
                return out;
            },
            isAccentColor: (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v),
            detectLauncherInstall: async (entry) => ({ installed: entry.id === 'steam', nativeCmd: null }),
            // The batch over whatever `detectLauncherInstall` a test put in (a failed one → null, like the real one).
            detectLauncherInstalls(entries) {
                return Promise.all(entries.map((e) => this.detectLauncherInstall(e).catch(() => null)));
            },
            nativeCmdsOf: realLib.nativeCmdsOf,
            applyFlatpakRenames: realLib.applyFlatpakRenames,
            readLauncherPaths: () => ({}),
            rescanAppImages: () => {},
            catalogInstallFields: realLib.catalogInstallFields,
            isValidLauncher: (o) => !!o && typeof o.id === 'string' && typeof o.name === 'string'
                && typeof o.cmd === 'string' && Array.isArray(o.args),
            matchCatalogEntry: () => null,
            checkLauncherPayload, // the real (pure) check — this is what we test through the handler
            commandExists: async (cmd) => cmd === 'firefox' || cmd === '/opt/game/run.sh',
            makeAppImageExecutable: realLib.makeAppImageExecutable, // the real one: a no-op for anything but a pending *.AppImage
            readCustomLaunchers: () => customLaunchers.slice(),
            // categories / sections: the real pure helpers over an in-memory `customSections`
            BUILTIN_CATEGORIES: realLib.BUILTIN_CATEGORIES,
            SECTION_ICONS: realLib.SECTION_ICONS,
            SECTION_NAME_MAX: realLib.SECTION_NAME_MAX,
            SECTIONS_MAX: realLib.SECTIONS_MAX,
            isCategory: realLib.isCategory,
            defaultCategoryOf: (l, catalog) => realLib.defaultCategoryOf(l, catalog),
            withLauncherCategory: realLib.withLauncherCategory,
            newSectionId: realLib.newSectionId,
            readCustomSections: () => sections.map((x) => ({ ...x })),
            writeCustomSections: (list) => { sections = list.map((x) => ({ ...x })); },
            writeCustomLaunchers: (list) => { customLaunchers.length = 0; customLaunchers.push(...list); },
        },
        flatpak: {
            listInstalledFlatpakApps: async () => [{ appId: 'org.foo.Bar', name: 'Bar' }],
            flatpakRunAppId: (args) => (Array.isArray(args) && args[args.indexOf('run') + 1]) || null,
            runFlatpak: async () => ({ code: 0, out: '' }),
            flatpakErrorLine: () => 'bad output',
        },
        launcherCatalog: [
            { id: 'steam', name: 'Steam', hint: '', icon: '', cmd: 'steam', args: [], accent: '#112233', category: 'launcher' },
            {
                id: 'heroic', name: 'Heroic', hint: '', icon: '', cmd: 'flatpak',
                args: ['run', 'com.heroicgameslauncher.hgl'], flathubId: 'com.heroicgameslauncher.hgl',
            },
        ],
        config: {
            get: (key, fallback) => (key === 'launcherAccents' ? accents : (key in store ? store[key] : fallback)),
            set: (key, value) => { if (key === 'launcherAccents') accents = { ...value }; else store[key] = value; },
        },
        log: Object.assign((msg) => logs.push(msg), { warn: (msg) => logs.push(msg), error: (msg) => logs.push(msg) }),
        sendToRenderer: (channel, payload) => sent.push({ channel, payload }),
        safeList: async (label, fn) => ({ ok: true, items: await fn() }),
        repoRoot: path.join(__dirname, '..', '..'),
        getLaunchersRaw: () => launchersRaw,
        setLaunchers: (list) => { launchers = list; },
        reloadLaunchers: () => {
            reloadCalls.push(true);
            launchersRaw = customLaunchers.slice();
            launchers = customLaunchers.slice();
        },
        launchersPayload: () => launchers,
        // test helpers (not `deps` fields, read before the create call)
        seedRaw: (list) => { launchersRaw = list; launchers = list; },
        getLaunchersState: () => ({ raw: launchersRaw, launchers }),
    };
    return { ...base, ...overrides };
}

module.exports = { fakeDeps };
