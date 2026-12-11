'use strict';

// tools/measure-resources/proc-parse.js — the /proc file parsers, on real text captured on the machine (2026-12-08, kernel 7.3, amdgpu).

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseStat, parseCmdline, parsePssKb, parseDrmFdinfo, sumDrmMemory } = require('../../../tools/measure-resources/proc-parse.js');

// An Electron GPU process.
const GPU_STAT = '211334 (electron) S 211298 211292 211080 0 -1 4194368 9662 0 0 0 318 102 0 0 20 0 28 0 579966 57152806912 34736 '
    + '18446744073709551615 94564376289280 94564548806672 140731833668384 0 0 0 0 4098 65536 0 0 0 17 13 0 0 0 0 0 94564555624448 0';

const SMAPS_ROLLUP = `00010000-7fff425b0000 ---p 00000000 00:00 0                              [rollup]
Rss:              105424 kB
Pss:               41664 kB
Pss_Dirty:         23578 kB
Pss_Anon:          23322 kB
Shared_Clean:      74492 kB
`;

// amdgpu: the generic drm-total/resident-* keys AND the older drm-memory-* ones (note the space after some colons).
const DRM_FDINFO = `pos:\t0
flags:\t0100002
drm-driver:\tamdgpu
drm-client-id:\t86
drm-pdev:\t0000:0a:00.0
drm-total-gtt:\t11952 KiB
drm-resident-gtt:\t11952 KiB
drm-total-vram:\t39740 KiB
drm-shared-vram:\t2688 KiB
drm-resident-vram:\t39740 KiB
drm-memory-vram:\t39740 KiB
drm-memory-gtt: \t11952 KiB
drm-memory-cpu: \t0 KiB
drm-engine-gfx:\t2509679886 ns
`;

test('parseStat — the fields after the comm: ppid, CPU times, starttime', () => {
    assert.deepEqual(parseStat(GPU_STAT), {
        pid: 211334, comm: 'electron', state: 'S', ppid: 211298, utime: 318, stime: 102, cutime: 0, cstime: 0, starttime: 579966,
    });
});

test('parseStat — a comm with spaces and parentheses is counted from the last ")"; junk → null', () => {
    const s = parseStat('42 (Web Content (x)) R 1 42 42 0 -1 0 0 0 0 0 7 3 11 13 20 0 1 0 999 0 0');
    assert.equal(s.comm, 'Web Content (x)');
    assert.deepEqual([s.ppid, s.utime, s.stime, s.cutime, s.cstime, s.starttime], [1, 7, 3, 11, 13, 999]);
    assert.equal(parseStat(''), null);
    assert.equal(parseStat('42 (x) S 1 2'), null, 'too few fields');
    assert.equal(parseStat('garbage'), null);
});

test('parseCmdline — NUL-separated; Chromium\'s rewritten one-string form is split on spaces; a zombie is empty', () => {
    assert.deepEqual(parseCmdline('/usr/bin/ps\0-eo\0pid,comm\0'), ['/usr/bin/ps', '-eo', 'pid,comm']);
    // what /proc shows for a Chromium process (setproctitle): one string, one final NUL
    assert.deepEqual(parseCmdline('/opt/ll/node_modules/electron/dist/electron --type=gpu-process --no-sandbox\0'),
        ['/opt/ll/node_modules/electron/dist/electron', '--type=gpu-process', '--no-sandbox']);
    assert.deepEqual(parseCmdline(''), []);
    assert.deepEqual(parseCmdline('/usr/bin/kwin\0'), ['/usr/bin/kwin']);
});

test('parsePssKb — the Pss line of smaps_rollup, not Pss_Dirty / Pss_Anon', () => {
    assert.equal(parsePssKb(SMAPS_ROLLUP), 41664);
    assert.equal(parsePssKb(''), null);
});

test('parseDrmFdinfo — drm-memory-* first, drm-resident-* as the fallback, units to KiB; not a DRM fd → null', () => {
    assert.deepEqual(parseDrmFdinfo(DRM_FDINFO), { clientId: '86', vramKib: 39740, gttKib: 11952 });
    const generic = 'drm-client-id:\t7\ndrm-resident-vram:\t2 MiB\ndrm-resident-gtt:\t512\n';
    assert.deepEqual(parseDrmFdinfo(generic), { clientId: '7', vramKib: 2048, gttKib: 0.5 });
    assert.deepEqual(parseDrmFdinfo('drm-client-id:\t9\ndrm-engine-gfx:\t1 ns\n'), { clientId: '9', vramKib: null, gttKib: null });
    assert.equal(parseDrmFdinfo('pos:\t0\nflags:\t02\n'), null);
});

test('sumDrmMemory — each DRM client counted once, the clients summed; no memory reported → null', () => {
    const second = DRM_FDINFO.replace('drm-client-id:\t86', 'drm-client-id:\t87').replace(/39740/g, '1024').replace(/11952/g, '2048');
    const m = sumDrmMemory([DRM_FDINFO, DRM_FDINFO, 'pos:\t0\n', second]);
    assert.equal(m.clients, 2);
    assert.equal(m.vramMib, (39740 + 1024) / 1024);
    assert.equal(m.gttMib, (11952 + 2048) / 1024);
    assert.equal(sumDrmMemory(['pos:\t0\n']), null);
    assert.equal(sumDrmMemory(['drm-client-id:\t9\n']), null, 'a driver without memory keys → n/a');
});
