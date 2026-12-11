'use strict';

// renderer/settings/devices/settings-wifi-connect.js — when the password keyboard opens again after a failed connect.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../../helpers/renderer-env.js');

const { wifiRetryWithPassword } = requireRenderer('settings/devices/settings-wifi-connect.js');

test('wifiRetryWithPassword — error of a typed password / a saved password is wrong → the keyboard again', () => {
    assert.equal(wifiRetryWithPassword('badPassword', true), true);
    assert.equal(wifiRetryWithPassword('timeout', true), true);
    assert.equal(wifiRetryWithPassword('badPasswordFormat', true), true);
    assert.equal(wifiRetryWithPassword('notFound', true), false);
    assert.equal(wifiRetryWithPassword('badPassword', false), true);
    assert.equal(wifiRetryWithPassword('needPassword', false), true);
    assert.equal(wifiRetryWithPassword('timeout', false), false);
});
