// @ts-check
'use strict';

// Startup timeline: a few timestamps from process start (`performance.now()` in the Node main process =
// ms since process start — Electron boot and the `require`s included). Always recorded (cheap); main writes
// a `[startup] …` log line from it and the Diagnostics subview's "Last start" section shows it over the
// `get-startup-timeline` IPC. Goal: optimizations are measurable, a regression (slower start) shows in the log.

const { performance } = require('perf_hooks');

// The known milestones (in log/Diagnostics order): appReady, windowCreated (hidden), outputsApplied, windowShown (the reveal after the
// outputs, lib/startup/window-reveal.js), rendererLoaded (`did-finish-load`, typically AFTER launchersRendered), launchersRendered
// (`startup-mark` IPC), warmupDone (Games cache warmup). An unknown name is not recorded.
const MARKS = ['appReady', 'windowCreated', 'outputsApplied', 'windowShown', 'rendererLoaded', 'launchersRendered', 'warmupDone'];

/** @param {{ now?: () => number }} [opts] */
function createStartupTimeline({ now = () => performance.now() } = {}) {
    /** @type {Map<string, number>} */
    const marks = new Map();
    /** @type {Array<(name: string) => void>} */
    const listeners = [];

    // Only a known, not yet recorded milestone is recorded (a renderer reload must not overwrite it). The `onMark` listeners hear EVERY
    // report of a known one, a repeated one too — a reloaded renderer reports `launchersRendered` again (lib/startup/renderer-start-check.js).
    function mark(name) {
        if (!MARKS.includes(name)) return false;
        const first = !marks.has(name);
        if (first) marks.set(name, Math.round(now()));
        for (const fn of listeners) fn(name);
        return first;
    }

    function list() {
        return [...marks].map(([name, ms]) => ({ name, ms })).sort((a, b) => a.ms - b.ms);
    }

    /** @param {(name: string) => void} fn */
    function onMark(fn) {
        listeners.push(fn);
    }

    return { mark, list, onMark, has: (name) => marks.has(name) };
}

// Pure: the log line — `[startup] appReady 180ms · outputsApplied 640ms · …`.
function formatTimeline(items) {
    return `[startup] ${items.map((m) => `${m.name} ${m.ms}ms`).join(' · ')}`;
}

module.exports = { createStartupTimeline, formatTimeline, MARKS };
