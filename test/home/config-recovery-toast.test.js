'use strict';

// renderer/home/config-recovery-toast.js — the startup toast of a corrupt config.json rescued at this start: the text per boot state; the
// toast after the startup splash runs in the e2e smoke (test/e2e/harness.js, the boot splash scenario).

const test = require('node:test');
const assert = require('node:assert/strict');

const { requireRenderer } = require('../helpers/renderer-env.js');
const { configRecoveryMessage } = requireRenderer('home/config-recovery-toast.js');
const { tr } = requireRenderer('i18n/i18n.js');

test('configRecoveryMessage — restored: the backup date; no intact backup: the clean-start text; nothing happened: no toast', () => {
    assert.equal(configRecoveryMessage({ backupDate: '2026-12-07' }), tr('toast.configRestored', { date: '2026-12-07' }));
    assert.match(configRecoveryMessage({ backupDate: '2026-12-07' }), /2026-12-07/);
    assert.equal(configRecoveryMessage({ backupDate: null }), tr('toast.configReset'));
    assert.equal(configRecoveryMessage({}), tr('toast.configReset'));
    assert.equal(configRecoveryMessage(null), '');
    assert.equal(configRecoveryMessage(undefined), '');
});
