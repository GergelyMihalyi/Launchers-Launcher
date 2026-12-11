// Settings → Launchers: the native / flatpak variant picker of a catalog entry with `nativeCmd` whose BOTH variants are installed — when
// adding it (`mode: 'add'`) or on □ of the added launcher (`mode: 'switch'`). Drawn into the Launchers subview on its edge state
// (`launchersViewButtonStates`); the list itself: settings-launchers.js.

import { navList, stepIndex } from '../../controller/controller-edge.js';
import { currentTag, tr } from '../../i18n/i18n.js';
import { showStatus } from '../../toast.js';
import { $, safeHtml, rawHtml } from '../../util.js';
import { launchersViewButtonStates, renderLaunchersList } from './settings-launchers.js';
import { scrollSettingsFocusIntoView, setSubviewFrame } from '../settings-subview-kit.js';

// Native/flatpak variant picker — only opens if BOTH variants of a catalog entry with `nativeCmd` are installed (`installed === 'both'`):
// when adding (`mode: 'add'`), or on □ of an already added launcher (`mode: 'switch'`, switching the variant). Flatpak is the recommended
// one (first). null | { entry, focus, mode, current? }.
export let variantPick = null;

export function nativeLauncherEntry(entry) {
    return {
        id: entry.id, name: entry.name, hint: entry.hint || '', icon: entry.icon || '',
        cmd: entry.nativeCmd, args: Array.isArray(entry.nativeArgs) ? entry.nativeArgs.slice() : [],
        ...(isAccentColorLocal(entry.accent) ? { accent: entry.accent } : {}),
    };
}

// `isAccentColor` (hex validation) only lives in `lib/` — the renderer uses a minimal local mirror of it here (not critical data, best effort).
function isAccentColorLocal(v) {
    return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
}

// The order: 0 = flatpak (recommended), 1 = native. When switching, the focus starts on the OTHER variant.
const VARIANT_PICK_ORDER = ['flatpak', 'native'];

export function openVariantPick(entry, mode = 'add', current = null) {
    const focus = mode === 'switch' && current === 'flatpak' ? 1 : 0;
    variantPick = { entry, focus, mode, current };
    setSubviewFrame({ title: tr(mode === 'switch' ? 'sv.variantSwitchTitle' : 'sv.variantPickTitle'), hint: 'hint.select' });
    renderVariantPick();
}

function variantPickRows() {
    return [`${tr('sv.variantFlatpak')} ${tr('sv.variantRecommended')}`, tr('sv.variantNative')];
}

export function renderVariantPick() {
    const rows = variantPickRows();
    $('settingsContent').innerHTML = rows.map((label, i) => {
        const cur = variantPick.current === VARIANT_PICK_ORDER[i] ? ` ${currentTag(tr('sv.tagActive'))}` : '';
        return safeHtml`<div class="settings-item${i === variantPick.focus ? ' focused' : ''}"><span class="bt-name">${label}</span>${rawHtml(cur)}</div>`;
    }).join('');
    scrollSettingsFocusIntoView();
}

function closeVariantPick() {
    variantPick = null;
    setSubviewFrame({ title: tr('menu.launchers'), hint: 'hint.addRemove' });
    renderLaunchersList();
}

function commitVariantPick() {
    const { entry, focus, mode, current } = variantPick;
    const variant = VARIANT_PICK_ORDER[focus] || 'flatpak';
    if (mode === 'switch') {
        if (variant !== current) {
            window.launcher.setLauncherVariant({ id: entry.id, variant });
            showStatus(tr('sv.variantSwitched', {
                name: entry.name.toUpperCase(),
                variant: tr(variant === 'native' ? 'sv.tagVariantNative' : 'sv.tagVariantFlatpak'),
            }));
        }
    } else if (variant === 'native') {
        window.launcher.addLauncher(nativeLauncherEntry(entry));
        showStatus(tr('sv.customAdded', { name: entry.name.toUpperCase() }));
    } else {
        window.launcher.addLauncher(entry.id);
        showStatus(tr('sv.customAdded', { name: entry.name.toUpperCase() }));
    }
    closeVariantPick();
}

export function handleVariantPickInput(gp) {
    const count = variantPickRows().length;
    navList(gp, launchersViewButtonStates, {
        count,
        move: (d, repeated) => { variantPick.focus = stepIndex(variantPick.focus, d, count, repeated); renderVariantPick(); },
        onSelect: () => commitVariantPick(),
        onBack: () => closeVariantPick(),
    });
}
