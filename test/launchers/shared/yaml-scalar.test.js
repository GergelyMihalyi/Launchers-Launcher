'use strict';

// lib/launchers/shared/yaml-scalar.js — one scalar of a flat, line-parsed YAML file.

const test = require('node:test');
const assert = require('node:assert/strict');
const { yamlScalar } = require('../../../lib/launchers/shared/yaml-scalar.js');

test('yamlScalar — plain trimmed, double-quoted unescaped, single-quoted with doubled quotes, a broken escape kept as text', () => {
    assert.equal(yamlScalar('  /mnt/Games/ps3/Demon\'s Souls/ '), '/mnt/Games/ps3/Demon\'s Souls/');
    assert.equal(yamlScalar('"/x/Ratchet & Clank: Tools \\"TOD\\"/"'), '/x/Ratchet & Clank: Tools "TOD"/');
    assert.equal(yamlScalar("'/x/It''s #1/'"), "/x/It's #1/");
    assert.equal(yamlScalar('"/x/\\q/"'), '/x/\\q/');
    assert.equal(yamlScalar("'"), "'");
});
