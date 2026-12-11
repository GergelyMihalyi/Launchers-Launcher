// @ts-check
'use strict';

// Entry point of the scan child process (forked by `lib/scan/scan-child.js`; `argv[2]` = the metadata cache folder, none = memory only).
// Message: `{ id, source, args }` → reply: `{ id, ok: true, result }` or `{ id, ok: false, error }`. Requests run one after another —
// the main process is free meanwhile. The parent gone (its IPC channel closed) → the child exits.
//
// Runs only as the forked entry — a plain `require` (e.g. test/contracts/require-smoke.test.js) is a no-op.

const { runScan } = require('./scan-sources.js');
const { enablePersistence } = require('./scan-meta-cache.js');

if (require.main === module && typeof process.send === 'function') {
    const send = process.send.bind(process);
    // Persisting the per-file metadata cache — the folder comes from `createScanPool({ persistDir })`; without it (tests) memory mode.
    enablePersistence(process.argv[2] || null);
    process.on('message', (msg) => {
        const { id, source, args } = /** @type {any} */ (msg) || {};
        try {
            send({ id, ok: true, result: runScan(source, args) });
        } catch (err) {
            send({ id, ok: false, error: (err && err.message) || String(err) });
        }
    });
    process.on('disconnect', () => process.exit(0));
}

module.exports = {};
