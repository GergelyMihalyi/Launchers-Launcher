'use strict';

// lib/emu-config/emulator-config-edit.js — one value read/set in an emulator config as text, everything else byte-identical.

const test = require('node:test');
const assert = require('node:assert/strict');
const { readConfigValue, writeConfigValue } = require('../../lib/emu-config/emulator-config-edit.js');

const INI = { format: 'ini', section: 'GPU', key: 'Renderer' };

test('ini — replace in place, spacing and the other sections untouched', () => {
    const text = '[Main]\nRenderer = keep\n\n[GPU]\nRenderer = Automatic\nAdapter = \n\n[Audio]\nVolume = 3\n';
    assert.equal(readConfigValue(text, INI), 'Automatic');
    const out = writeConfigValue(text, INI, 'Vulkan');
    assert.equal(out, text.replace('Renderer = Automatic', 'Renderer = Vulkan'));
    assert.equal(readConfigValue(out, INI), 'Vulkan');
    assert.equal(writeConfigValue('[GPU]\nRenderer=OpenGL\n', INI, 'Vulkan'), '[GPU]\nRenderer=Vulkan\n');
});

test('ini — a missing key goes to the end of its section, a missing section is appended; CRLF and a BOM survive', () => {
    assert.equal(writeConfigValue('[GPU]\nA = 1\n\n[X]\nB = 2\n', INI, 'Vulkan'), '[GPU]\nA = 1\nRenderer = Vulkan\n\n[X]\nB = 2\n');
    assert.equal(writeConfigValue('[X]\nB = 2', INI, 'Vulkan'), '[X]\nB = 2\n\n[GPU]\nRenderer = Vulkan\n');
    assert.equal(readConfigValue('[X]\nB = 2', INI), null);
    const crlf = '﻿[Graphics]\r\nGraphicsBackend = 0 (OPENGL)\r\n';
    const where = { format: 'ini', section: 'Graphics', key: 'GraphicsBackend' };
    assert.equal(readConfigValue(crlf, where), '0 (OPENGL)');
    assert.equal(writeConfigValue(crlf, where, '3 (VULKAN)'), '﻿[Graphics]\r\nGraphicsBackend = 3 (VULKAN)\r\n');
});

test('cfg (RetroArch) — quoted value, replaced or appended', () => {
    const where = { format: 'cfg', key: 'video_driver' };
    const text = 'video_context_driver = ""\nvideo_driver = "gl"\n';
    assert.equal(readConfigValue(text, where), 'gl');
    assert.equal(writeConfigValue(text, where, 'vulkan'), 'video_context_driver = ""\nvideo_driver = "vulkan"\n');
    assert.equal(writeConfigValue('a = "1"', where, 'vulkan'), 'a = "1"\nvideo_driver = "vulkan"\n');
});

test('xml (Cemu) — only the tag inside the block; no block → throws', () => {
    const where = { format: 'xml', block: 'Graphic', tag: 'api' };
    const text = '<content>\n    <Graphic>\n        <api>0</api>\n    </Graphic>\n    <Audio>\n        <api>3</api>\n    </Audio>\n</content>\n';
    assert.equal(readConfigValue(text, where), '0');
    const out = writeConfigValue(text, where, '1');
    assert.equal(out, text.replace('<api>0</api>', '<api>1</api>'));
    assert.match(out, /<Audio>\n {8}<api>3<\/api>/);
    assert.throws(() => writeConfigValue('<content/>', where, '1'), /no <Graphic>/);
});

test('json (Ryujinx) — top-level key, indent and the trailing newline kept; broken JSON → throws', () => {
    const where = { format: 'json', key: 'graphics_backend' };
    const text = '{\n  "version": 70,\n  "graphics_backend": "OpenGl"\n}\n';
    assert.equal(readConfigValue(text, where), 'OpenGl');
    assert.equal(writeConfigValue(text, where, 'Vulkan'), '{\n  "version": 70,\n  "graphics_backend": "Vulkan"\n}\n');
    assert.equal(readConfigValue('{', where), null);
    assert.throws(() => writeConfigValue('{', where, 'Vulkan'));
});
