// Settings → Audio output subview + the live refresh of an audio-device list on screen (shared with the startup-output subview).

import { currentTag, tr } from '../../i18n/i18n.js';
import { gameHoldsScreen } from '../../state.js';
import { ignoreError, safeHtml, rawHtml } from '../../util.js';
import { createListSubview } from '../settings-list-subview.js';
import { SETTINGS_VIEWS, closeSettings, settingsView } from '../settings.js';

// The audio devices change while a list of them is on screen: the TV's HDMI sink only appears once the TV woke — seconds after a monitor
// switch / the CEC power-on, or when it is switched on with its own remote — and it was missing until the view was opened again. An open
// list asks again every SINK_REFRESH_MS and calls `onChange` only when the devices (or the default one) changed; it stops by itself once
// `settingsView` is no longer `viewId`. Background: docs/dev/renderer/settings.md#notable-sub-views
const SINK_REFRESH_MS = 2000;
let sinkRefreshTimer = null;

function sinkListKey(sinks) {
    return (sinks || []).map((s) => `${s.name}${s.isDefault ? ' *' : ''}`).join('\n');
}

function stopSinkRefresh() {
    if (sinkRefreshTimer) clearInterval(sinkRefreshTimer);
    sinkRefreshTimer = null;
}

export function startSinkRefresh(viewId, currentSinks, onChange) {
    stopSinkRefresh();
    sinkRefreshTimer = setInterval(() => {
        if (settingsView !== viewId) { stopSinkRefresh(); return; }
        if (document.hidden || gameHoldsScreen()) return; // a game in front (the launcher hidden or behind it) — nobody sees the list
        window.launcher.listAudioSinks().then((res) => {
            if (settingsView !== viewId || !res || !res.ok) return;
            const items = res.items || [];
            if (sinkListKey(items) !== sinkListKey(currentSinks())) onChange(items);
        }).catch(ignoreError);
    }, SINK_REFRESH_MS);
}

// ✕ = make it the default output and close the panel; the list follows the devices live (the focus stays on its sink).
const audioView = createListSubview({
    id: 'audio-sink',
    titleKey: 'sv.audioTitle',
    errorKey: 'sv.sinksFailed',
    load: () => window.launcher.listAudioSinks(),
    initialFocus: (sinks) => sinks.findIndex((s) => s.isDefault),
    keyOf: (sink) => sink.name,
    empty: 'sv.noSinks',
    rowHtml: (sink) => safeHtml`${sink.description}${rawHtml(sink.isDefault ? ` ${currentTag(tr('sv.active'))}` : '')}`,
    onSelect: (sink, ctx) => {
        if (!sink) return;
        window.launcher.setAudioSink(sink.name);
        closeSettings(ctx.gp);
    },
});

async function openAudioSinkView() {
    await audioView.open();
    const res = audioView.data();
    if (settingsView !== 'audio-sink' || !res || !res.ok) return; // left meanwhile / the query failed
    startSinkRefresh('audio-sink', () => audioView.rows(), (items) => audioView.setData({ ok: true, items }));
}

SETTINGS_VIEWS['audio-sink'] = { open: openAudioSinkView, handle: audioView.handle };
