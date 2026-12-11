// The setup wizard's launcher step (renderer/setup-wizard/setup-wizard.js): the catalog with ☑ per launcher, the native ↔ flatpak variant
// (□ when both are installed) and the path of a program already installed where the automatic search does not look (□ → folder browser) —
// next to the Flathub install of the "Done" step. Background: docs/dev/renderer/settings.md#setup-wizard

import { syncEdge } from '../controller/controller-edge.js';
import { btnGlyph } from '../controller/controller-labels.js';
import { feedback } from '../feedback.js';
import { tr } from '../i18n/i18n.js';
import { createLauncherPathFlow } from '../settings/launchers/settings-launcher-path.js';
import { ignoreError } from '../util.js';
import { setupWizard, wizChoices, wizData, wizFocus, wizNext } from './setup-wizard.js';
import { renderWizStep } from './wizard-render.js';

function wizLauncherChecked(id) {
    return wizData.addLaunchers.includes(id);
}
// Native/flatpak variant: only selectable (□) if BOTH variants are installed — flatpak (recommended) by default; with one variant main
// adds that one.
function wizLauncherVariant(id) {
    return wizData.launcherVariants[id] === 'native' ? 'native' : 'flatpak';
}
function toggleWizLauncherVariant(id) {
    wizData.launcherVariants = { ...wizData.launcherVariants, [id]: wizLauncherVariant(id) === 'native' ? 'flatpak' : 'native' };
}
// Manual folder: if the automatic search does not find the program, □ → folder browser (the shared settings-launcher-path.js flow, drawn
// into the wizard's own `#setup*` elements). `apply: false` — only saves it; `finish-setup` does the adding.
export let wizPathFlow = null;
function getWizPathFlow() {
    if (!wizPathFlow) {
        wizPathFlow = createLauncherPathFlow({
            viewId: 'wizard',
            ui: { content: 'setupContent', title: 'setupPanelTitle', hint: 'setupPanelHint' },
            isActive: () => setupWizard.isOpen(),
            scroll: () => {
                const f = document.querySelector('#setupContent .settings-item.focused');
                if (f) f.scrollIntoView({ block: 'nearest' });
            },
            apply: false,
            onDone: (entry) => { wizReloadCatalog(entry.id).catch(ignoreError); },
            onClose: (gp) => {
                if (gp) syncEdge(setupWizard.states, gp, ['cross', 'cancel', 'square']);
                renderWizStep();
            },
        });
    }
    return wizPathFlow;
}

// After saving the manual path: fresh detection, the launcher checked, and its NATIVE variant chosen — with the flatpak also
// installed the row is 'both' now, and the default (flatpak) would ignore the path just given.
export async function wizReloadCatalog(id) {
    const res = await window.launcher.listLauncherCatalog().catch(() => null);
    const catalog = res && res.ok ? res.items : null;
    if (!setupWizard.isOpen() || !catalog) return;
    const byId = new Map(catalog.map((c) => [c.id, c]));
    wizChoices.catalog = wizChoices.catalog.map((c) => byId.get(c.id) || c);
    if (!wizData.addLaunchers.includes(id)) wizData.addLaunchers = [...wizData.addLaunchers, id];
    wizData.launcherVariants = { ...wizData.launcherVariants, [id]: 'native' };
    setupWizard.states.cross = true; // the ✕ that triggered the save may still be held
    renderWizStep();
}

// The sub-line of a catalog row: the installation state (where, for a manual path / found AppImage), with both variants the chosen
// one; a not installed one says whether the "Done" step installs it. The focused row also names its □ action (`alt` = the □
// glyph, `altKey` = the row's □ action, see `wizLauncherAlt`). Test: test/setup-wizard/wizard-launchers.test.js.
/**
 * @param {any} c a `list-launcher-catalog` row
 * @param {{ checked?: boolean, variant?: string, altKey?: string|null, alt?: string }} [o]
 */
export function wizLauncherSub(c, { checked = false, variant = 'flatpak', altKey = null, alt = '' } = {}) {
    const parts = [];
    if (c.installed === false) {
        parts.push(tr('wizard.notInstalled'));
        if (checked && c.flathubId) parts.push(tr('wizard.installAtEnd'));
    } else if (c.manualPath && (c.installed === 'native' || c.installed === 'both')) {
        parts.push(tr('wizard.installedManual', { path: c.manualPath }));
    } else if (c.foundAppImage && (c.installed === 'native' || c.installed === 'both')) {
        parts.push(tr('wizard.installedAppImage', { path: c.foundAppImage }));
    } else if (c.installed === 'both') {
        parts.push(tr('wizard.installedBoth'));
    } else if (c.installed === 'native') {
        parts.push(tr('wizard.installedNative'));
    } else if (c.installed) {
        parts.push(tr('wizard.installed'));
    }
    if (c.installed === 'both') parts.push(tr(variant === 'native' ? 'wizard.variantNative' : 'wizard.variantFlatpak'));
    if (altKey === 'wizard.hintSetPath' && c.installed === false) parts.push(tr('wizard.altHavePath', { alt }));
    return parts.join(' · ');
}

// The row's □ action: both variants → switch; a program with a native variant → its path (not installed: "I have it elsewhere";
// installed: another binary). An already added launcher: in Settings → Launchers.
/** @param {any} c @returns {null | { altKey: string, run: () => void }} */
export function wizLauncherAlt(c) {
    if (c.active) return null;
    if (c.installed === 'both') {
        return { altKey: 'wizard.hintVariant', run: () => { toggleWizLauncherVariant(c.id); feedback('nav'); renderWizStep(); } };
    }
    if (c.nativeCmd) {
        return { altKey: 'wizard.hintSetPath', run: () => { feedback('nav'); getWizPathFlow().open(c); } };
    }
    return null;
}
function toggleWizLauncher(id) {
    if (wizData.addLaunchers.includes(id)) {
        wizData.addLaunchers = wizData.addLaunchers.filter((x) => x !== id);
    } else {
        wizData.addLaunchers = [...wizData.addLaunchers, id];
    }
}

/** The launcher step's rows: multi-select (✕ = toggle, does not advance), the closing "Next" row advances. */
export function wizLauncherRows() {
    return [
        ...wizChoices.catalog.map((c, i) => {
            const alt = wizLauncherAlt(c);
            return {
                label: c.name,
                sub: wizLauncherSub(c, {
                    checked: wizLauncherChecked(c.id), variant: wizLauncherVariant(c.id),
                    altKey: i === wizFocus && alt ? alt.altKey : null, alt: btnGlyph('alt'),
                }),
                check: wizLauncherChecked(c.id),
                onSelect: () => { toggleWizLauncher(c.id); feedback('nav'); renderWizStep(); },
                ...(alt ? { altKey: alt.altKey, onAlt: alt.run } : {}),
            };
        }),
        { label: tr('wizard.next'), onSelect: () => wizNext() },
    ];
}
