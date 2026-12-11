// In-app flatpak installer overlay: ✕ on a not-installed catalog row of the Launchers subview, or on the "Install from Flathub" row of a
// missing launcher's launcher menu (renderer/home/card-menu.js) → `openLauncherInstall(entry, ownerStates, ownerKeys)`; "Install" →
// `install-flatpak` IPC, the % lines arrive on the `flatpak-install-progress` push (`liInstallProgress`/`liInstallDone`); success → main
// auto-adds + `launchers-changed` (an already added launcher: its variant repair + install recheck); a failure shows its reason
// (`errorKey`) with "Try again" / "Close".

import { BTN, edge, edgePressed } from './controller/controller-edge.js';
import { btnIcon } from './controller/controller-labels.js';
import { createOverlay } from './controller/overlay-lifecycle.js';
import { feedback } from './feedback.js';
import { tr } from './i18n/i18n.js';
import { showStatus } from './toast.js';
import { $, loadingBlock, rawHtml, safeHtml } from './util.js';

export let liEntry = null;          // { id, name, flathubId }
export let liState = 'confirm';     // 'confirm' | 'running' | 'done' | 'error'
export let liPct = 0;
let liError = '';            // flatpak's own line (shown under the reason)
/** @type {{ errorKey: string, params: Record<string, string> } | null} */
let liReason = null;
let liFocus = 0;             // 0 = Install / Try again, 1 = Cancel / Close
let liOwnerStates = null;    // the caller's edge states (syncEdge on close): a subview's *ButtonStates / the home screen's buttonStates
let liOwnerKeys = ['cross', 'cancel'];

// Lifecycle on the shared `createOverlay` (renderer/controller/overlay-lifecycle.js).
export const launcherInstall = createOverlay({
    elementId: 'launcherInstallOverlay',
    // The X that selected the row may STILL be held — every edge key is set to "pressed" so they only fire on release + a fresh press.
    // Without this the confirm screen "skips".
    enterStates: { cross: true, close: true, cancel: true, up: true, down: true },
    // The caller's button watching did not run while the installer was open.
    syncOnClose: () => ({ states: liOwnerStates, keys: liOwnerKeys }),
    onOpen: (entry, ownerStates, ownerKeys) => {
        liEntry = entry;
        liState = 'confirm';
        liPct = 0;
        liError = '';
        liReason = null;
        liFocus = 0;
        liOwnerStates = ownerStates || null;
        liOwnerKeys = ownerKeys || ['cross', 'cancel'];
        renderLauncherInstall();
    },
});

// `ownerKeys`: the caller's edge keys synced on close (the Launchers subview: ✕ / ○; the home screen: HOME_EDGE_KEYS).
/** @param {{ id: string, name: string, flathubId: string }} entry @param {object} [ownerStates] @param {string[]} [ownerKeys] */
export function openLauncherInstall(entry, ownerStates, ownerKeys) {
    if (!entry) return;
    launcherInstall.open(entry, ownerStates, ownerKeys);
}

function closeLauncherInstall(gp) { launcherInstall.close(gp); }

export function renderLauncherInstall() {
    $('launcherInstallTitle').textContent = tr('li.title', { name: liEntry ? liEntry.name : '' });
    const c = $('launcherInstallContent');
    if (liState === 'running') {
        // The flatpak progress push arrives often: the icon loader (wave animation) must not restart on every %, so after the first draw only the
        // bar/% is patched.
        let run = c.querySelector('.li-running');
        if (!run) {
            c.innerHTML = safeHtml`<div class="li-running">${rawHtml(loadingBlock('md', { immediate: true }))}`
                + safeHtml`<div class="li-status">${tr('li.installing')}</div>`
                + '<div class="li-bar"><div class="li-bar-fill"></div></div>'
                + '<div class="li-pct"></div></div>';
            run = c.querySelector('.li-running');
            $('launcherInstallHint').innerHTML = safeHtml`<span>${tr('li.pleaseWait')}</span>`;
        }
        const fill = /** @type {HTMLElement} */ (run.querySelector('.li-bar-fill'));
        fill.classList.toggle('li-bar-indeterminate', liPct <= 0);
        fill.style.width = `${Math.max(4, liPct)}%`;
        const pct = /** @type {HTMLElement} */ (run.querySelector('.li-pct'));
        pct.textContent = liPct > 0 ? `${liPct}%` : '';
        pct.hidden = liPct <= 0;
        return;
    }
    if (liState === 'done') {
        c.innerHTML = safeHtml`<div class="li-status">${tr('li.done')}</div>`;
        $('launcherInstallHint').innerHTML = safeHtml`<span>${rawHtml(btnIcon('confirm'))} / ${rawHtml(btnIcon('back'))} ${tr('hint.close')}</span>`;
        return;
    }
    if (liState === 'error') {
        // the reason in words; flatpak's own line under it, unless the reason already IS that line (`err.installFailed { error }`)
        const reason = liReason ? tr(liReason.errorKey, liReason.params) : liError;
        const detail = liError && liReason && liReason.errorKey !== 'err.installFailed' ? safeHtml`<div class="li-cmd">${liError}</div>` : '';
        c.innerHTML = safeHtml`<div class="li-status">${tr('li.failed')}</div><div class="settings-empty">${reason}</div>${rawHtml(detail)}`
            + liRows(tr('li.retry'), tr('li.close'));
    } else {
        // confirm
        c.innerHTML = safeHtml`<div class="li-status">${tr('li.confirm')}</div>`
            + safeHtml`<div class="li-cmd">flatpak install flathub ${liEntry ? liEntry.flathubId : ''}</div>`
            + liRows(tr('li.install'), tr('li.cancel'));
    }
    $('launcherInstallHint').innerHTML = safeHtml`
        <span>▲▼ ${tr('hint.nav')}</span>
        <span>${rawHtml(btnIcon('confirm'))} ${tr('hint.select')}</span>
        <span>${rawHtml(btnIcon('back'))} ${tr('hint.close')}</span>`;
}

/** The two choice rows (confirm: Install / Cancel; error: Try again / Close). @param {string} first @param {string} second */
function liRows(first, second) {
    return safeHtml`<div class="settings-item ${liFocus === 0 ? 'focused' : ''}"><span class="bt-name">${first}</span></div>`
        + safeHtml`<div class="settings-item ${liFocus === 1 ? 'focused' : ''}"><span class="bt-name">${second}</span></div>`;
}

// Called by renderer/ipc/home-pushes.js on the flatpak-install-progress / -done pushes.
export function liInstallProgress(data) {
    if (!launcherInstall.isOpen() || !liEntry || data.id !== liEntry.id) return;
    liPct = Math.max(liPct, Math.min(100, data.pct | 0));
    liState = 'running';
    renderLauncherInstall();
}
export function liInstallDone(data) {
    if (!launcherInstall.isOpen() || !liEntry || data.id !== liEntry.id) return;
    liState = data.ok ? 'done' : 'error';
    liError = data.ok ? '' : String(data.error || '').slice(0, 300);
    liReason = !data.ok && typeof data.errorKey === 'string' ? { errorKey: data.errorKey, params: data.params || {} } : null;
    liFocus = 0;
    if (data.ok) {
        liPct = 100; feedback('nav');
        showStatus(tr('li.doneToast', { name: liEntry.name.toUpperCase() }));
    } else {
        feedback('back');
        showStatus(tr('li.failedToast', { name: liEntry.name.toUpperCase() }), true);
    }
    renderLauncherInstall();
}

function startLauncherInstall() {
    liState = 'running';
    liPct = 0;
    liError = '';
    liReason = null;
    renderLauncherInstall();
    feedback('nav');
    showStatus(tr('li.startedToast', { name: liEntry.name.toUpperCase() }));
    window.launcher.installFlatpak({ id: liEntry.id });
}

export function handleLauncherInstallInput(gp) {
    if (liState === 'running') return; // main allows one install at a time
    if (liState === 'done') {
        edge(launcherInstall.states, 'close',
            edgePressed(gp, 'cross') || edgePressed(gp, 'cancel'),
            () => closeLauncherInstall(gp));
        return;
    }
    // confirm (Install / Cancel) and error (Try again / Close): 2 rows, the first one (re)starts the install
    edge(launcherInstall.states, 'up', gp.buttons[BTN.up]?.pressed, () => { liFocus = 0; renderLauncherInstall(); });
    edge(launcherInstall.states, 'down', gp.buttons[BTN.down]?.pressed, () => { liFocus = 1; renderLauncherInstall(); });
    edge(launcherInstall.states, 'cross', gp.buttons[BTN.cross]?.pressed, () => {
        if (liFocus === 1) closeLauncherInstall(gp);
        else startLauncherInstall();
    });
    edge(launcherInstall.states, 'cancel', edgePressed(gp, 'cancel'),
        () => closeLauncherInstall(gp));
}
