'use strict';

// renderer/setup-wizard/wizard-launchers.js — the launcher step's row: the sub-line (where it is installed / whether the "Done" step
// installs it / the □ action of the focused not-installed row) and the □ action per row state.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requireRenderer } = require('../helpers/renderer-env.js');

const { tr } = requireRenderer('i18n/i18n.js');
const { wizLauncherSub, wizLauncherAlt } = requireRenderer('setup-wizard/wizard-launchers.js');

const NOT = { id: 'cemu', installed: false, nativeCmd: 'cemu', flathubId: 'info.cemu.Cemu' };
const line = (...parts) => parts.join(' · ');

test('wizLauncherSub — a not installed row: installable at the end when checked, the focused one names its □ path action', () => {
    assert.equal(wizLauncherSub(NOT), tr('wizard.notInstalled'));
    assert.equal(wizLauncherSub(NOT, { checked: true }), line(tr('wizard.notInstalled'), tr('wizard.installAtEnd')));
    assert.equal(wizLauncherSub({ ...NOT, flathubId: undefined }, { checked: true }), tr('wizard.notInstalled'),
        'nothing to install it from');
    assert.equal(wizLauncherSub(NOT, { checked: true, altKey: 'wizard.hintSetPath', alt: '□' }),
        line(tr('wizard.notInstalled'), tr('wizard.installAtEnd'), tr('wizard.altHavePath', { alt: '□' })));
});

test('wizLauncherSub — installed: the manual path / found AppImage say where; with both variants the chosen one', () => {
    assert.equal(wizLauncherSub({ installed: 'native', manualPath: '/opt/Cemu' }), tr('wizard.installedManual', { path: '/opt/Cemu' }));
    assert.equal(wizLauncherSub({ installed: 'both', manualPath: '/opt/Cemu' }, { variant: 'native' }),
        line(tr('wizard.installedManual', { path: '/opt/Cemu' }), tr('wizard.variantNative')));
    assert.equal(wizLauncherSub({ installed: 'native', foundAppImage: '/h/Applications/Cemu.AppImage' }),
        tr('wizard.installedAppImage', { path: '/h/Applications/Cemu.AppImage' }));
    assert.equal(wizLauncherSub({ installed: 'both' }), line(tr('wizard.installedBoth'), tr('wizard.variantFlatpak')));
    assert.equal(wizLauncherSub({ installed: 'native' }), tr('wizard.installedNative'));
    assert.equal(wizLauncherSub({ installed: true }), tr('wizard.installed'));
    assert.equal(wizLauncherSub({ installed: 'flatpak' }, { altKey: 'wizard.hintSetPath', alt: '□' }), tr('wizard.installed'),
        'an installed row names its □ only in the hint bar');
    assert.equal(wizLauncherSub({ installed: null }), '');
});

test('wizLauncherAlt — both variants: switch; a native variant: the path; added / flatpak-only: none', () => {
    assert.equal(wizLauncherAlt({ installed: 'both', nativeCmd: 'x' }).altKey, 'wizard.hintVariant');
    assert.equal(wizLauncherAlt(NOT).altKey, 'wizard.hintSetPath');
    assert.equal(wizLauncherAlt({ installed: 'flatpak', nativeCmd: 'cemu' }).altKey, 'wizard.hintSetPath');
    assert.equal(wizLauncherAlt({ ...NOT, active: true }), null, 'an added launcher: Settings → Launchers');
    assert.equal(wizLauncherAlt({ installed: false, flathubId: 'tv.plex.PlexHTPC' }), null);
});
