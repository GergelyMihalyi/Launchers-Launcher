'use strict';

// lib/games/metadata/gametdb-metadata.js — GameTDB descriptions of the disc-based emulator games (parser + zip index + background refresh).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpDir } = require('../../helpers/fs.js');
const { buildFakeZip } = require('../../helpers/fixtures.js');
const {
    parseGameTdbXml, indexGameTdbZip, createGameTdb, familyKey, ZIP_TTL_MS,
} = require('../../../lib/games/metadata/gametdb-metadata.js');
const { metadataOf } = require('../../../lib/games/metadata/game-metadata.js');
const { createEmulatorSources } = require('../../../lib/launchers/emulator-sources/emulator-sources.js');

// The real file's shape (wiitdb.xml, 2026-12-02): a locale per language, the EN synopsis may be empty in one region.
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<datafile>
	<game name="Mario Kart Wii (USA)">
		<id>RMCE01</id>
		<locale lang="EN">
			<title>Mario Kart Wii</title>
			<synopsis>Start your engines &amp; race with &quot;Mario&quot;.

Second paragraph.</synopsis>
		</locale>
		<developer>Nintendo EAD</developer>
		<publisher>Nintendo</publisher>
		<date year="2008" month="4" day="27"/>
		<genre>racing,kart racing,2d platformer,action rpg,extra</genre>
		<wi-fi players="12"><feature>online</feature></wi-fi>
		<input players="4"><control type="wiimote" required="true"/></input>
	</game>
	<game name="Mario Kart Wii (Europe)">
		<id>RMCP01</id>
		<locale lang="EN">
			<title>Mario Kart Wii</title>
			<synopsis/>
		</locale>
		<locale lang="FR">
			<title>Mario Kart Wii</title>
			<synopsis>Un texte français.</synopsis>
		</locale>
		<developer>Nintendo EAD Europe</developer>
		<date year="2008" month="4" day="11"/>
	</game>
	<game name="Demon's Souls">
		<id>BLUS30443</id>
		<locale lang="EN"><title>Demon's Souls</title><synopsis/></locale>
		<publisher>Atlus</publisher>
		<date year="2009" month="" day=""/>
		<genre>role-playing</genre>
	</game>
</datafile>`;

test('familyKey — the region character dropped (6 / 4 characters), no family for a PS3 serial', () => {
    assert.equal(familyKey('RMCP01'), 'RMC_01');
    assert.equal(familyKey('ASMP'), 'ASM');
    assert.equal(familyKey('BLUS30443'), null);
});

test('parseGameTdbXml — EN synopsis (entities decoded), developer, genres (labelled, max 4), year, players on one console; the publisher stands in', () => {
    const r = parseGameTdbXml(XML, ['RMCE01', 'BLUS30443']);
    assert.deepEqual(r.RMCE01, {
        description: 'Start your engines & race with "Mario".\n\nSecond paragraph.',
        developer: 'Nintendo EAD', genres: ['Racing', 'Kart Racing', '2D Platformer', 'Action RPG'], year: 2008, players: 4,
    });
    assert.deepEqual(r.BLUS30443, { developer: 'Atlus', genres: ['Role-playing'], year: 2009 });
});

test('parseGameTdbXml — the other region\'s English synopsis fills a missing one, the own fields win; unknown id → null', () => {
    const r = parseGameTdbXml(XML, ['RMCP01', 'rmcj01', 'ZZZZ99', '../x']);
    assert.equal(r.RMCP01.description.startsWith('Start your engines'), true); // not the French text
    assert.equal(r.RMCP01.developer, 'Nintendo EAD Europe');
    assert.equal(r.RMCP01.year, 2008);
    assert.equal(r.RMCP01.players, 4, 'from the family row');
    assert.equal(r.RMCJ01.developer, 'Nintendo EAD'); // no own row: the family's (normalized to upper case)
    assert.equal(r.ZZZZ99, null);
    assert.equal(Object.keys(r).length, 3); // an invalid id is not asked
});

test('indexGameTdbZip — the XML entry of a deflated zip; not a zip → null', () => {
    const dir = tmpDir('gl-gametdb-zip-');
    const zip = path.join(dir, 'wiitdb.zip');
    fs.writeFileSync(zip, buildFakeZip([{ name: 'wiitdb.xml', data: Buffer.from(XML), method: 8 }]));
    assert.equal(indexGameTdbZip(zip, ['RMCE01']).RMCE01.developer, 'Nintendo EAD');
    fs.writeFileSync(path.join(dir, 'bad.zip'), 'not a zip');
    assert.equal(indexGameTdbZip(path.join(dir, 'bad.zip'), ['RMCE01']), null);
});

// The covered sources come from the REAL emulator descriptors (their `metadata.gametdb` — lib/launchers/emulator-sources/).
const SOURCES = metadataOf(createEmulatorSources({ workerScans: {}, config: { get: (k, d) => d }, activeRpcs3ConfigRoot: () => '' }), 'gametdb');

test('the emulator descriptors cover Dolphin / Cemu / melonDS / RPCS3 with GameTDB', () => {
    assert.deepEqual(Object.keys(SOURCES).sort(), ['cemu', 'dolphin', 'melonds', 'rpcs3']);
});

function harness({ allowNetwork = true, rows = {}, now = () => 1e12 } = {}) {
    const dir = tmpDir('gl-gametdb-');
    const calls = { download: [], index: 0, load: 0 };
    const tdb = createGameTdb({
        sources: SOURCES,
        cacheDir: dir,
        loadRows: async (source) => { calls.load += 1; return rows[source] || []; },
        runIndex: async (zipPath, ids) => { calls.index += 1; return indexGameTdbZip(zipPath, ids); },
        download: async (url, dest) => {
            calls.download.push(url);
            fs.writeFileSync(dest, buildFakeZip([{ name: 'db.xml', data: Buffer.from(XML), method: 8 }]));
            return { ok: true, status: 200 };
        },
        allowNetwork: () => allowNetwork,
        now,
    });
    return { dir, calls, tdb };
}

test('createGameTdb — refresh downloads only the databases with games, indexes by the entry param (Cemu: titleId → product id)', async () => {
    const { dir, calls, tdb } = harness({
        rows: {
            dolphin: [{ gameId: 'RMCP01' }, { gameId: null }],
            cemu: [{ titleId: '0005000010101e00', productId: 'BLUS30443' }, { titleId: '00050000aaaa0000', productId: null }],
        },
    });
    await tdb.refresh();
    assert.deepEqual(calls.download.map((u) => u.replace(/\?.*/, '')).sort(), ['https://www.gametdb.com/wiitdb.zip', 'https://www.gametdb.com/wiiutdb.zip']);
    assert.match(calls.download.find((u) => u.includes('/wiitdb.zip')), /GAMECUBE=TRUE/);
    assert.equal((await tdb.get('dolphin', { gameId: 'RMCP01' })).developer, 'Nintendo EAD Europe');
    assert.equal((await tdb.get('cemu', { titleId: '0005000010101E00' })).developer, 'Atlus');
    assert.equal(await tdb.get('melonds', { gamecode: 'ASMP' }), null); // no database (no melonDS games)
    assert.ok(fs.existsSync(path.join(dir, 'dolphin.json')));
    // A second refresh: the zip is fresh and every game is indexed → no download, no re-index.
    const before = calls.index;
    await tdb.refresh();
    assert.equal(calls.download.length, 2);
    assert.equal(calls.index, before);
    // The filter's lookup: the rows' index entries in order, never a re-index.
    const peeked = await tdb.peekRows('dolphin', [{ gameId: 'RMCP01' }, { gameId: 'ZZZZ99' }, null]);
    assert.equal(peeked[0].players, 4);
    assert.deepEqual(peeked.slice(1), [null, null]);
    assert.deepEqual(await tdb.peekRows('nope', [{ gameId: 'RMCP01' }]), [null]);
    assert.equal(calls.index, before);
});

test('createGameTdb — an index of an older version (no players yet) is rebuilt by the next refresh', async () => {
    const { dir, calls, tdb } = harness({ rows: { dolphin: [{ gameId: 'RMCE01' }] } });
    await tdb.refresh();
    const file = path.join(dir, 'dolphin.json');
    const idx = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, JSON.stringify({ ...idx, version: 1 }));
    const before = calls.index;
    await tdb.refresh();
    assert.equal(calls.index, before + 1);
    assert.equal((await tdb.get('dolphin', { gameId: 'RMCE01' })).players, 4);
});

test('createGameTdb — switch off: no download, but an existing zip is indexed offline; an old zip is re-downloaded only with the switch', async () => {
    let t = 1e12;
    const h = harness({ allowNetwork: false, rows: { rpcs3: [{ titleId: 'BLUS30443' }] }, now: () => t });
    await h.tdb.refresh();
    assert.equal(h.calls.download.length, 0);
    assert.equal(await h.tdb.get('rpcs3', { titleId: 'BLUS30443' }), null);
    fs.writeFileSync(path.join(h.dir, 'ps3tdb.zip'), buildFakeZip([{ name: 'db.xml', data: Buffer.from(XML), method: 8 }]));
    await h.tdb.refresh();
    assert.equal((await h.tdb.get('rpcs3', { titleId: 'BLUS30443' })).developer, 'Atlus');
    t = Date.now() + ZIP_TTL_MS + 1000; // the zip is old, still no network
    await h.tdb.refresh();
    assert.equal(h.calls.download.length, 0);
});

test('createGameTdb — a game missing from the index triggers ONE background re-index', async () => {
    const rows = { melonds: [{ gamecode: 'RMCE' }] };
    const h = harness({ rows });
    await h.tdb.refresh();
    rows.melonds.push({ gamecode: 'ASMP' });
    assert.equal(await h.tdb.get('melonds', { gamecode: 'ASMP' }), null); // not indexed yet → schedules
    const indexBefore = h.calls.index;
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(h.calls.index, indexBefore + 1);
    assert.equal(await h.tdb.get('melonds', { gamecode: 'ASMP' }), null); // indexed now, GameTDB has no such row
    const loadBefore = h.calls.load;
    await h.tdb.get('melonds', { gamecode: 'ZZZZ' }); // a key no library row has: one look …
    await new Promise((r) => setTimeout(r, 20));
    await h.tdb.get('melonds', { gamecode: 'ZZZZ' }); // … not again
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(h.calls.load, loadBefore + 1);
    assert.equal(h.calls.index, indexBefore + 1); // the index was complete → not rebuilt
});

test('createGameTdb — never throws (loader error, bad params, unreadable zip)', async () => {
    const dir = tmpDir('gl-gametdb-err-');
    const logs = [];
    const tdb = createGameTdb({
        sources: SOURCES, cacheDir: dir, loadRows: async () => { throw new Error('boom'); }, runIndex: async () => null,
        download: async () => false, allowNetwork: () => true, log: (m) => logs.push(m),
    });
    await tdb.refresh();
    assert.equal(await tdb.get('dolphin', null), null);
    assert.equal(await tdb.get('dolphin', { gameId: '../../x' }), null);
    assert.equal(await tdb.get('steam', { appid: '1' }), null);
});
