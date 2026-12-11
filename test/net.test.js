'use strict';

// lib/net.js — minimal file downloader (for the RetroArch top-3 covers). With a local http server
// (like the temp files of test/exec.test.js), no network.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tmpDir } = require('./helpers/fs.js');
const http = require('http');
const { downloadFile, redirectAllowed } = require('../lib/net.js');

function startServer(handler) {
    return new Promise((resolve) => {
        const server = http.createServer(handler);
        server.listen(0, '127.0.0.1', () => {
            resolve({ server, base: `http://127.0.0.1:${server.address().port}` });
        });
    });
}

function tmpDest(name = 'out.png') {
    return path.join(tmpDir('gl-net-'), name);
}

test('downloadFile — 200: the whole body is written to the target path, true', async () => {
    const { server, base } = await startServer((req, res) => {
        res.writeHead(200, { 'content-type': 'image/png' });
        res.end('PNG-BYTES');
    });
    const dest = tmpDest();
    const ok = await downloadFile(`${base}/x.png`, dest);
    server.close();

    assert.equal(ok, true);
    assert.equal(fs.readFileSync(dest, 'utf8'), 'PNG-BYTES');
});

test('downloadFile — creates a missing parent folder', async () => {
    const { server, base } = await startServer((req, res) => res.end('data'));
    const dest = path.join(tmpDir('gl-net-'), 'a', 'b', 'c.png');
    const ok = await downloadFile(`${base}/x`, dest);
    server.close();

    assert.equal(ok, true);
    assert.equal(fs.readFileSync(dest, 'utf8'), 'data');
});

test('downloadFile — 404: false, no file is created', async () => {
    const { server, base } = await startServer((req, res) => {
        res.writeHead(404);
        res.end('nope');
    });
    const dest = tmpDest();
    const ok = await downloadFile(`${base}/missing.png`, dest);
    server.close();

    assert.equal(ok, false);
    assert.equal(fs.existsSync(dest), false);
});

test('downloadFile — follows a 302 redirect', async () => {
    let hits = 0;
    const { server, base } = await startServer((req, res) => {
        hits += 1;
        if (req.url === '/start') {
            res.writeHead(302, { location: `${base}/final` });
            res.end();
            return;
        }
        res.writeHead(200);
        res.end('redirected-body');
    });
    const dest = tmpDest();
    const ok = await downloadFile(`${base}/start`, dest);
    server.close();

    assert.equal(ok, true);
    assert.equal(hits, 2);
    assert.equal(fs.readFileSync(dest, 'utf8'), 'redirected-body');
});

test('downloadFile — the redirect chain is limited, too deep -> false', async () => {
    const { server, base } = await startServer((req, res) => {
        res.writeHead(302, { location: `${base}/again` });
        res.end();
    });
    const dest = tmpDest();
    const ok = await downloadFile(`${base}/loop`, dest, { redirects: 2 });
    server.close();

    assert.equal(ok, false);
});

test('downloadFile — timeout: false (the server does not respond)', async () => {
    const { server, base } = await startServer(() => { /* never answers */ });
    const dest = tmpDest();
    const ok = await downloadFile(`${base}/hang`, dest, { timeoutMs: 60 });
    server.close();

    assert.equal(ok, false);
    assert.equal(fs.existsSync(dest), false);
});

// The limit is armed BEFORE the connection: `req.setTimeout` only armed after the TCP connect, so a DNS lookup / SYN that never
// answers waited ~2 min (the kernel's retries) instead of `timeoutMs`.
test('downloadFile — timeout also before the connection (a DNS lookup that never answers): false, within the limit', async () => {
    // http resolves through `dns.lookup` → swapped for one that never calls back. The socket's timeout timer does not keep the event
    // loop alive (in the app the Electron loop always runs) — the interval does.
    const dns = require('dns');
    const realLookup = dns.lookup;
    dns.lookup = () => { /* never answers */ };
    const keepAlive = setInterval(() => {}, 1000);
    const started = Date.now();
    let ok;
    try {
        ok = await downloadFile('http://cover.example/x.png', tmpDest(), { timeoutMs: 80 });
    } finally {
        dns.lookup = realLookup;
        clearInterval(keepAlive);
    }
    assert.equal(ok, false);
    assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
});

test('downloadFile — aborts above maxBytes, false', async () => {
    const { server, base } = await startServer((req, res) => {
        res.writeHead(200);
        res.end('x'.repeat(5000));
    });
    const dest = tmpDest();
    const ok = await downloadFile(`${base}/big`, dest, { maxBytes: 100 });
    server.close();

    assert.equal(ok, false);
});

test('downloadFile — invalid URL: false, does not throw', async () => {
    assert.equal(await downloadFile('not-a-url', tmpDest()), false);
});

test('downloadFileDetailed — the status distinguishes a permanent miss (404) from a transient error', async () => {
    const { downloadFileDetailed } = require('../lib/net.js');
    const srv = await startServer((req, res) => {
        if (req.url === '/gone') { res.statusCode = 404; res.end('missing'); return; }
        if (req.url === '/moved') { res.statusCode = 302; res.setHeader('Location', '/gone'); res.end(); return; }
        res.statusCode = 200; res.end('ok');
    });
    try {
        assert.deepEqual(await downloadFileDetailed(`${srv.base}/ok`, tmpDest()), { ok: true, status: 200 });
        assert.deepEqual(await downloadFileDetailed(`${srv.base}/gone`, tmpDest()), { ok: false, status: 404 });
        assert.deepEqual(await downloadFileDetailed(`${srv.base}/moved`, tmpDest()), { ok: false, status: 404 });
        assert.deepEqual(await downloadFileDetailed('not a url', tmpDest()), { ok: false, status: 0 });
        assert.deepEqual(await downloadFileDetailed('http://127.0.0.1:1/x', tmpDest()), { ok: false, status: 0 });
    } finally {
        srv.server.close();
    }
});

test('downloadFileDetailed — an AbortSignal stops a running download: ok false, no target / temp file left', async () => {
    const { downloadFileDetailed } = require('../lib/net.js');
    const { server, base } = await startServer((req, res) => {
        res.writeHead(200);
        res.write('first chunk'); // never ends
    });
    const dest = tmpDest('big.bin');
    const ac = new AbortController();
    const p = downloadFileDetailed(`${base}/big`, dest, { signal: ac.signal });
    setTimeout(() => ac.abort(), 100);
    const res = await p;
    server.closeAllConnections();
    server.close();
    assert.equal(res.ok, false);
    await new Promise((r) => setTimeout(r, 50)); // the temp file is unlinked asynchronously
    assert.deepEqual(fs.readdirSync(path.dirname(dest)), []);
});

test('downloadFileDetailed — the extra headers reach the server, also after a redirect', async () => {
    const { downloadFileDetailed } = require('../lib/net.js');
    const seen = [];
    const srv = await startServer((req, res) => {
        seen.push(`${req.url} ${req.headers['user-agent']}`);
        if (req.url === '/moved') { res.statusCode = 302; res.setHeader('Location', '/final'); res.end(); return; }
        res.statusCode = 200; res.end('ok');
    });
    try {
        const res = await downloadFileDetailed(`${srv.base}/moved`, tmpDest(), { headers: { 'User-Agent': 'launchers-launcher' } });
        assert.deepEqual(res, { ok: true, status: 200 });
        assert.deepEqual(seen, ['/moved launchers-launcher', '/final launchers-launcher']);
    } finally {
        srv.server.close();
    }
});

// --- The download observer (the top bar's download chips, lib/downloads/download-activity.js) + `opts.onProgress` ---

test('setDownloadObserver — every download is reported once: its target path, the byte progress (across a redirect), the outcome', async () => {
    const { downloadFileDetailed, setDownloadObserver } = require('../lib/net.js');
    const body = Buffer.alloc(64 * 1024, 7);
    const { server, base } = await startServer((req, res) => {
        if (req.url === '/moved') {
            res.writeHead(302, { location: '/file' });
            res.end();
            return;
        }
        res.writeHead(200, { 'content-length': String(body.length) });
        res.end(body);
    });
    const seen = [];
    setDownloadObserver((url, dest) => {
        const rec = { url, dest, progress: [], ended: null };
        seen.push(rec);
        return { progress: (received, total) => rec.progress.push([received, total]), end: (ok) => { rec.ended = ok; } };
    });
    const own = [];
    const dest = tmpDest('big.bin');
    try {
        const res = await downloadFileDetailed(`${base}/moved`, dest, { onProgress: (received, total) => own.push([received, total]) });
        assert.equal(res.ok, true);
    } finally {
        setDownloadObserver(null);
        server.close();
    }
    assert.equal(seen.length, 1, 'the redirect is the same download, not a second one');
    assert.equal(seen[0].dest, dest);
    assert.equal(seen[0].ended, true);
    const last = seen[0].progress[seen[0].progress.length - 1];
    assert.deepEqual(last, [body.length, body.length], 'the Content-Length is the total');
    assert.deepEqual(own, seen[0].progress, 'the caller\'s own onProgress gets the same calls');
});

test('setDownloadObserver — a throwing observer never breaks a download; a failed one ends with false', async () => {
    const { downloadFileDetailed, setDownloadObserver } = require('../lib/net.js');
    const { server, base } = await startServer((req, res) => {
        if (req.url === '/missing') { res.writeHead(404); res.end(); return; }
        res.end('ok');
    });
    let ended = null;
    try {
        setDownloadObserver(() => { throw new Error('observer bug'); });
        assert.equal((await downloadFileDetailed(`${base}/x`, tmpDest())).ok, true);
        setDownloadObserver(() => ({ progress: () => { throw new Error('progress bug'); }, end: (ok) => { ended = ok; } }));
        assert.equal((await downloadFileDetailed(`${base}/x`, tmpDest())).ok, true);
        assert.equal(ended, true);
        assert.equal((await downloadFileDetailed(`${base}/missing`, tmpDest())).ok, false);
        assert.equal(ended, false);
    } finally {
        setDownloadObserver(null);
        server.close();
    }
});

test('redirectAllowed — never from https down to http, only http(s) targets', () => {
    const u = (s) => new URL(s);
    assert.equal(redirectAllowed(u('https://a.org/x'), u('https://cdn.b.org/y')), true);
    assert.equal(redirectAllowed(u('http://a.org/x'), u('https://a.org/x')), true, 'an upgrade is fine');
    assert.equal(redirectAllowed(u('http://a.org/x'), u('http://b.org/y')), true);
    assert.equal(redirectAllowed(u('https://a.org/x'), u('http://a.org/x')), false);
    assert.equal(redirectAllowed(u('https://a.org/x'), u('file:///etc/passwd')), false);
    assert.equal(redirectAllowed(u('http://a.org/x'), u('ftp://a.org/x')), false);
});

test('downloadFile — a redirect to a non-http(s) URL and a non-http(s) start URL: false, nothing written', async () => {
    const { server, base } = await startServer((req, res) => {
        res.writeHead(302, { location: 'file:///etc/hostname' });
        res.end();
    });
    const dest = tmpDest();
    assert.equal(await downloadFile(`${base}/start`, dest), false);
    server.close();
    assert.equal(await downloadFile('file:///etc/hostname', dest), false);
    assert.equal(fs.existsSync(dest), false);
});

test('downloadFile — a body cut short of its Content-Length (the server closed early): false, no file', async () => {
    const { server, base } = await startServer((req, res) => {
        res.writeHead(200, { 'content-length': '100' });
        res.write('0123456789');
        setTimeout(() => res.socket.end(), 30);
    });
    const dest = tmpDest();
    assert.equal(await downloadFile(`${base}/x`, dest), false);
    server.close();
    assert.equal(fs.existsSync(dest), false);
    assert.deepEqual(fs.readdirSync(path.dirname(dest)), [], 'no temp file left');
});
