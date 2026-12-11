// @ts-check
'use strict';

// The pure side of the Wi-Fi picker (lib/network/wifi.js runs nmcli): the parsers of nmcli's terse / detail output, the error helpers
// (⚠️ `redact` / `nmcliErrorLine` keep the password out of every log line — an `execFile` error's `err.message` carries it RAW), the
// SSID mark of the log lines and the SSID / password validators. Background: docs/dev/devices.md#wi-fi-nmcli

// Splits a terse (`nmcli -t`) line into fields, honoring the escapes (`\:` / `\\`).
function splitTerse(line) {
    const out = [];
    let cur = '';
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '\\' && i + 1 < line.length) { cur += line[++i]; continue; }
        if (ch === ':') { out.push(cur); cur = ''; continue; }
        cur += ch;
    }
    out.push(cur);
    return out;
}

const isEnterprise = (security) => /802\.1X/i.test(security || '');
const isSecured = (security) => !!security && security !== '--';

// `nmcli -t -f ACTIVE,SSID,SIGNAL,SECURITY dev wifi list` → one row per network. Hidden (empty SSID) APs are skipped; several APs with the
// same SSID (mesh / 2.4+5 GHz) are ONE row: the active one wins, otherwise the stronger signal. Order: active first, then by signal
// strength descending.
/** @returns {{ ssid: string, signal: number, active: boolean, security: string, secured: boolean, enterprise: boolean }[]} */
function parseWifiList(stdout) {
    const bySsid = new Map();
    for (const line of String(stdout || '').split('\n')) {
        if (!line.trim()) continue;
        const [active, ssid, signal, security = ''] = splitTerse(line);
        // ACTIVE is yes/no and SIGNAL a number (LC_ALL=C.UTF-8) — anything else is not a network line (junk / a changed format: then
        // nothing parses and `checkParsed` raises the alert, test/tools/host-output-robustness.test.js)
        if (!ssid || (active !== 'yes' && active !== 'no') || !/^\d+$/.test(signal || '')) continue;
        const sec = security.trim();
        const net = {
            ssid,
            signal: Math.max(0, Math.min(100, parseInt(signal, 10) || 0)),
            active: active === 'yes',
            security: isSecured(sec) ? sec : '',
            secured: isSecured(sec),
            enterprise: isEnterprise(sec),
        };
        const prev = bySsid.get(ssid);
        if (!prev) { bySsid.set(ssid, net); continue; }
        if (net.active && !prev.active) bySsid.set(ssid, net);
        else if (net.active === prev.active && net.signal > prev.signal) bySsid.set(ssid, net);
    }
    return [...bySsid.values()].sort((a, b) =>
        (Number(b.active) - Number(a.active)) || (b.signal - a.signal) || a.ssid.localeCompare(b.ssid));
}

// `nmcli -t -f UUID,TYPE con show [--active]` → the UUIDs of the Wi-Fi profiles.
function parseWifiUuids(stdout) {
    return String(stdout || '').split('\n')
        .map(splitTerse)
        .filter(([uuid, type]) => uuid && type === '802-11-wireless')
        .map(([uuid]) => uuid);
}

// `nmcli -t -f connection.uuid,802-11-wireless.ssid con show <uuid…>` (several profiles, separated by empty lines) → Map<ssid, uuid[]>.
// The detail view's values are NOT escaped: everything after the first `:` is the value.
function parseSavedSsids(stdout) {
    const map = new Map();
    let uuid = null;
    for (const line of String(stdout || '').split('\n')) {
        const i = line.indexOf(':');
        if (i < 0) continue;
        const key = line.slice(0, i);
        const val = line.slice(i + 1);
        if (key === 'connection.uuid') uuid = val;
        else if (key === '802-11-wireless.ssid' && uuid && val) {
            if (!map.has(val)) map.set(val, []);
            map.get(val).push(uuid);
            uuid = null;
        }
    }
    return map;
}

// Every occurrence of `secret` in a text masked with asterisks (a safeguard before logging).
function redact(text, secret) {
    const s = String(text || '');
    return secret ? s.split(secret).join('***') : s;
}

// The first meaningful line of a failed `nmcli` call's stderr, without the password.
function nmcliErrorLine(err, secret) {
    const lines = String((err && err.stderr) || '').split('\n').map((l) => l.trim()).filter(Boolean);
    return redact(lines[0] || (err && err.killed ? 'timeout' : 'unknown error'), secret);
}

// A network's name in a log line: `ssid="<name>"` (JSON-quoted). Every Wi-Fi log line names its network this way, so the bug report
// finds the names and hides every occurrence of them (lib/bug-report/bug-report-redact.js).
function ssidTag(ssid) {
    return `ssid=${JSON.stringify(String(ssid ?? '?'))}`;
}

const SSID_TAG_RE = /\bssid=("(?:[^"\\\n]|\\.)*")/g;
// The connect lines of logs written before the mark (2026-12-08) — the old success line was Hungarian.
const LEGACY_SSID_RES = [/Wi-Fi connect: (.+?)(?: \(with password\))?$/gm, /Wi-Fi csatlakozva: (.+)$/gm];

// The network names a log text mentions (the marks + the legacy connect lines). Never throws.
function loggedSsids(text) {
    const s = String(text || '');
    const out = new Set();
    for (const m of s.matchAll(SSID_TAG_RE)) {
        try {
            const name = JSON.parse(m[1]);
            if (name && name !== '?') out.add(name);
        } catch (err) { /* a cut line */ }
    }
    for (const re of LEGACY_SSID_RES) for (const m of s.matchAll(re)) if (!m[1].startsWith('ssid=')) out.add(m[1]);
    return [...out];
}

// Error → i18n key suffix (renderer: `sv.wifiErr.<key>`).
function classifyConnectError(err) {
    if (err && err.killed) return 'timeout';
    const text = String((err && err.stderr) || '');
    if (/secrets were required|psk: property is invalid|invalid passphrase|password/i.test(text)) return 'badPassword';
    if (/no network with SSID/i.test(text)) return 'notFound';
    if (/not authorized|insufficient privileges|permission denied/i.test(text)) return 'denied';
    return 'failed';
}

// WPA-PSK: 8–63 printable ASCII, or exactly 64 hex digits. `null` = no password.
function validPassword(pwd) {
    if (pwd == null) return true;
    if (typeof pwd !== 'string') return false;
    if (/^[0-9a-fA-F]{64}$/.test(pwd)) return true;
    return pwd.length >= 8 && pwd.length <= 63 && /^[\x20-\x7e]+$/.test(pwd);
}

function validSsid(ssid) {
    return typeof ssid === 'string' && ssid.length > 0 && Buffer.byteLength(ssid) <= 32 && !/[\n\r\0]/.test(ssid);
}

module.exports = {
    splitTerse, parseWifiList, parseWifiUuids, parseSavedSsids,
    redact, nmcliErrorLine, ssidTag, loggedSsids, classifyConnectError, validPassword, validSsid,
};
