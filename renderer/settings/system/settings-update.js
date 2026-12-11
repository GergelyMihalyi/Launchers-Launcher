// Settings → Update subview (`system` group). On entry `check-update` (git fetch + status/rev-list at the repo root) → state; ✕ = update
// (`git pull --ff-only` + relaunch), ONLY if there is a new commit AND the working tree is clean.

import { navList } from '../../controller/controller-edge.js';
import { btnGlyph, btnIcon } from '../../controller/controller-labels.js';
import { tr } from '../../i18n/i18n.js';
import { $, esc, ignoreError, loadingBlock, safeHtml, rawHtml } from '../../util.js';
import { scrollSettingsFocusIntoView, setSubviewFrame } from '../settings-subview-kit.js';
import { SETTINGS_VIEWS, backToSettingsMenu, settingsView } from '../settings.js';

export let updateStatus = null;
/** @param {typeof updateStatus} v */
export function setUpdateStatus(v) { updateStatus = v; }
let updateButtonStates = {};
export let updateInProgress = false;
/** @param {typeof updateInProgress} v */
export function setUpdateInProgress(v) { updateInProgress = v; }
// Dependency hygiene: `npm outdated` + `npm audit` — informational only, requested in the background AFTER the update state (network-bound,
// may take seconds). `null` = in progress.
export let depHealth = null;

async function openUpdateView() {
    setSubviewFrame({ title: tr('menu.update'), skeleton: true });
    $('settingsPanelHint').innerHTML = safeHtml`
        <span>${rawHtml(btnIcon('confirm'))} ${tr('hint.update')}</span>
        <span>${rawHtml(btnIcon('back'))} ${tr('hint.back')}</span>
    `;
    // Entered from the menu with ✕ — while it is held, it must not start an update immediately.
    updateButtonStates = { cross: true };
    updateInProgress = false;
    depHealth = null;
    updateStatus = null; // the previous visit's "available" must not start an update while the fresh check runs (up to 25 s)
    updateStatus = await window.launcher.checkUpdate().catch(() => ({ state: 'error' }));
    if (settingsView !== 'update') return; // left meanwhile
    renderUpdateView();
    window.launcher.checkDependencies().catch(() => ({ ok: false })).then((res) => {
        if (settingsView !== 'update') return;
        depHealth = res || { ok: false }; // stored during an update too: a failed one redraws the view (`update-failed`)
        if (!updateInProgress) renderUpdateView();
    }).catch(ignoreError);
}

// HTML of the "Dependencies" section (pure apart from `tr`/`esc`). `h === null` → in progress.
function depHealthHtml(h) {
    let body;
    if (!h) {
        body = esc(tr('sv.depChecking'));
    } else if (!h.ok) {
        body = esc(tr('sv.depUnavailable'));
    } else {
        const lines = [];
        if (h.outdated) {
            if (!h.outdated.length) lines.push(esc(tr('sv.depUpToDate')));
            else {
                const shown = h.outdated.slice(0, 5).map((p) => `${p.name} ${p.current || '?'} → ${p.latest || '?'}${p.major ? ` (${tr('sv.depMajor')})` : ''}`);
                lines.push(esc(tr('sv.depOutdated', { n: h.outdated.length, list: shown.join(', ') })));
            }
        }
        if (h.audit) {
            lines.push(h.audit.total
                ? safeHtml`<span class="tag-warn">${tr('sv.depVulns', { n: h.audit.total, critical: h.audit.critical, high: h.audit.high })}</span>`
                : esc(tr('sv.depNoVulns')));
        }
        body = lines.join('<br>');
    }
    return safeHtml`<div class="settings-subhead">${tr('sv.depTitle')}</div>`
        + safeHtml`<div class="settings-empty">${rawHtml(body)}<br><span class="bt-disamb">${tr('sv.depNote')}</span></div>`;
}

export function renderUpdateView() {
    const s = updateStatus || { state: 'error' };
    const confirm = btnGlyph('confirm');
    const branchNote = s.branch && s.branch !== 'main'
        ? safeHtml`<br><br><span class="bt-disamb">${tr('sv.updateBranchNote', { branch: s.branch })}</span>` : '';
    let body;
    switch (s.state) {
        case 'up-to-date':
            body = safeHtml`${tr('sv.updateUpToDate')}${rawHtml(branchNote)}`;
            break;
        case 'available':
            body = esc(tr('sv.updateAvailable', { n: s.ahead }))
                + (s.needsNpmInstall ? safeHtml`<br><br>${tr('sv.updateNpmNote')}` : '')
                + safeHtml`<br><br>${tr('sv.updateConfirmNote', { confirm })}${rawHtml(branchNote)}`;
            break;
        case 'dirty':
            body = esc(tr('sv.updateDirty', { n: s.dirtyFiles || '?' }))
                + safeHtml`<br><br>${tr('sv.updateDirtyNote')}`;
            break;
        case 'diverged':
            body = esc(tr('sv.updateDiverged', { n: s.ahead, local: s.local })) + safeHtml`<br><br>${tr('sv.updateDivergedNote')}`;
            break;
        case 'offline':
            body = esc(tr('sv.updateOffline'));
            break;
        case 'no-upstream':
            body = esc(tr('sv.updateNoUpstream', { branch: s.branch || '?' }))
                + safeHtml`<br><br>${tr('sv.updateNoUpstreamNote')}`;
            break;
        default:
            body = safeHtml`${tr('sv.updateCheckFailed')}${rawHtml(s.message ? safeHtml`: ${s.message}` : '')}.`;
    }
    $('settingsContent').innerHTML = safeHtml`<div class="settings-empty">${rawHtml(body)}</div>${rawHtml(depHealthHtml(depHealth))}`;
    scrollSettingsFocusIntoView();
}

// The "update in progress" screen — called by the initial ✕ press AND the later `apply-update-progress` push (npm install phase).
export function renderUpdateProgress(phase) {
    const key = phase === 'npm-install' ? 'sv.updateInstalling' : 'sv.updateInProgress';
    // May take minutes (npm install) — the icon loader shows that the launcher is alive.
    $('settingsContent').innerHTML = loadingBlock('lg', { immediate: true })
        + safeHtml`<div class="settings-empty">${tr(key)}</div>`;
}

function handleUpdateInput(gp) {
    navList(gp, updateButtonStates, {
        count: 0, // no list — only ✕ (update) / ○ (back)
        move: () => {},
        onSelect: () => {
            if (updateInProgress) return;
            if (!updateStatus || updateStatus.state !== 'available') return;
            updateInProgress = true;
            renderUpdateProgress('pull');
            window.launcher.applyUpdate();
        },
        onBack: () => { if (!updateInProgress) backToSettingsMenu(gp); },
    });
}

SETTINGS_VIEWS['update'] = { open: openUpdateView, handle: handleUpdateInput };
