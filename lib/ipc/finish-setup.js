// @ts-check
'use strict';

const { requireDeps } = require('./require-deps.js');
const { str } = require('../validate.js');

// Body of the `finish-setup` (send) IPC handler: records the final choices of the setup wizard (`renderer/setup-wizard/setup-wizard.js`).
// The startup MONITOR is only written (it takes effect on the next start — a bad choice cannot black out the first start),
// the sink is applied immediately. `createFinishSetup(deps)`: deps carry main's local state/modules
// (`launchersLib`, `displays`, `audio`, `prefs`, `mainController`, `log`, `loadLaunchers`, `launchersWithUsage`, `sendToRenderer`) +
// the optional `applyRomRoot` (the game folder of the emulator setup, lib/ipc/emu-setup-ipc.js — applied LAST: the launchers it grants /
// scans for are added by then).

function createFinishSetup(deps) {
    const {
        launchersLib, launcherCatalog, displays, audio, prefs, mainController,
        log, loadLaunchers, launchersWithUsage, sendToRenderer, applyRomRoot,
    } = deps;
    requireDeps(deps, ['launchersLib', 'launcherCatalog', 'displays', 'audio', 'prefs', 'mainController', 'log', 'loadLaunchers', 'launchersWithUsage', 'sendToRenderer'], 'createFinishSetup');
    const logFn = log || (() => {});

    return async function applyFinishSetup(data) {
        const setup = data || {};
        try {
            // Launcher step: copy the chosen catalog `id`s into `customLaunchers` — BEFORE the other (awaited) steps, so
            // the renderer's wizCommit `getLaunchers()` gets the fresh list. EXACTLY ONE `launchers-changed` answers an `addLaunchers`
            // array, also when nothing was new: the wizard set its "no toast for it" flag, which a missing push would leave on for
            // the next, unrelated change (its "order saved" confirmation was swallowed).
            if (Array.isArray(setup.addLaunchers)) {
                const custom = launchersLib.readCustomLaunchers();
                const have = new Set(custom.map((l) => l.id));
                let added = 0;
                // Dual-variant (native + flatpak) entry: the INSTALLED variant; if both are present, the one chosen in the
                // wizard (`launcherVariants[id]`, default: flatpak). Detection is rerun here (the renderer only sends the request).
                const wanted = (setup.launcherVariants && typeof setup.launcherVariants === 'object') ? setup.launcherVariants : {};
                for (const id of setup.addLaunchers) {
                    const e = launcherCatalog.find((c) => c.id === id);
                    if (!e || have.has(id)) continue;
                    let spec = { cmd: e.cmd, args: e.args };
                    if (launchersLib.isDualCatalogEntry(e)) {
                        const det = await launchersLib.detectLauncherInstall(e).catch(() => ({ installed: null, nativeCmd: null }));
                        spec = launchersLib.variantSpec(e, launchersLib.pickLauncherVariant(det.installed, wanted[id]), det.nativeCmd);
                    }
                    custom.push({
                        id: e.id, name: e.name, hint: e.hint || '', icon: e.icon || '',
                        cmd: spec.cmd, args: spec.args, custom: true,
                        ...(launchersLib.isAccentColor(e.accent) ? { accent: e.accent } : {}),
                    });
                    added++;
                }
                if (added) {
                    launchersLib.writeCustomLaunchers(custom);
                    loadLaunchers();
                }
                sendToRenderer('launchers-changed', launchersWithUsage());
            }

            // the same caps as `set-startup-monitor` / `set-startup-sink` (lib/ipc/output-ipc.js)
            const monitor = str(setup.monitor, 300);
            const sink = str(setup.sink, 300);
            const patch = {};
            if (monitor) patch.monitor = monitor;
            if (sink) patch.sink = sink;
            if (Object.keys(patch).length) displays.writeDisplayConfig(patch);

            if (sink) {
                try { await audio.setAudioSink(sink); } catch (err) { logFn(`Setup sink error: ${err.message}`); }
            }

            const mc = prefs.setMainController(setup.mainController && setup.mainController.mac ? setup.mainController : null);
            mainController.writeSidecar(mc && mc.mac);

            if (typeof setup.language === 'string' && setup.language) prefs.setLanguage(setup.language);

            prefs.setSetupDone(true);
            logFn('Setup wizard finished');
            if (typeof setup.romRoot === 'string' && setup.romRoot && applyRomRoot) {
                const res = await applyRomRoot(setup.romRoot);
                if (!res || !res.ok) logFn(`Setup game folder not applied: ${(res && res.reason) || 'unknown'}`);
            }
        } catch (err) {
            logFn(`Setup wizard error: ${err.message}`);
        }
    };
}

/**
 * The wizard's channels: the state query + `finish-setup`.
 * @param {Parameters<typeof createFinishSetup>[0] & { ipcMain: import('../types.js').IpcMainLike }} deps
 */
function registerSetupIpc(deps) {
    const { ipcMain, prefs } = deps;
    requireDeps(deps, ['ipcMain', 'prefs'], 'registerSetupIpc');
    const applyFinishSetup = createFinishSetup(deps);
    ipcMain.handle('get-setup-state', () => ({ done: prefs.getSetupDone() }));
    ipcMain.on('finish-setup', (event, data) => applyFinishSetup(data));
}

module.exports = { createFinishSetup, registerSetupIpc };
