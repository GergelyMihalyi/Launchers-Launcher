// Settings → Launchers → "Launcher updates" subview: the background update of the added launchers/emulators (lib/update/app-updates.js —
// flatpak + the RPCS3 AppImage). Row 1 = automatic update on/off (`appAutoUpdate` pref), row 2 = "Update now"; below them the result of the
// last run per launcher. The `app-updates-changed` push redraws it, and after an AUTOMATIC run that updated something it toasts
// (renderer/ipc/settings-pushes.js).

import { formatClock, formatDate } from '../../format.js';
import { currentTag, tr } from '../../i18n/i18n.js';
import { showStatus } from '../../toast.js';
import { loadingBlock, rawHtml, safeHtml } from '../../util.js';
import { createListSubview } from '../settings-list-subview.js';
import { SETTINGS_VIEWS } from '../settings.js';

const APP_UPDATE_STATUS_KEYS = {
    updated: 'sv.appUpdUpdated', 'up-to-date': 'sv.appUpdUpToDate', skipped: 'sv.appUpdSkipped', failed: 'sv.appUpdFailed',
};
const APP_UPDATE_REASON_KEYS = {
    running: 'sv.appUpdReasonRunning', 'not-appimage': 'sv.appUpdReasonNotAppImage', 'not-writable': 'sv.appUpdReasonNotWritable',
    'not-found': 'sv.appUpdReasonNotFound', offline: 'sv.appUpdReasonOffline',
};

// One result line (pure apart from `tr`/`safeHtml`).
function appUpdateItemHtml(it) {
    const status = tr(APP_UPDATE_STATUS_KEYS[it.status] || 'sv.appUpdFailed');
    let detail = '';
    if (it.status === 'updated') detail = `${it.from || '?'} → ${it.to || '?'}`;
    else if (it.status === 'up-to-date') detail = it.to || '';
    else if (it.reason) detail = APP_UPDATE_REASON_KEYS[it.reason] ? tr(APP_UPDATE_REASON_KEYS[it.reason]) : it.reason;
    const cls = it.status === 'failed' ? 'tag-warn' : '';
    const detailHtml = detail ? safeHtml` <span class="bt-disamb">${detail}</span>` : '';
    return safeHtml`<div class="settings-item"><span class="bt-name">${it.name || it.id}</span> <span class="${cls}">${status}</span>${rawHtml(detailHtml)}</div>`;
}

// The result of the last run (below the two rows). @param {{ running: boolean, cancelled?: boolean, lastRunAt: any, items: any[] }} s
function appUpdatesLastRunHtml(s) {
    if (s.running) return loadingBlock('md', { immediate: true });
    if (!s.lastRunAt) return safeHtml`<div class="settings-empty">${tr(s.cancelled ? 'sv.appUpdCancelled' : 'sv.appUpdNever')}</div>`;
    const d = new Date(s.lastRunAt);
    const items = s.items.length ? s.items.map(appUpdateItemHtml).join('') : safeHtml`<div class="settings-empty">${tr('sv.appUpdNothing')}</div>`;
    return safeHtml`<div class="settings-subhead">${tr('sv.appUpdLast', { when: `${formatDate(d)} ${formatClock(d)}` })}</div>` + items;
}

// data: the `get-app-updates` state { enabled, running, cancelled, lastRunAt, items } (also replaced by the `app-updates-changed` push).
// Row 1 = automatic update on/off, row 2 = "Update now".
const appUpdatesView = createListSubview({
    id: 'app-updates',
    load: async () => (await window.launcher.getAppUpdates().catch(() => null)) || { enabled: true, running: false, lastRunAt: null, items: [] },
    rows: () => ['auto', 'now'],
    rowHtml: (row, _i, _rows, s) => (row === 'auto'
        ? safeHtml`<span class="bt-name">${tr('sv.appUpdAuto')}</span> ${rawHtml(currentTag(tr(s.enabled ? 'sv.appUpdAutoOn' : 'sv.appUpdAutoOff')))}`
        : safeHtml`<span class="bt-name">${tr(s.running ? 'sv.appUpdRunning' : 'sv.appUpdNow')}</span>`),
    head: () => safeHtml`<div class="settings-subhead">${tr('sv.appUpdHint')}</div>`,
    foot: (s) => appUpdatesLastRunHtml(s),
    onSelect: (row, ctx) => {
        const s = ctx.data;
        if (row === 'auto') {
            window.launcher.setPref('appAutoUpdate', !s.enabled);
        } else if (row === 'now' && !s.running) {
            s.running = true; // the push confirms it (or refuses: a game is running → no push, the next open shows the truth)
            window.launcher.runAppUpdates();
            ctx.render();
        }
    },
});

// The `appAutoUpdate` pref push (renderer/ipc/pref-pushes.js `PREF_PUSH`): toast + redraw.
export function onAppAutoUpdatePref(value, ok) {
    showStatus(tr(!ok ? 'toast.appAutoUpdateFailed' : value ? 'toast.appAutoUpdateOn' : 'toast.appAutoUpdateOff'), !ok);
    const s = appUpdatesView.data();
    if (s) s.enabled = value !== false;
    appUpdatesView.render();
}

// The `app-updates-changed` push (renderer/ipc/settings-pushes.js): redraw; after an automatic run that updated something, a toast with the names.
export function onAppUpdatesChanged(s) {
    if (!s) return;
    appUpdatesView.setData(s);
    if (!s.justFinished) return;
    const updated = (s.items || []).filter((it) => it.status === 'updated').map((it) => it.name || it.id);
    if (updated.length) showStatus(tr('toast.appUpdatesDone', { list: updated.join(', ') }), false, { ms: 6000 });
    else if (s.manual) showStatus(tr('toast.appUpdatesNone'));
}

SETTINGS_VIEWS['app-updates'] = { open: appUpdatesView.open, handle: appUpdatesView.handle };
