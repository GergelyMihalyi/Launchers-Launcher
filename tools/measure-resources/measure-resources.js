#!/usr/bin/env node
'use strict';

// The resource measurement's command line: finds the running launcher's Electron main process, samples its process tree from /proc over
// a window and prints CPU % per process, PSS, GPU memory, the CPU of its reaped child processes and any orphaned Electron helpers.
// Read-only, needs no GUI, the same user as the launcher.
//
//   npm run measure-resources -- [--pid <n>] [--seconds <n>] [--threads] [--json]
//
// Background: docs/dev/testing.md#measuring-the-live-launchers-resource-use

const { execFileSync } = require('child_process');
const { performance } = require('perf_hooks');
const { readSnapshot, readThreads, readPss, readGpuMemory, findAppMains } = require('./proc-snapshot.js');
const { collectTree, findOrphanHelpers, isElectronHelper, processLabel, electronMainApp } = require('./process-tree.js');
const { buildReport, formatReport } = require('./resource-report.js');
const { name: PACKAGE_NAME } = require('../../package.json');

const DEFAULT_SECONDS = 10;
const MAX_SECONDS = 3600;
// `getconf CLK_TCK` answers at once; the fallback is Linux's USER_HZ on every common architecture.
const GETCONF_TIMEOUT_MS = 2000;
const DEFAULT_CLK_TCK = 100;

const USAGE = `Measures a running Launchers Launcher from /proc (read-only, the same user, no GUI needed): CPU % of one core per
Electron process over a window, PSS memory, GPU memory, the CPU of the external commands it ran, orphaned Electron helpers.

  npm run measure-resources -- [options]

  --pid <n>        the Electron main process to measure (default: the one running this project — its own
                   node_modules Electron with a launchers-launcher app folder, wherever that folder is)
  --seconds <n>    the sampling window in seconds (default ${DEFAULT_SECONDS}, at most ${MAX_SECONDS})
  --threads        list the busiest threads of every process
  --json           machine-readable output
  --proc <dir>     read another /proc (the tests' fixture)
  --help

Start the launcher with \`bash bin/start.sh\`, not \`npm start\` (npm would stay as an extra parent process).
A launched game is a child of the main process: it is listed as excluded, not measured.`;

/** @param {string[]} argv */
function parseArgs(argv) {
    const opts = { pid: 0, seconds: DEFAULT_SECONDS, threads: false, json: false, proc: '/proc', help: false };
    for (let i = 0; i < argv.length; i++) {
        const [flag, inline] = argv[i].startsWith('--') && argv[i].includes('=') ? argv[i].split(/=(.*)/s) : [argv[i], undefined];
        if (flag === '--threads') { opts.threads = true; continue; }
        if (flag === '--json') { opts.json = true; continue; }
        if (flag === '--help' || flag === '-h') { opts.help = true; continue; }
        if (!['--pid', '--seconds', '--proc'].includes(flag)) throw new Error(`Unknown option: ${argv[i]}`);
        const value = inline !== undefined ? inline : argv[++i];
        if (!value) throw new Error(`${flag} needs a value`);
        if (flag === '--proc') { opts.proc = value; continue; }
        const n = Number(value);
        if (flag === '--pid') {
            if (!Number.isInteger(n) || n <= 0) throw new Error(`--pid needs a process id, not ${value}`);
            opts.pid = n;
        } else {
            if (!Number.isFinite(n) || n <= 0 || n > MAX_SECONDS) throw new Error(`--seconds needs a number between 0 and ${MAX_SECONDS}, not ${value}`);
            opts.seconds = n;
        }
    }
    return opts;
}

function readClkTck() {
    try {
        const n = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8', timeout: GETCONF_TIMEOUT_MS }).trim());
        return Number.isInteger(n) && n > 0 ? n : DEFAULT_CLK_TCK;
    } catch {
        return DEFAULT_CLK_TCK;
    }
}

/** The main process to measure, or an error text. @param {ReturnType<typeof parseArgs>} opts @param {Map<number, any>} procs */
function pickMain(opts, procs) {
    if (opts.pid) {
        const p = procs.get(opts.pid);
        if (!p) return { error: `No process ${opts.pid}.` };
        if (isElectronHelper(p.argv)) return { error: `${opts.pid} is an Electron ${processLabel(p.argv)} process — give its main process (--pid).` };
        const app = electronMainApp(p.argv);
        return { pid: opts.pid, electron: app ? app.electron : null, appDir: app ? app.appArg : null };
    }
    const found = findAppMains(procs, opts.proc, PACKAGE_NAME);
    if (!found.length) return { error: 'No running Launchers Launcher found (an Electron main process with a launchers-launcher app). Start it with `bash bin/start.sh`, or give --pid.' };
    if (found.length > 1) return { error: `More than one running instance — pick one with --pid:\n${found.map((f) => `  ${f.pid}  ${f.appDir}`).join('\n')}` };
    return found[0];
}

/**
 * @param {string[]} argv
 * @param {{ sleep?: (ms: number) => Promise<void>, clkTck?: () => number, now?: () => number,
 *   out?: (s: string) => void, err?: (s: string) => void }} [deps] (tests)
 */
async function main(argv, deps = {}) {
    const {
        sleep = (ms) => new Promise((r) => setTimeout(r, ms)), clkTck = readClkTck, now = () => performance.now(),
        out = (s) => console.log(s), err = (s) => console.error(s),
    } = deps;
    let opts;
    try {
        opts = parseArgs(argv);
    } catch (e) {
        err(`${e.message}\n\n${USAGE}`);
        return 2;
    }
    if (opts.help) { out(USAGE); return 0; }

    const t0 = now();
    const before = readSnapshot(opts.proc);
    const target = pickMain(opts, before);
    if (target.error) { err(target.error); return 1; }
    const mainPid = target.pid;
    const threadsBefore = opts.threads ? readThreads(opts.proc, collectTree(before, mainPid).included.map((p) => p.pid)) : undefined;
    if (!opts.json) err(`Sampling PID ${mainPid} for ${opts.seconds} s…`);
    await sleep(opts.seconds * 1000);

    const t1 = now();
    const after = readSnapshot(opts.proc);
    if (!after.has(mainPid)) { err(`The process ${mainPid} exited during the window.`); return 1; }
    const included = collectTree(after, mainPid).included;
    const pids = [...included.map((p) => p.pid), ...findOrphanHelpers(after).map((o) => o.pid)];
    const gpu = new Map(included.filter((p) => processLabel(p.argv) === 'gpu-process').map((p) => [p.pid, readGpuMemory(opts.proc, p.pid)]));
    const report = buildReport({
        before, after, mainPid, seconds: Math.max(0.001, (t1 - t0) / 1000), clkTck: clkTck(),
        pssKb: readPss(opts.proc, pids), gpu,
        threadsBefore, threadsAfter: opts.threads ? readThreads(opts.proc, included.map((p) => p.pid)) : undefined,
        app: { electron: target.electron, appDir: target.appDir },
    });
    out(opts.json ? JSON.stringify(report, null, 2) : formatReport(report));
    return 0;
}

if (require.main === module) {
    main(process.argv.slice(2)).then(
        (code) => { process.exitCode = code; },
        (e) => { console.error(e && e.stack ? e.stack : e); process.exitCode = 1; },
    );
}

module.exports = { parseArgs, main, USAGE };
