'use strict';

// Every external-command parser against BROKEN versions of its recorded real outputs (test/fixtures/host-output/, the probes of
// tools/capture-host-output.js): truncated at random points, lines dropped / shuffled, CRLF, every line cut in half, printable junk,
// binary noise, another command's output — deterministic (a fixed seed per probe). A text parser never throws and always returns a
// list; empty output and pure junk parse to NOTHING, so `checkParsed` (lib/host-deps/format-drift.js) raises its "format changed?"
// alert instead of a junk list passing for valid. The JSON probes: invalid JSON is the caller's `JSON.parse` error (an async
// rejection there; the BlueZ parser takes the raw text and gives nothing for it); valid JSON of the wrong shape — kscreen-doctor's and
// BlueZ's parsers skip the broken entry, Mutter's state parser throws an Error by design (a half-read display state must not drive a
// layout change, lib/output/mutter-config.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PROBES, FIXTURE_DIR } = require('../../tools/capture-host-output.js');

const JSON_PROBES = new Set(['kscreen-doctor', 'mutter-state', 'bluez-objects']);
// Parsers whose captured `JSON.parse` / structure error IS the contract (see the header).
const THROWS_ON_SHAPE = new Set(['mutter-state']);

/** mulberry32: a small deterministic PRNG. @param {number} seed */
function rng(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** @param {string} id */
const seedOf = (id) => [...id].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);

/** @param {string} id */
function samplesOf(id) {
    const dir = path.join(FIXTURE_DIR, id);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => f.endsWith('.txt')).sort().map((f) => fs.readFileSync(path.join(dir, f), 'utf8'));
}

/** Printable junk with the separators the real formats use (space, tab, `:`, `=`, `#`). @param {() => number} r */
function junk(r, lines = 20) {
    const seps = [' ', '\t', ':', '=', ' #'];
    return Array.from({ length: lines }, () => Array.from({ length: 1 + Math.floor(r() * 6) }, () =>
        Array.from({ length: 1 + Math.floor(r() * 12) }, () => String.fromCharCode(33 + Math.floor(r() * 94))).join(''))
        .join(seps[Math.floor(r() * seps.length)])).join('\n');
}

/** Random bytes read as text. @param {() => number} r */
const binary = (r) => Buffer.from(Array.from({ length: 400 }, () => Math.floor(r() * 256))).toString('latin1');

/** The broken variants of one sample. @param {string} s @param {() => number} r */
function brokenVariants(s, r) {
    const lines = s.split('\n');
    const out = [];
    for (let i = 0; i < 40; i++) out.push(['truncated', s.slice(0, Math.floor(r() * s.length))]);
    for (let i = 0; i < 10; i++) out.push(['lines dropped', lines.filter(() => r() > 0.3).join('\n')]);
    for (let i = 0; i < 10; i++) out.push(['lines shuffled', [...lines].sort(() => r() - 0.5).join('\n')]);
    out.push(['CRLF', s.replace(/\n/g, '\r\n')]);
    out.push(['every line cut in half', lines.map((l) => l.slice(0, Math.ceil(l.length / 2))).join('\n')]);
    return out;
}

/** @param {(s: string) => any[]} parse @param {string} input */
function parseOutcome(parse, input) {
    try {
        return { items: parse(input) };
    } catch (err) {
        return { err };
    }
}

const allSamples = Object.fromEntries(PROBES.map((p) => [p.id, samplesOf(p.id)]));

for (const probe of PROBES.filter((p) => !JSON_PROBES.has(p.id))) {
    test(`${probe.id} — broken / junk / foreign output: never throws, always a list; empty and junk parse to nothing`, () => {
        const r = rng(seedOf(probe.id));
        const inputs = [];
        for (const s of allSamples[probe.id]) inputs.push(...brokenVariants(s, r));
        for (const [id, samples] of Object.entries(allSamples)) {
            if (id !== probe.id) for (const s of samples) inputs.push([`${id}'s output`, s]);
        }
        for (let i = 0; i < 5; i++) inputs.push(['binary noise', binary(r)]);
        for (const [what, input] of inputs) {
            const o = parseOutcome(probe.parse, input);
            assert.ok(!o.err, `${what}: threw ${o.err && o.err.message}`);
            assert.ok(Array.isArray(o.items), `${what}: not a list`);
        }
        for (const empty of ['', '\n', '  \n\t\n']) assert.deepEqual(probe.parse(empty), [], `empty output ${JSON.stringify(empty)}`);
        for (let i = 0; i < 10; i++) {
            const input = junk(r);
            assert.deepEqual(probe.parse(input), [], `junk parsed to items — checkParsed would stay silent on a changed format:\n${input}`);
        }
    });
}

/** Deletes one random key / array item or sets it to a value of the wrong type. @param {any} obj @param {() => number} r */
function mutateShape(obj, r) {
    const WRONG = [null, 0, -1, '', 'x', true, [], {}, [null], { a: 1 }, 1e9];
    const copy = JSON.parse(JSON.stringify(obj));
    /** @type {Array<Array<string|number>>} */
    const paths = [];
    (function walk(v, pre) {
        if (pre.length) paths.push(pre);
        if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k], [...pre, Array.isArray(v) ? Number(k) : k]);
    })(copy, []);
    const at = paths[Math.floor(r() * paths.length)];
    let parent = copy;
    for (const k of at.slice(0, -1)) parent = parent[k];
    const key = at[at.length - 1];
    if (r() < 0.4) {
        if (Array.isArray(parent)) parent.splice(Number(key), 1);
        else delete parent[key];
    } else {
        parent[key] = WRONG[Math.floor(r() * WRONG.length)];
    }
    return copy;
}

for (const probe of PROBES.filter((p) => JSON_PROBES.has(p.id))) {
    test(`${probe.id} — truncated JSON is the caller's parse error; a wrong shape ${THROWS_ON_SHAPE.has(probe.id)
        ? 'throws an Error (by design)' : 'is skipped, never thrown on'}`, () => {
        const r = rng(seedOf(probe.id));
        const samples = allSamples[probe.id];
        assert.ok(samples.length > 0, 'no recorded sample');
        for (const s of samples) {
            for (const [what, input] of brokenVariants(s, r)) {
                const o = parseOutcome(probe.parse, input);
                if (o.err) assert.ok(o.err instanceof Error, `${what}: threw a non-Error`);
                else assert.ok(Array.isArray(o.items), `${what}: not a list`);
            }
            const data = JSON.parse(s);
            const shapes = [...Array.from({ length: 300 }, () => mutateShape(data, r)), null, 0, '', 'x', [], {}, { outputs: 'x' }];
            for (const shape of shapes) {
                const o = parseOutcome(probe.parse, JSON.stringify(shape));
                if (THROWS_ON_SHAPE.has(probe.id)) {
                    if (o.err) assert.ok(o.err instanceof Error, 'threw a non-Error');
                    else assert.ok(Array.isArray(o.items), 'not a list');
                } else {
                    assert.ok(!o.err, `threw on ${JSON.stringify(shape).slice(0, 200)}: ${o.err && o.err.message}`);
                    assert.ok(Array.isArray(o.items), 'not a list');
                }
            }
        }
    });
}

test('the robustness run covers every probe that has a recorded sample', () => {
    const covered = PROBES.filter((p) => allSamples[p.id].length).map((p) => p.id);
    assert.ok(covered.length >= 10, `only ${covered.length} probes have samples`);
});
