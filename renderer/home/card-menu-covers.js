// The RetroArch launcher menu's "Download missing covers" page (card-menu.js, page 'covers'): the systems with their missing boxarts, what
// the libretro-thumbnails listing has of them + the size (estimated one system after the other), ✕ starts a system / every system or stops
// the background download (lib/games/retroarch-cover-bulk.js), whose state arrives on `retroarch-covers-state`
// (renderer/ipc/home-pushes.js). Background: docs/dev/launchers/retroarch.md#download-every-missing-cover

import { navList, stepIndex } from '../controller/controller-edge.js';
import { formatBytes } from '../format.js';
import { tr } from '../i18n/i18n.js';
import { showStatus } from '../toast.js';
import { $, emptyState, ignoreError, loadingBlock, safeHtml } from '../util.js';
import { cardMenu, cardMenuBackToRoot, cardMenuFocus, cardMenuPage, renderCardMenu, setCardMenuFocus, setCardMenuPage } from './card-menu.js';

// `null` = never opened; otherwise { loading, failed, downloadOn, items: [{ system, games, missing, est }] } — `est`: undefined (not asked
// yet) | 'loading' | the `estimate-retroarch-covers` answer ({ known, missing, available, bytes }).
export let retroCovers = null;
// The job state (`{ current, queue, finished }`) of the last push / plan answer.
let retroCoversJob = { current: null, queue: [], finished: null };
// The `finished.seq` already toasted (the plan answer marks the old ones seen without a toast).
let retroCoversSeenSeq = 0;
// Generation of the page's plan request — an older answer / estimate chain stops.
export let retroCoversGen = 0;
/** @param {typeof retroCoversGen} v */
export function setRetroCoversGen(v) { retroCoversGen = v; }

function retroCoversJobActive() {
    return !!(retroCoversJob.current || retroCoversJob.queue.length);
}

function retroCoversPageOpen() {
    return cardMenu.isOpen() && cardMenuPage === 'covers';
}

export function openRetroCoversPage() {
    setCardMenuPage('covers');
    setCardMenuFocus(0);
    retroCovers = { loading: true, failed: false, downloadOn: true, items: [] };
    renderCardMenu();
    const gen = ++retroCoversGen;
    window.launcher.getRetroarchCoverPlan().then((res) => {
        if (gen !== retroCoversGen || !retroCovers) return;
        retroCovers.loading = false;
        retroCovers.failed = !(res && res.ok);
        retroCovers.downloadOn = !(res && res.downloadOn === false);
        retroCovers.items = res && res.ok ? res.items.map((it) => ({ ...it, est: undefined })) : [];
        if (res && res.job) onRetroCoversState(res.job, { quiet: true });
        if (retroCoversPageOpen()) renderCardMenu();
        estimateNextRetroCovers(gen);
    }).catch(ignoreError);
}

// One estimate at a time (each may fetch a listing from GitHub), in list order, only while the page is open.
function estimateNextRetroCovers(gen) {
    if (gen !== retroCoversGen || !retroCovers || !retroCovers.downloadOn || !retroCoversPageOpen()) return;
    const it = retroCovers.items.find((x) => x.missing && x.est === undefined);
    if (!it) return;
    it.est = 'loading';
    window.launcher.estimateRetroarchCovers(it.system).then((res) => {
        it.est = res && res.ok ? res : { known: false };
        if (res && res.ok) it.missing = res.missing;
        if (gen !== retroCoversGen) return;
        if (retroCoversPageOpen()) renderCardMenu();
        estimateNextRetroCovers(gen);
    }).catch(ignoreError);
}

// The push of the job (and the plan answer's copy): redraw, and one toast per finished system run.
export function onRetroCoversState(state, { quiet = false } = {}) {
    retroCoversJob = {
        current: (state && state.current) || null,
        queue: (state && Array.isArray(state.queue)) ? state.queue : [],
        finished: (state && state.finished) || null,
    };
    const f = retroCoversJob.finished;
    if (f && f.seq > retroCoversSeenSeq) {
        retroCoversSeenSeq = f.seq;
        if (!quiet) toastRetroCoversFinished(f);
        const it = retroCovers && retroCovers.items.find((x) => x.system === f.system);
        if (it && f.got) { it.missing = Math.max(0, it.missing - f.got); it.est = undefined; } // asked again (local, the listing is cached)
    }
    if (retroCoversPageOpen()) {
        renderCardMenu();
        estimateNextRetroCovers(retroCoversGen);
    }
}

function toastRetroCoversFinished(f) {
    const key = { done: 'toast.retroCoversDone', cancelled: 'toast.retroCoversCancelled', noListing: 'toast.retroCoversNoListing' }[f.outcome]
        || 'toast.retroCoversFailed';
    showStatus(tr(key, { system: f.system, got: f.got }), f.outcome === 'noListing' || f.outcome === 'failed');
}

export function retroCoversRows() {
    const c = retroCovers;
    if (!c || c.loading || c.failed || !c.downloadOn) return [];
    const top = retroCoversJobActive() ? [{ id: 'cancel' }] : (c.items.some((x) => x.missing) ? [{ id: 'all' }] : []);
    return [...top, ...c.items.map((it) => ({ id: 'system', it }))];
}

// The second line of a system row: the running / queued state, else the missing count + the estimate.
function retroCoverDetail(it) {
    const cur = retroCoversJob.current;
    if (cur && cur.system === it.system) {
        return cur.total ? tr('card.coversRunning', { done: cur.done, total: cur.total }) : tr('card.coversPreparing');
    }
    if (retroCoversJob.queue.includes(it.system)) return tr('card.coversQueued');
    if (!it.missing) return tr('card.coversAllThere');
    const e = it.est;
    if (!e || e === 'loading') return tr('card.coversMissing', { n: it.missing });
    if (!e.known) return tr('card.coversNoListing', { n: it.missing });
    return tr('card.coversEstimate', { n: it.missing, available: e.available, size: formatBytes(e.bytes) });
}

export function renderRetroCoversPage() {
    const c = retroCovers;
    const rows = retroCoversRows();
    if (cardMenuFocus >= rows.length) setCardMenuFocus(Math.max(0, rows.length - 1));
    let html = safeHtml`<div class="settings-subhead card-covers-intro">${tr('card.coversIntro')}</div>`;
    if (!c || c.loading) html += loadingBlock('sm');
    else if (c.failed) html += emptyState(tr('card.coversFailed'));
    else if (!c.downloadOn) html += emptyState(tr('card.coversOff'), tr('card.coversOffHint'));
    else if (!c.items.length) html += emptyState(tr('card.coversNone'));
    html += rows.map((r, i) => {
        const cls = `settings-item card-covers-row${i === cardMenuFocus ? ' focused' : ''}`;
        if (r.id !== 'system') return safeHtml`<div class="${cls}"><span class="bt-name">${tr(r.id === 'all' ? 'card.coversAll' : 'card.coversCancel')}</span></div>`;
        return safeHtml`<div class="${cls}"><span class="bt-name">${r.it.system}</span><span class="bt-disamb">${retroCoverDetail(r.it)}</span></div>`;
    }).join('');
    $('cardMenuContent').innerHTML = html; // renderCardMenu scrolls the focused row into view
}

export function selectRetroCoversRow(row) {
    if (!row) return;
    if (row.id === 'cancel') {
        window.launcher.cancelRetroarchCovers();
        return;
    }
    if (row.id === 'all') {
        window.launcher.startRetroarchCovers(null);
        showStatus(tr('toast.retroCoversStartedAll'));
        return;
    }
    const it = row.it;
    const cur = retroCoversJob.current;
    if ((cur && cur.system === it.system) || retroCoversJob.queue.includes(it.system)) return;
    if (!it.missing || (it.est && it.est !== 'loading' && it.est.known && !it.est.available)) {
        showStatus(tr('toast.retroCoversNothing'));
        return;
    }
    window.launcher.startRetroarchCovers(it.system);
    showStatus(tr(retroCoversJobActive() ? 'toast.retroCoversQueued' : 'toast.retroCoversStarted', { system: it.system }));
}

export function handleRetroCoversInput(gp) {
    const rows = retroCoversRows();
    navList(gp, cardMenu.states, {
        count: rows.length,
        move: (d, repeated) => { setCardMenuFocus(stepIndex(cardMenuFocus, d, rows.length, repeated)); renderCardMenu(); },
        onSelect: () => selectRetroCoversRow(rows[cardMenuFocus]),
        onBack: () => { retroCoversGen += 1; cardMenuBackToRoot('retroCovers'); },
    });
}
