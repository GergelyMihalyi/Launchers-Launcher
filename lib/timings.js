// @ts-check
'use strict';

// The main process's TIMEOUTS and background scheduling delays in ONE place (ms): the one module the code requires — the values live
// by domain in lib/timings/ (tune there on a slower machine). Guarded by `test/contracts/timings.test.js`: no literal `timeout:` /
// `withTimeout(…, <number>)` in lib/, no module requires a lib/timings/ file directly, no name in two domain files, and the
// renderer-side pairs are longer than the main-side ones. NOT here: cache lifetimes, the safe-mode counter, poller intervals and the
// renderer's UI-feel constants. Background: docs/dev/infrastructure.md#timeouts

module.exports = {
    ...require('./timings/launch-timings.js'),
    ...require('./timings/exec-timings.js'),
    ...require('./timings/download-timings.js'),
    ...require('./timings/output-timings.js'),
    ...require('./timings/background-timings.js'),
    ...require('./timings/ipc-timings.js'),
};
