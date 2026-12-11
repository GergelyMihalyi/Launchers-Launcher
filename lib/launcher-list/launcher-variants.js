// @ts-check
'use strict';

// The native ↔ flatpak VARIANT of a dual-variant catalog launcher: the candidates (`nativeCmdsOf`, incl. the manually set path of the
// `launcherPaths` config key and an AppImage found in the usual folders), which variant an added launcher is, the startup self-repair plan, the Flathub renames, the per-app data
// root map (`lib/xdg.js`), and the install detection (PATH / `flatpak list`). Part of the `lib/launcher-list/` facade.

const path = require('path');
const config = require('../config/config.js');
const { resolveOnPath } = require('../command-path.js');
const flatpak = require('../flatpak/flatpak-cli.js');
const { flatpakRunAppId, catalogAppId } = require('../flatpak/flatpak-parse.js');
const { findAppImage, isAppImageOf } = require('./appimage-scan.js');

// --- Native / flatpak variant (dual-variant catalog entry) ---
// Dual-variant = flatpak `cmd` + `nativeCmd` (+ optional `nativeArgs`). `nativeCmd` is a string OR a
// candidate list (the binary name differs per distro: `["pcsx2-qt", "pcsx2"]`) — detection takes the first
// one on PATH. The variant of an added launcher is read from its `cmd`; an entry that does not match the
// catalog shape (edited by hand) is `null` — it is never rewritten.

// The manually set native path (`launcherPaths[id]`) is the VERY FIRST candidate — so detection, variant
// recognition and the payload gate handle it unchanged, and it takes precedence over PATH. An AppImage of the program in the
// usual AppImage folders (`appimage-scan.js`) is the LAST one (a distro package on PATH wins); only for an entry that has a
// native variant at all (a `flatpakOnly` one stays single-variant).
/** @param {any} e @returns {string[]} */
function nativeCmdsOf(e) {
    const n = e && e.nativeCmd;
    const list = (Array.isArray(n) ? n : [n]).filter((c) => typeof c === 'string' && c);
    const hasId = !!e && typeof e.id === 'string' && !!e.id;
    const manual = hasId ? readLauncherPaths()[e.id] : null;
    const appImage = hasId && list.length ? findAppImage(e) : null;
    return [...(manual ? [manual] : []), ...list, ...(appImage && appImage !== manual ? [appImage] : [])];
}

// --- Manually set native launcher (`launcherPaths` config key) ---

/** @returns {Record<string, string>} */
function readLauncherPaths() {
    const raw = config.get('launcherPaths', {});
    /** @type {Record<string, string>} */
    const out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const [id, p] of Object.entries(raw)) {
        if (typeof p === 'string' && path.isAbsolute(p)) out[id] = p;
    }
    return out;
}

/** @param {string} id @param {string|null} filePath */
function writeLauncherPath(id, filePath) {
    const map = { ...readLauncherPaths() };
    if (filePath) map[id] = filePath;
    else delete map[id];
    config.set('launcherPaths', map);
}

/** @param {any} e */
function isDualCatalogEntry(e) {
    return !!(e && e.cmd === 'flatpak' && nativeCmdsOf(e).length);
}

/** @param {any} e */
function nativeArgsOf(e) {
    return Array.isArray(e && e.nativeArgs) ? e.nativeArgs : [];
}

// `{ cmd, args }` of the given variant of a catalog entry. For native, `nativeCmd` is the detected binary
// (`detectLauncherInstall`), or the first candidate if none.
/** @param {any} e @param {'native'|'flatpak'} variant @param {string|null} [nativeCmd] */
function variantSpec(e, variant, nativeCmd) {
    return variant === 'native'
        ? { cmd: nativeCmd || nativeCmdsOf(e)[0], args: nativeArgsOf(e).slice() }
        : { cmd: e.cmd, args: e.args.slice() };
}

// Which variant of the catalog entry an added launcher is: 'native' | 'flatpak' | null.
/** @param {any} launcher @param {any} e */
function launcherVariantOf(launcher, e) {
    if (!launcher || !isDualCatalogEntry(e)) return null;
    // An AppImage of the program also when it is no longer in the folder (the startup repair switches it to flatpak then).
    if (nativeCmdsOf(e).includes(launcher.cmd) || isAppImageOf(e, launcher.cmd)) return 'native';
    if (launcher.cmd === 'flatpak'
        && flatpakRunAppId(launcher.args) === catalogAppId(e)) return 'flatpak';
    return null;
}

// Detected install (`detectLauncherInstall`) + the user's request → the variant to add. Only one present →
// that one; both → the requested one, flatpak by default (recommended); neither → the catalog default
// (flatpak). The user's request only counts for `'both'`.
/** @param {any} installed @param {any} [requested] @returns {'native'|'flatpak'} */
function pickLauncherVariant(installed, requested) {
    if (installed === 'native') return 'native';
    if (installed === 'both' && requested === 'native') return 'native';
    return 'flatpak';
}

// Startup self-repair plan: for active dual-variant catalog launchers whose added variant is NOT on the
// machine but the other one IS → `{ id, from, to }`. Both / neither / unknown detection / hand-edited entry
// → nothing to do. A found AppImage (not the manual path) that is gone while the detection found another native binary (the newer
// AppImage that replaced it) → `{ id, from: 'native', to: 'native', cmd }`. Pure but for `exists` (the caller supplies the detection).
/**
 * @param {Array<any>} list @param {Array<any>} catalog @param {Record<string, any>} installedById
 * @param {{ nativeById?: Record<string, string|null>, manualPaths?: Record<string, string>, exists?: (cmd: string) => boolean }} [opts]
 */
function planVariantRepairs(list, catalog, installedById, opts = {}) {
    const { nativeById = {}, manualPaths = {}, exists = (cmd) => resolveOnPath(cmd) !== null } = opts;
    const out = [];
    for (const l of list || []) {
        const e = (catalog || []).find((c) => c && c.id === l.id);
        const cur = launcherVariantOf(l, e);
        if (!cur) continue;
        const inst = installedById ? installedById[l.id] : undefined;
        if (inst === 'native' && cur === 'flatpak') out.push({ id: l.id, from: cur, to: 'native' });
        if (inst === 'flatpak' && cur === 'native') out.push({ id: l.id, from: cur, to: 'flatpak' });
        const found = nativeById[l.id];
        const staleAppImage = cur === 'native' && isAppImageOf(e, l.cmd) && manualPaths[l.id] !== l.cmd;
        if ((inst === 'native' || inst === 'both') && staleAppImage && found && found !== l.cmd && !exists(l.cmd)) {
            out.push({ id: l.id, from: cur, to: 'native', cmd: found });
        }
    }
    return out;
}

// Flathub renames: a catalog entry's `renamedFrom` lists its old, end-of-life app IDs. `flatpak install <old>` silently
// installs the NEW id (EOL rebase), so an added launcher with `flatpak run <old>` would never start ("not installed").
// Rewrites the app id of every such added flatpak launcher (whatever its launcher id — the old id is dead anyway) to the
// catalog's current one; the rest of the args stays. Pure: `{ list, renamed: [{ id, from, to }] }`.
/** @param {Array<any>} list @param {Array<any>} catalog */
function applyFlatpakRenames(list, catalog) {
    /** @type {Map<string, string>} */
    const renames = new Map();
    for (const e of catalog || []) {
        if (!e || e.cmd !== 'flatpak' || !Array.isArray(e.renamedFrom)) continue;
        const to = catalogAppId(e);
        for (const from of e.renamedFrom) if (typeof from === 'string' && from !== to) renames.set(from, to);
    }
    const renamed = [];
    const out = (list || []).map((l) => {
        if (!l || l.cmd !== 'flatpak' || !Array.isArray(l.args)) return l;
        const i = l.args.indexOf('run') + 1;
        const to = i > 0 ? renames.get(l.args[i]) : undefined;
        if (!to) return l;
        renamed.push({ id: l.id, from: l.args[i], to });
        const args = l.args.slice();
        args[i] = to;
        return { ...l, args };
    });
    return { list: out, renamed };
}

// The flatpak-appid → variant map of the added launchers (for `lib/xdg.js` `setAppVariants`): tells the
// library modules whether to read the native (`~/.config/<app>`) or the flatpak (`~/.var/app/<id>/…`) data
// root. Only the catalog's dual-variant entries.
/** @param {Array<any>} list @param {Array<any>} catalog @returns {Record<string, 'native'|'flatpak'>} */
function appVariantsFromLaunchers(list, catalog) {
    /** @type {Record<string, 'native'|'flatpak'>} */
    const out = {};
    for (const l of list || []) {
        const e = (catalog || []).find((c) => c && c.id === l.id);
        const v = launcherVariantOf(l, e);
        if (v) out[catalogAppId(e)] = v;
    }
    return out;
}

// The reported state from two bool detection results ('native present?', 'flatpak present?') — a pure
// helper so the `'both'` logic is testable without mocks (detectLauncherInstall itself looks at PATH / flatpak).
function combineInstallState(native, viaFlatpak) {
    if (native && viaFlatpak) return 'both';
    if (native) return 'native';
    if (viaFlatpak) return 'flatpak';
    return false;
}

// Is `cmd` a program on PATH (or an executable absolute path) — the `which` answer without spawning `which`.
/** @param {string} cmd @returns {Promise<boolean>} */
async function commandExists(cmd) {
    return resolveOnPath(cmd) !== null;
}

// Is a flatpak app installed: from the `flatpak list` of a detection round when there is one, else one `flatpak info`.
/** @param {string} appId @param {Set<string>|null|undefined} ids */
function flatpakInstalled(appId, ids) {
    return ids ? Promise.resolve(ids.has(appId)) : flatpak.flatpakAppInstalled(appId);
}

// The first native candidate on PATH, or null.
/** @param {any} entry @returns {Promise<string|null>} */
async function findNativeCmd(entry) {
    for (const cmd of nativeCmdsOf(entry)) {
        if (await commandExists(cmd)) return cmd;
    }
    return null;
}

// Install detection of a catalog entry (best effort): `installed` — single-variant entry (flatpak `cmd` → installed as a flatpak,
// otherwise `which cmd`) → bool; an optional `nativeCmd` makes it DUAL → `'native'|'flatpak'|'both'|false`, so the caller can decide
// whether to offer a flatpak install or a variant picker — plus for a dual-variant entry the name of the native binary found
// (`nativeCmd`, for adding).
/** @param {any} entry @param {Set<string>|null} [flatpakIds] the installed flatpaks of the round (`detectLauncherInstalls`) */
async function detectLauncherInstall(entry, flatpakIds) {
    if (isDualCatalogEntry(entry)) {
        const [viaFlatpak, nativeCmd] = await Promise.all([
            flatpakInstalled(catalogAppId(entry), flatpakIds),
            findNativeCmd(entry),
        ]);
        return { installed: combineInstallState(!!nativeCmd, viaFlatpak), nativeCmd };
    }
    const installed = entry.cmd === 'flatpak'
        ? await flatpakInstalled(catalogAppId(entry), flatpakIds)
        : await commandExists(entry.cmd);
    return { installed, nativeCmd: null };
}

// The install detection of several entries in one round: one `flatpak list` answers every flatpak (a `flatpak info` each cost ~15 ms
// CPU apiece — the catalog has ~20); a list that is not known (null) falls back to asking per app. A failed detection → null.
/** @param {any[]} entries @returns {Promise<({ installed: any, nativeCmd: string|null }|null)[]>} */
async function detectLauncherInstalls(entries) {
    const ids = await flatpak.installedFlatpakAppIds();
    const checks = await Promise.allSettled(entries.map((e) => detectLauncherInstall(e, ids)));
    return checks.map((r) => (r.status === 'fulfilled' ? r.value : null));
}

// The install fields of a `list-launcher-catalog` row from the detection (`det`, null if it failed). For a dual-variant entry
// `nativeCmd` is the binary FOUND (the renderer adds the native variant with it), `nativeCmds` the full candidate list (to recognize
// the added launcher's variant); `manualPath` the user's path, `foundAppImage` an AppImage found in the usual folders instead —
// the UI shows where the program is.
/** @param {any} e @param {{ installed: any, nativeCmd: string|null } | null} det @param {string|null|undefined} manualPath */
function catalogInstallFields(e, det, manualPath) {
    const nativeCmds = nativeCmdsOf(e);
    const found = det ? det.nativeCmd : null;
    return {
        ...(nativeCmds.length ? { nativeCmd: found || nativeCmds[0], nativeCmds } : {}),
        installed: det ? det.installed : null,
        manualPath: manualPath || null,
        foundAppImage: found && found !== manualPath && path.isAbsolute(found) ? found : null,
    };
}

module.exports = {
    nativeCmdsOf, nativeArgsOf, readLauncherPaths, writeLauncherPath, isDualCatalogEntry, variantSpec, launcherVariantOf,
    pickLauncherVariant, planVariantRepairs, applyFlatpakRenames, appVariantsFromLaunchers, combineInstallState, commandExists, detectLauncherInstall,
    detectLauncherInstalls, catalogInstallFields,
};
