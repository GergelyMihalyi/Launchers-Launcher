'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSingleFlight } = require('../lib/single-flight.js');

test('createSingleFlight: a second call of a running key gets the same promise, the job runs once', async () => {
    const flights = createSingleFlight();
    let runs = 0;
    /** @type {(v: string) => void} */
    let finish = () => {};
    const job = () => { runs++; return new Promise((r) => { finish = r; }); };
    const a = flights.run('k', job);
    const b = flights.run('k', job);
    assert.equal(a, b);
    assert.equal(runs, 1);
    assert.equal(flights.has('k'), true);
    finish('done');
    assert.equal(await a, 'done');
    assert.equal(flights.has('k'), false);
});

test('createSingleFlight: other keys run on their own, a settled key runs again', async () => {
    const flights = createSingleFlight();
    let runs = 0;
    const job = async () => ++runs;
    const [x, y] = await Promise.all([flights.run('a', job), flights.run('b', job)]);
    assert.deepEqual([x, y].sort(), [1, 2]);
    assert.equal(await flights.run('a', job), 3);
});

test('createSingleFlight: a rejected job frees the key and rejects every waiter', async () => {
    const flights = createSingleFlight();
    const job = async () => { throw new Error('boom'); };
    const a = flights.run('k', job);
    const b = flights.run('k', job);
    await assert.rejects(a, /boom/);
    await assert.rejects(b, /boom/);
    assert.equal(flights.has('k'), false);
});
