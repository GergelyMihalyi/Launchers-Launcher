// "What's new" panel after a self-update. The `renderer/main.js` init calls `maybeShowChangelog()`: if main returns `pending: true` (the
// `pendingChangelog` marker is set), shows a one-off panel from the latest CHANGELOG.md section. ✕/○/PS = close → `dismiss-changelog` (the
// marker is cleared).

import { BTN, edge, edgeRepeat, edgePressed } from './controller/controller-edge.js';
import { btnIcon } from './controller/controller-labels.js';
import { createOverlay } from './controller/overlay-lifecycle.js';
import { feedback } from './feedback.js';
import { tr } from './i18n/i18n.js';
import { HOME_EDGE_KEYS, buttonStates } from './state.js';
import { $, emptyState, safeHtml, rawHtml } from './util.js';

// Lifecycle on the shared `createOverlay` (renderer/controller/overlay-lifecycle.js). It opens by itself at startup (no opening button
// press) → empty entry state.
export const changelogPanel = createOverlay({
    elementId: 'changelogOverlay',
    syncOnClose: () => ({ states: buttonStates, keys: HOME_EDGE_KEYS }),
    onOpen: (data) => renderChangelog(data),
    onClose: () => window.launcher.dismissChangelog(),
});

export async function maybeShowChangelog() {
    let data;
    try {
        data = await window.launcher.getChangelog();
    } catch (err) {
        return;
    }
    if (!data || !data.pending) return;
    changelogPanel.open(data);
}

// The lines of the `## …` section: `### X` → subheader, `- item` → list row, any other non-empty line → plain paragraph. Markdown markers
// (`**`, `` ` ``) are simply stripped.
function stripMd(s) {
    return String(s).replace(/\*\*/g, '').replace(/\x60/g, '');
}

export function renderChangelog(data) {
    $('changelogTitle').textContent = data.heading
        ? tr('changelog.titleWith', { heading: data.heading })
        : tr('changelog.title');
    $('changelogHint').innerHTML = safeHtml`<span>${rawHtml(btnIcon('back'))} ${tr('hint.close')}</span>`;

    const rows = [];
    for (const raw of (data.lines || [])) {
        const line = raw.trim();
        if (!line) continue;
        if (line.startsWith('### ')) {
            rows.push(safeHtml`<div class="settings-subhead">${stripMd(line.slice(4))}</div>`);
        } else if (line.startsWith('- ') || line.startsWith('* ')) {
            rows.push(safeHtml`<div class="settings-item changelog-item">${stripMd(line.slice(2))}</div>`);
        } else {
            rows.push(safeHtml`<div class="changelog-para">${stripMd(line)}</div>`);
        }
    }
    $('changelogContent').innerHTML = rows.join('') || emptyState(tr('changelog.empty'));
}

export function closeChangelog(gp) { changelogPanel.close(gp); }

export function handleChangelogInput(gp) {
    // Any "confirm/back/home" button closes it (the panel is purely informational).
    edge(changelogPanel.states, 'close',
        edgePressed(gp, 'cross') || edgePressed(gp, 'cancel'),
        () => { feedback('back'); closeChangelog(gp); });
    // ▲▼ = scroll (with a long changelog the list exceeds the panel's max-height).
    const el = $('changelogContent');
    const page = () => Math.max(40, el.clientHeight * 0.8);
    // Held, it scrolls continuously (edgeRepeat).
    edgeRepeat(changelogPanel.states, 'up', gp.buttons[BTN.up]?.pressed, () => el.scrollBy(0, -page()));
    edgeRepeat(changelogPanel.states, 'down', gp.buttons[BTN.down]?.pressed, () => el.scrollBy(0, page()));
}
