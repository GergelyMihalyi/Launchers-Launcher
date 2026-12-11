// The live PREVIEW of the MangoHud overlay in Settings → Games → Performance overlay: a small 16:9 "TV picture" with a mock overlay in the
// chosen corner, size and background, drawing the resolved layout (`get-mangohud-status` / `set-mangohud-settings` `layout` — main is the
// one source of which elements show). Sample values, MangoHud's own default colours. Pure HTML (`safeHtml`); the CSS is
// styles/09-mangohud-preview.css. Background: docs/dev/mangohud.md#settings-view

import { tr } from '../../i18n/i18n.js';
import { rawHtml, safeHtml } from '../../util.js';

/** The sample values of the preview (a 60 fps console game on a mid-range PC). */
const MANGOHUD_SAMPLE = {
    fps: '60', cpu: '23%', cpuTemp: '55°C', gpu: '41%', gpuTemp: '62°C', gpuClock: '2450 MHz', gpuPower: '210 W',
    gpuFan: '1800 RPM', vram: '6.2 GiB', ram: '9.8 GiB', time: '21:30',
};

/** The frametime graph's sample line (y in 0..10, flat with two spikes). */
const MANGOHUD_GRAPH_POINTS = '0,6 8,6 16,5 24,6 32,6 40,2 48,6 56,6 64,6 72,5 80,6 88,3 96,6 104,6 112,6 120,6';

/**
 * The overlay rows of a layout: `[{ cls, label, values: [] }]` (`cls` = MangoHud's colour of the row). In MangoHud's own order:
 * time, GPU, CPU, VRAM, RAM, FPS, frametime graph. Pure.
 * @param {{ fpsOnly: boolean, elements: string[] }} layout
 */
export function mangohudPreviewRows(layout) {
    const on = new Set(layout.elements || []);
    const v = MANGOHUD_SAMPLE;
    if (layout.fpsOnly) return [{ cls: 'fps', label: '', values: [v.fps] }];
    const rows = [];
    if (on.has('time')) rows.push({ cls: 'time', label: '', values: [v.time] });
    if (on.has('gpu')) {
        rows.push({ cls: 'gpu', label: 'GPU', values: [v.gpu, ...['gpuTemp', 'gpuClock', 'gpuPower', 'gpuFan'].filter((k) => on.has(k)).map((k) => v[k])] });
    }
    if (on.has('cpu')) rows.push({ cls: 'cpu', label: 'CPU', values: [v.cpu, ...(on.has('cpuTemp') ? [v.cpuTemp] : [])] });
    if (on.has('vram')) rows.push({ cls: 'vram', label: 'VRAM', values: [v.vram] });
    if (on.has('ram')) rows.push({ cls: 'ram', label: 'RAM', values: [v.ram] });
    if (on.has('fps')) rows.push({ cls: 'fps', label: 'FPS', values: [v.fps] });
    if (on.has('frametime')) rows.push({ cls: 'graph', label: '', values: [] });
    return rows;
}

/**
 * The preview's HTML. Pure (`t` = `tr`, overridable for tests).
 * @param {{ fpsOnly: boolean, horizontal: boolean, elements: string[], position: string, size: string, background: string }|null} layout
 * @param {boolean} enabled the global default — off draws the overlay dimmed
 */
export function mangohudPreviewHtml(layout, enabled, t = tr) {
    if (!layout) return '';
    const rows = mangohudPreviewRows(layout).map((r) => {
        if (r.cls === 'graph') {
            return safeHtml`<div class="mh-row mh-graph"><svg viewBox="0 0 120 10" preserveAspectRatio="none" aria-hidden="true"><polyline points="${MANGOHUD_GRAPH_POINTS}"/></svg></div>`;
        }
        const label = r.label ? rawHtml(safeHtml`<span class="mh-label">${r.label}</span>`) : '';
        const values = r.values.map((x) => safeHtml`<span class="mh-value">${x}</span>`).join('');
        return safeHtml`<div class="mh-row mh-${r.cls}">${label}${rawHtml(values)}</div>`;
    }).join('');
    const cls = ['mh-hud', `mh-pos-${layout.position}`, `mh-size-${layout.size}`, `mh-bg-${layout.background}`];
    if (layout.horizontal) cls.push('mh-horizontal');
    if (layout.fpsOnly) cls.push('mh-fps-only');
    return safeHtml`<div class="mh-preview${enabled ? '' : ' mh-off'}" aria-hidden="true"><div class="mh-screen"><span class="mh-game">${t('sv.mangohudPreviewGame')}</span>`
        + safeHtml`<div class="${cls.join(' ')}">${rawHtml(rows)}</div></div>`
        + safeHtml`<div class="mh-caption">${t(enabled ? 'sv.mangohudPreview' : 'sv.mangohudPreviewOff')}</div></div>`;
}
