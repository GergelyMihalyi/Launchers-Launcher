// @ts-check
'use strict';

// The bug-report package (Settings → System → Diagnostics, first row): one zip in the home folder with a README, the diagnostics,
// the filtered config (lib/bug-report/bug-report-config.js) and the tails of the logs — every text through the redactor
// (lib/bug-report/bug-report-redact.js) — to attach to a GitHub issue.

const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { stampOf } = require('../log/log-lines.js');
const { createRedactor } = require('./bug-report-redact.js');
const { reportConfig } = require('./bug-report-config.js');
const { buildZip } = require('./bug-report-zip.js');

const FORMAT = 'launchers-launcher-bug-report';
const FORMAT_VERSION = 1;
// The last this-many bytes of each log go in (the main log rotates at 2 MB; the watcher log is not rotated at all).
const REPORT_LOG_MAX_BYTES = 2 * 1024 * 1024;
const ISSUE_URL = 'https://github.com/GergelyMihalyi/Launchers-Launcher/issues/new?template=bug_report.yml';

/**
 * The end of a text file: at most `maxBytes`, starting at a whole line, with a note when the start was cut. Missing file → `null`.
 * @param {string} file @param {number} [maxBytes]
 * @returns {Promise<string|null>}
 */
async function readTail(file, maxBytes = REPORT_LOG_MAX_BYTES) {
    let fh;
    try {
        fh = await fsp.open(file, 'r');
    } catch {
        return null;
    }
    try {
        const { size } = await fh.stat();
        const len = Math.min(size, maxBytes);
        const buf = Buffer.alloc(len);
        const { bytesRead } = await fh.read(buf, 0, len, size - len);
        const text = buf.subarray(0, bytesRead).toString('utf8');
        if (len === size) return text;
        return `[… the first ${Math.round((size - len) / 1024)} KB of this log were left out]\n${text.slice(text.indexOf('\n') + 1)}`;
    } catch {
        return null;
    } finally {
        await fh.close();
    }
}

/** `PRETTY_NAME` of an `/etc/os-release` text (else `NAME VERSION_ID`). Pure. @param {string} text */
function osPrettyName(text) {
    /** @type {Record<string, string>} */
    const kv = {};
    for (const line of String(text || '').split('\n')) {
        const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
        if (m) kv[m[1]] = m[2].replace(/^(["'])(.*)\1$/, '$2');
    }
    return kv.PRETTY_NAME || [kv.NAME, kv.VERSION_ID].filter(Boolean).join(' ') || null;
}

/** The machine, as far as it matters for a bug (from `os` + the session env). @param {{ osRelease?: string, env?: NodeJS.ProcessEnv }} [o] */
function systemInfo({ osRelease = '', env = process.env } = {}) {
    const cpus = os.cpus();
    return {
        os: osPrettyName(osRelease),
        kernel: os.release(),
        arch: process.arch,
        desktop: env.XDG_CURRENT_DESKTOP || null,
        session: env.XDG_SESSION_TYPE || null,
        lang: env.LANG || null,
        cpu: cpus.length ? `${cpus[0].model.trim()} × ${cpus.length}` : null,
        memoryGb: Math.round(os.totalmem() / 2 ** 30),
    };
}

/** The user, the home folder and the host the redactor hides. @returns {{ home: string, user: string, host: string }} */
function localIdentity() {
    let user = '';
    try { user = os.userInfo().username; } catch { /* no passwd entry */ }
    return { home: os.homedir(), user, host: os.hostname() };
}

function readmeText({ version, createdAt }) {
    return [
        'Launchers Launcher — bug report package',
        `Version ${version || '?'}, created ${createdAt}`,
        '',
        'What is inside',
        '  diagnostics.json  the version, the system, the last start, the system commands, displays, audio, Bluetooth,',
        '                    the launcher catalog and the ROM folder access (Settings → System → Diagnostics)',
        '  config.json       the settings: "values" in full, "counts" only as a number of entries (game lists, per-game',
        '                    settings), "omitted" only by name',
        '  logs/             the end of the launcher log (and the previous one), the watcher and the Bluetooth trigger log',
        '',
        'What was taken out',
        '  your home folder → ~, your user name in other paths → <user>, the computer name → <host>,',
        '  Bluetooth / MAC addresses → <mac:…>, the names you gave your devices → <device-name>, e-mail addresses → <email>',
        '',
        'Please look through it before you attach it: the logs can still name games, Wi-Fi networks and folders outside your home folder.',
        `Attach it to a new issue: ${ISSUE_URL}`,
        '',
    ].join('\n');
}

/**
 * Writes the package. Never throws.
 * @param {Object} o
 * @param {string} o.logFile the main log (its rotated `.1` goes in too)
 * @param {string[]} [o.extraLogs] the watcher / BT-trigger logs
 * @param {Record<string, any>} o.config the whole config object
 * @param {Record<string, any>} o.diagnostics `{ app, startupTimeline, selftest, devices }`
 * @param {string} [o.destDir] default: the home folder
 * @param {Date} [o.now]
 * @param {string} [o.osRelease] the text of `/etc/os-release` (default: read)
 * @param {{ home: string, user: string, host: string }} [o.identity] what to hide (default: this machine's)
 * @returns {Promise<{ ok: true, file: string, bytes: number } | { ok: false, error: string }>}
 */
async function writeBugReport({ logFile, extraLogs = [], config, diagnostics, destDir = os.homedir(), now = new Date(), osRelease, identity }) {
    try {
        const deviceNames = Object.values((config && config.btDeviceNames) || {}).filter((n) => typeof n === 'string');
        const redact = createRedactor({ ...(identity || localIdentity()), deviceNames });
        const release = osRelease != null ? osRelease : ((await fsp.readFile('/etc/os-release', 'utf8').catch(() => '')));
        const createdAt = now.toISOString();
        const version = diagnostics && diagnostics.app && diagnostics.app.version;
        const json = (v) => `${JSON.stringify(redact.value(v), null, 2)}\n`;

        const entries = [
            { name: 'README.txt', data: readmeText({ version, createdAt }) },
            { name: 'diagnostics.json', data: json({ format: FORMAT, formatVersion: FORMAT_VERSION, createdAt, system: systemInfo({ osRelease: release }), ...diagnostics }) },
            { name: 'config.json', data: json(reportConfig(config)) },
        ];
        for (const f of [`${logFile}.1`, logFile, ...extraLogs]) {
            const text = await readTail(f);
            if (text != null) entries.push({ name: `logs/${path.basename(f)}`, data: redact.text(text) });
        }
        const zip = await buildZip(entries, { now });
        const file = path.join(destDir, `${FORMAT}-${stampOf(now)}.zip`);
        await fsp.writeFile(file, zip, { mode: 0o600 });
        return { ok: true, file, bytes: zip.length };
    } catch (err) {
        return { ok: false, error: err && err.message ? err.message : String(err) };
    }
}

module.exports = { writeBugReport, readTail, osPrettyName, systemInfo, REPORT_LOG_MAX_BYTES };
