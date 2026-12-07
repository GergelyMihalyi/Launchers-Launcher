// Settings → Log subview (read-only). Shows the last few hundred lines of `logFile` (`window.launcher.readLog()` → `read-log`,
// LOG_VIEW_MAX_LINES) - so on the kiosk machine you can see without a terminal why something did not start. X = manual refresh, the newest
// line is focused on entry. Levels (lib/log/log-lines.js): L2/R2 = filter (all → warnings + errors → errors only), errors/warnings
// highlighted; □ = save the whole log to a file in the home folder (for a bug report).

import { BTN, edge } from '../controller/controller-edge.js';
import { btnIcon } from '../controller/controller-labels.js';
import { feedback } from '../feedback.js';
import { tr } from '../i18n/i18n.js';
import { showStatus } from '../toast.js';
import { emptyState, esc } from '../util.js';
import { createListSubview } from './settings-list-subview.js';
import { SETTINGS_VIEWS } from './settings.js';

const LOG_FILTERS = ['all', 'warn', 'error'];
const LOG_FILTER_KEYS = { all: 'sv.logFilterAll', warn: 'sv.logFilterWarn', error: 'sv.logFilterError' };

export let logFilter = 'all';

// The lines passing the filter (`warn` = warnings AND errors). Pure — also accepts the old (all-string) response shape (`info`).
function filterLogItems(items, filter) {
    const list = (items || []).map((it) => (typeof it === 'string' ? { text: it, level: 'info' } : it));
    if (filter === 'error') return list.filter((it) => it.level === 'error');
    if (filter === 'warn') return list.filter((it) => it.level === 'error' || it.level === 'warn');
    return list;
}

// data: the `read-log` answer `{ ok, items }`. ✕ = refresh; every load focuses the newest line passing the filter (the end of the file).
export const logView = createListSubview({
    id: 'log',
    errorKey: 'sv.logFailed',
    hint: () => `
        <span>▲▼ ${esc(tr('hint.nav'))}</span>
        <span>L2 / R2 ${esc(tr('sv.logHintFilter'))}</span>
        <span>${btnIcon('alt')} ${esc(tr('sv.logHintExport'))}</span>
        <span>${btnIcon('confirm')} ${esc(tr('hint.refresh'))}</span>
        <span>${btnIcon('back')} ${esc(tr('hint.back'))}</span>`,
    onOpen: () => { logFilter = 'all'; },
    load: () => window.launcher.readLog(),
    rows: (res) => filterLogItems(res.items, logFilter),
    initialFocus: (rows) => rows.length - 1,
    head: (res, rows) => {
        const all = filterLogItems(res.items, 'all');
        const errors = all.filter((it) => it.level === 'error').length;
        return `<div class="settings-subhead">${esc(tr('sv.logFilterLine', {
            filter: tr(LOG_FILTER_KEYS[logFilter]), shown: rows.length, errors,
        }))}</div>`;
    },
    empty: (res) => emptyState(tr((res.items || []).length ? 'sv.logFilterEmpty' : 'sv.noLogEntries')),
    rowClass: (it) => `log-${it.level}`,
    rowHtml: (it) => esc(it.text),
    onSelect: (_row, ctx) => { ctx.reload(); },
    input: (gp, states, ctx) => {
        edge(states, 'filterPrev', gp.buttons[BTN.l2]?.pressed, () => cycleLogFilter(-1, ctx));
        edge(states, 'filterNext', gp.buttons[BTN.r2]?.pressed, () => cycleLogFilter(1, ctx));
        edge(states, 'export', gp.buttons[BTN.square]?.pressed, () => exportLogToFile());
    },
});

// L2/R2: the next filter; the focus goes to the newest line passing it. @param {number} d @param {{ setFocus: (i: number) => void }} ctx
function cycleLogFilter(d, ctx) {
    logFilter = LOG_FILTERS[(LOG_FILTERS.indexOf(logFilter) + d + LOG_FILTERS.length) % LOG_FILTERS.length];
    feedback('nav');
    ctx.setFocus(Infinity);
}

function exportLogToFile() {
    window.launcher.exportLog().then((res) => {
        if (res && res.ok) showStatus(tr('toast.logExported', { file: res.file }));
        else showStatus(tr('toast.logExportFailed'), true);
    }).catch(() => showStatus(tr('toast.logExportFailed'), true));
}

SETTINGS_VIEWS['log'] = { open: logView.open, handle: logView.handle };
