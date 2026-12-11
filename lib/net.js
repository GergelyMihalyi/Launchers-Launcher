// @ts-check
'use strict';

// Minimal file downloader on the built-in `http`/`https` (zero dependencies) — for cover downloads.
// Best effort: EVERY error (404 / timeout / network / write) returns `false`, never throws. The write is
// atomic (temp file + rename, `lib/fs-atomic.js`). Every download is reported to the observer set by
// `setDownloadObserver` (the top bar's download chips, lib/downloads/download-activity.js) — it never breaks a download.

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { URL } = require('url');
const { DOWNLOAD_TIMEOUT_MS } = require('./timings.js');

const DEFAULT_TIMEOUT_MS = DOWNLOAD_TIMEOUT_MS; // lib/timings.js
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_REDIRECTS = 3;

// downloadFileDetailed(url, destPath, opts) -> Promise<{ ok, status }>
// `status` = the last HTTP status (after redirects), `0` = no HTTP response (network / timeout / invalid
// URL / write error). The negative cover cache uses it to tell a PERMANENT miss (404/410) from a transient
// error (see lib/launchers/shared/cover-miss-cache.js).
// `opts.signal` (optional `AbortSignal`): abort → the request is destroyed, the temp file removed, `{ ok: false, status: 0 }`.
// `opts.headers` (optional): extra request headers, kept across redirects — e.g. the `User-Agent` the GitHub API demands (403 without).
// `timeoutMs` is an IDLE limit of the socket that is armed BEFORE the connection (the request option, not `req.setTimeout`, which
// only arms after the TCP connect — a hanging DNS lookup / an unanswered SYN waited ~2 min instead): no byte for that long → `false`.
// `opts.onProgress(received, total)` (optional): after every chunk; `total` = the `Content-Length`, `0` when the server sends none.
function downloadFileDetailed(url, destPath, opts = {}) {
    let watch = null;
    try {
        watch = observer ? observer(url, destPath) : null;
    } catch {
        watch = null;
    }
    const own = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    /** @type {((received: number, total: number) => void) | null} */
    const onBytes = watch || own ? (received, total) => {
        try {
            if (watch) watch.progress(received, total);
            if (own) own(received, total);
        } catch { /* a progress callback never breaks the download */ }
    } : null;
    return fetchTo(url, destPath, opts, onBytes).then((res) => {
        try {
            if (watch) watch.end(res.ok);
        } catch { /* ignore */ }
        return res;
    });
}

/** @type {((url: string, dest: string) => ({ progress: (received: number, total: number) => void, end: (ok: boolean) => void } | null)) | null} */
let observer = null;
/** @param {typeof observer} fn */
function setDownloadObserver(fn) {
    observer = typeof fn === 'function' ? fn : null;
}

/**
 * May a download go on at `to` after a redirect from `from`: only http(s), and never from https down to plain http (the body of a
 * cover / an emulator release would then come unencrypted, open to a swap on the way).
 * @param {URL} from @param {URL} to
 */
function redirectAllowed(from, to) {
    if (to.protocol !== 'https:' && to.protocol !== 'http:') return false;
    return !(from.protocol === 'https:' && to.protocol === 'http:');
}

// Per-process counter of the temp names: two downloads to the same target in the same millisecond do not share a temp file.
let tmpSeq = 0;

/**
 * A redirect's target as a URL string, or null: no redirect left, a broken `Location`, or one `redirectAllowed` refuses.
 * @param {string} location @param {URL} from @param {number} redirectsLeft
 */
function redirectTarget(location, from, redirectsLeft) {
    if (redirectsLeft <= 0) return null;
    try {
        const to = new URL(location, from);
        return redirectAllowed(from, to) ? to.toString() : null;
    } catch (err) {
        return null;
    }
}

/**
 * Streams a 200 response's body into a temp file beside `destPath`, renamed over it once complete → `done(true)`. A failed / aborted
 * body (over `maxBytes`, a stream error, the signal) removes the temp file after the stream closed and only THEN calls `done(false)`
 * — no temp file is left when the download settles. Returns that abort (a request error must go through it too), or null when the
 * temp file could not even be opened (`done(false)` already called).
 * @param {import('http').IncomingMessage} res @param {import('http').ClientRequest} req @param {string} destPath
 * @param {{ maxBytes: number, signal?: AbortSignal, onBytes: ((received: number, total: number) => void) | null }} o
 * @param {(ok: boolean) => void} done
 * @returns {(() => void) | null}
 */
function saveBody(res, req, destPath, { maxBytes, signal, onBytes }, done) {
    tmpSeq += 1;
    const tmp = `${destPath}.tmp-${process.pid}-${Date.now()}-${tmpSeq}`;
    /** @type {fs.WriteStream} */
    let out;
    try {
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        out = fs.createWriteStream(tmp);
    } catch (err) {
        res.resume();
        done(false);
        return null;
    }
    let bytes = 0;
    const total = Number(res.headers['content-length']) || 0;
    let ended = false; // finished or aborting — whichever came first wins
    const abort = () => {
        if (ended) return;
        ended = true;
        req.destroy();
        const removeTmp = () => fs.unlink(tmp, () => done(false));
        if (out.closed) removeTmp();
        else {
            out.once('close', removeTmp);
            out.destroy();
        }
    };
    res.on('data', (chunk) => {
        bytes += chunk.length;
        if (bytes > maxBytes) abort();
        else if (onBytes) onBytes(bytes, total);
    });
    res.on('error', abort);
    out.on('error', abort);
    if (signal) signal.addEventListener('abort', abort, { once: true });
    res.pipe(out);
    out.on('finish', () => {
        if (ended) return;
        ended = true;
        out.close(() => {
            try {
                fs.renameSync(tmp, destPath);
                done(true);
            } catch (err) {
                fs.unlink(tmp, () => {});
                done(false);
            }
        });
    });
    return abort;
}

/**
 * @param {string} url @param {string} destPath @param {any} opts
 * @param {((received: number, total: number) => void) | null} onBytes
 * @returns {Promise<{ ok: boolean, status: number }>}
 */
function fetchTo(url, destPath, opts, onBytes) {
    const signal = opts.signal;
    const timeoutMs = opts.timeoutMs || DEFAULT_TIMEOUT_MS;
    const maxBytes = opts.maxBytes || DEFAULT_MAX_BYTES;
    const redirectsLeft = opts.redirects == null ? DEFAULT_REDIRECTS : opts.redirects;
    const headers = opts.headers;

    return new Promise((resolve) => {
        let parsed;
        try {
            parsed = new URL(url);
        } catch (err) {
            resolve({ ok: false, status: 0 });
            return;
        }
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
            resolve({ ok: false, status: 0 });
            return;
        }
        const lib = parsed.protocol === 'http:' ? http : https;

        let settled = false;
        let lastStatus = 0;
        /** @type {(() => void) | null} the response's cleanup once its temp file exists (a request error must wait for it too) */
        let failBody = null;
        const done = (val) => {
            if (settled) return;
            settled = true;
            resolve(typeof val === 'object' ? val : { ok: val, status: val ? 200 : lastStatus });
        };

        let req;
        try {
            req = lib.get(parsed, { timeout: timeoutMs, ...(headers ? { headers } : {}) }, (res) => {
                const status = res.statusCode || 0;
                lastStatus = status;

                if (status >= 300 && status < 400 && res.headers.location) {
                    res.resume();
                    const next = redirectTarget(String(res.headers.location), parsed, redirectsLeft);
                    if (!next) {
                        done(false);
                        return;
                    }
                    fetchTo(next, destPath, {
                        timeoutMs, maxBytes, redirects: redirectsLeft - 1, signal, headers,
                    }, onBytes).then(done);
                    return;
                }

                if (status !== 200) {
                    res.resume();
                    done(false);
                    return;
                }
                failBody = saveBody(res, req, destPath, { maxBytes, signal, onBytes }, done);
            });
        } catch (err) {
            done(false);
            return;
        }

        // An interrupted (timeout / connection error) download is not a "permanent miss".
        req.on('error', () => {
            lastStatus = 0;
            if (failBody) failBody();
            else done(false);
        });
        req.on('timeout', () => req.destroy(new Error('timeout')));
        if (signal) {
            if (signal.aborted) req.destroy(new Error('aborted'));
            else signal.addEventListener('abort', () => req.destroy(new Error('aborted')), { once: true });
        }
    });
}

// downloadFile(url, destPath, { timeoutMs, maxBytes, redirects, signal, headers }) -> Promise<boolean>
// `true` only if the full body of a 200 response was written to `destPath`.
function downloadFile(url, destPath, opts = {}) {
    return downloadFileDetailed(url, destPath, opts).then((r) => r.ok);
}

module.exports = {
    downloadFile, downloadFileDetailed, setDownloadObserver, redirectAllowed, DEFAULT_TIMEOUT_MS, DEFAULT_MAX_BYTES, DEFAULT_REDIRECTS,
};
