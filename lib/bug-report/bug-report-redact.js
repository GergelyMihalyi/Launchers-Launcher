// @ts-check
'use strict';

// Takes the personal data out of every text and value that goes into a bug-report package: the home folder → `~`, the user name in
// a path → `<user>`, the computer's name → `<host>`, MAC addresses → `<mac:xxxx>` (a short hash, so two lines about the same device
// still match), the names the user gave their devices → `<device-name>`, e-mail addresses → `<email>`. Pure.

const crypto = require('crypto');
const { escapeRegExp } = require('../parse.js');

// `AA:BB:CC:DD:EE:FF`, `aa-bb-…`, and BlueZ's object-path form `dev_AA_BB_CC_DD_EE_FF` — one separator throughout (`\2`).
const MAC_RE = /(?<![0-9A-Za-z])([0-9A-Fa-f]{2})([:_-])[0-9A-Fa-f]{2}(?:\2[0-9A-Fa-f]{2}){4}(?![0-9A-Za-z])/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
// Default host names of the distros (and the generic ones): not personal, and replacing them would hide the distro ("fedora-release").
const GENERIC_HOSTNAMES = new Set(['localhost', 'localhost.localdomain', 'fedora', 'ubuntu', 'debian', 'archlinux', 'nobara', 'bazzite', 'linux']);
// A shorter name would replace parts of ordinary words.
const MIN_NAME_LENGTH = 3;

/** @param {string} mac */
function macToken(mac) {
    const hex = mac.replace(/[^0-9A-Fa-f]/g, '').toUpperCase();
    return `<mac:${crypto.createHash('sha256').update(hex).digest('hex').slice(0, 4)}>`;
}

/**
 * @param {Object} o
 * @param {string} [o.home] the home folder (`os.homedir()`)
 * @param {string} [o.user] the user name (`os.userInfo().username`)
 * @param {string} [o.host] the computer's name (`os.hostname()`)
 * @param {string[]} [o.deviceNames] the names the user gave their devices (the `btDeviceNames` values)
 */
function createRedactor({ home = '', user = '', host = '', deviceNames = [] } = {}) {
    /** @type {Array<[RegExp, string | ((m: string) => string)]>} */
    const rules = [];
    // The home folder first: `/home/alice/x` → `~/x` (but `/home/alice2` stays — the next character must not continue the name).
    if (home && home !== '/') rules.push([new RegExp(`${escapeRegExp(home.replace(/\/+$/, ''))}(?![\\w.-])`, 'g'), '~']);
    // The user name as a path segment outside the home folder (`/run/media/alice/…`, `/var/mnt/alice`).
    if (user) rules.push([new RegExp(`(?<=/)${escapeRegExp(user)}(?=/|$|[^\\w.-])`, 'g'), '<user>']);
    if (host.length >= MIN_NAME_LENGTH && !GENERIC_HOSTNAMES.has(host.toLowerCase())) {
        rules.push([new RegExp(`(?<![\\w.-])${escapeRegExp(host)}(?![\\w-])`, 'gi'), '<host>']);
    }
    // Longest first, so a name containing another one goes whole.
    const names = [...new Set(deviceNames.filter((n) => typeof n === 'string' && n.trim().length >= MIN_NAME_LENGTH))]
        .sort((a, b) => b.length - a.length);
    for (const n of names) rules.push([new RegExp(escapeRegExp(n), 'g'), '<device-name>']);
    rules.push([MAC_RE, macToken]);
    rules.push([EMAIL_RE, '<email>']);

    /** @param {string} s @returns {string} */
    function text(s) {
        let out = String(s);
        for (const [re, to] of rules) out = out.replace(re, /** @type {any} */ (to));
        return out;
    }

    /**
     * A deep copy of a JSON value with every string (object keys too) redacted.
     * @param {any} v
     * @returns {any}
     */
    function value(v) {
        if (typeof v === 'string') return text(v);
        if (Array.isArray(v)) return v.map(value);
        if (v && typeof v === 'object') {
            /** @type {Record<string, any>} */
            const out = {};
            for (const [k, x] of Object.entries(v)) out[text(k)] = value(x);
            return out;
        }
        return v;
    }

    return { text, value };
}

module.exports = { createRedactor, macToken, GENERIC_HOSTNAMES };
