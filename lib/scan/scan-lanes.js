// @ts-check
'use strict';

// The scan lanes: every source of lib/scan/scan-sources.js runs in its lane's own scan pool (own child process, own queue) — the
// ROM-folder walkers in `rom`, the sources reading only the machine's own files in `local` (`scanLane`) — so a scan stuck on a sleeping
// NAS never holds the RetroArch lists and the game details behind it. Background: docs/dev/infrastructure.md#scan-child-processes

const { scanLane } = require('./scan-sources.js');
const { createScanPool } = require('./scan-pool.js');

/** @param {Parameters<typeof createScanPool>[0]} [opts]  shared by both lanes' pools (`name` is the lane's) */
function createScanLanes(opts = {}) {
    const pools = { rom: createScanPool({ ...opts, name: 'rom' }), local: createScanPool({ ...opts, name: 'local' }) };
    return {
        /** @param {string} source @param {any[]} [args] */
        scan: (source, args = []) => pools[scanLane(source)].scan(source, args),
        terminate() {
            pools.rom.terminate();
            pools.local.terminate();
        },
    };
}

module.exports = { createScanLanes };
