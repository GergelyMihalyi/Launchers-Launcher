'use strict';

// lib/scan/scan-lanes.js — each scan source runs in its lane's own pool: a ROM scan stuck on a sleeping NAS never queues the local
// sources (RetroArch playlists, the game details' databases).

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { createScanLanes } = require('../../lib/scan/scan-lanes.js');

class FakeChild extends EventEmitter {
    constructor() { super(); this.posted = []; }
    postMessage(msg) { this.posted.push(msg); }
    terminate() { this.terminated = true; }
}

test('a stuck ROM scan does not hold a local source; terminate() stops both lanes', async () => {
    const children = [];
    const lanes = createScanLanes({ startChild: () => { const c = new FakeChild(); children.push(c); return c; } });
    const stuck = lanes.scan('melonds', ['/nfs']);
    const local = lanes.scan('retroAll', ['/ra']);
    assert.equal(children.length, 2, 'one child per lane');
    const [romChild, localChild] = children;
    assert.deepEqual(romChild.posted.map((m) => m.source), ['melonds']);
    assert.deepEqual(localChild.posted.map((m) => m.source), ['retroAll']);
    localChild.emit('message', { id: localChild.posted[0].id, ok: true, result: ['ra'] });
    assert.deepEqual(await local, ['ra']);
    lanes.terminate();
    await assert.rejects(stuck, /scan pool stopped/);
    assert.equal(romChild.terminated, true);
    assert.equal(localChild.terminated, true);
});
