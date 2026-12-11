// @ts-check
'use strict';

// IPC of the Settings → Controllers / headphones BT device management + the PS-combo target. The actual `bluetoothctl` logic is
// `lib/bluetooth/bluetooth.js`, the user-given device names (`btDeviceNames`) `lib/bluetooth/bt-device-names.js`, resolving the PS combo
// → MAC is the job of `lib/evdev/evdev-pads.js`.

const defaultBluetooth = require('../bluetooth/bluetooth.js');
const { applyDeviceNames, withDeviceName, BT_DEVICE_NAME_MAX } = require('../bluetooth/bt-device-names.js');
const { requireDeps } = require('./require-deps.js');
const { str, macAddress, plainObject } = require('../validate.js');

/**
 * @param {Object} deps
 * @param {import('../types.js').IpcMainLike} deps.ipcMain
 * @param {((msg: string) => void) & { warn: (msg: string) => void }} deps.log
 * @param {(channel: string, payload?: any) => void} deps.sendToRenderer
 * @param {(label: string, fn: () => Promise<any>) => Promise<{ ok: boolean, items: any[] }>} deps.safeList
 * @param {{ resolveComboPad: () => any }} deps.evdevPads
 * @param {{ get: (key: string, fallback?: any) => any, set: (key: string, value: any) => void }} deps.config
 * @param {typeof defaultBluetooth} [deps.bluetooth] overridable for tests
 */
function registerBluetoothIpc(deps) {
    const { ipcMain, log, sendToRenderer, safeList, evdevPads, config, bluetooth = defaultBluetooth } = deps;
    requireDeps(deps, ['ipcMain', 'log', 'sendToRenderer', 'safeList', 'evdevPads', 'config'], 'registerBluetoothIpc');

    // The user-given names go over every device list that leaves for the renderer — list, connect/pair push (its toast too).
    const deviceNames = () => config.get('btDeviceNames', {});
    const listNamed = async (kind) => applyDeviceNames(await bluetooth.listBluetoothDevices(kind), deviceNames());
    /** @param {any} payload */
    function named(payload) {
        if (!payload || !Array.isArray(payload.devices)) return payload;
        const devices = applyDeviceNames(payload.devices, deviceNames());
        const device = devices.find((d) => d.mac === payload.mac);
        return { ...payload, devices, name: device ? device.name : payload.name };
    }

    ipcMain.handle('list-bt-devices', (event, kind) =>
        safeList(`BT device list error (${kind})`, () => listNamed(str(kind, 32))));

    // Renaming a paired device (`{ kind, mac, name }`; empty name = back to its Bluetooth name). Answers with the fresh, named list in the
    // `{ ok, items }` shape. The device's own name comes from the same listing, so a name equal to it is not stored.
    ipcMain.handle('set-bt-device-name', async (event, payload) => {
        const req = plainObject(payload) ? payload : {};
        const kind = str(req.kind, 32);
        const mac = macAddress(req.mac);
        const name = typeof req.name === 'string' ? req.name.slice(0, BT_DEVICE_NAME_MAX * 4) : '';
        if (!kind || !mac) {
            log.warn('set-bt-device-name: invalid payload dropped');
            return { ok: false, items: [] };
        }
        try {
            const raw = await bluetooth.listBluetoothDevices(kind);
            const device = raw.find((d) => d.mac.toUpperCase() === mac.toUpperCase());
            const names = withDeviceName(deviceNames(), mac, name, device ? device.name : undefined);
            config.set('btDeviceNames', names);
            log(`BT device renamed (${mac}): ${names[mac.toUpperCase()] ? 'custom name' : 'back to its own name'}`);
            return { ok: true, items: applyDeviceNames(raw, names) };
        } catch (err) {
            log.warn(`set-bt-device-name error (${mac}): ${err.message}`);
            return { ok: false, items: [] };
        }
    });

    // PS-combo target: on which controller (MAC) PS is held NOW with a face button pressed alongside — from
    // kernel evdev events, since the Gamepad API gives no MAC.
    ipcMain.handle('resolve-combo-pad', () => {
        try {
            return evdevPads.resolveComboPad();
        } catch (err) {
            log(`resolve-combo-pad error: ${err.message}`);
            return { ok: false, matched: false, mac: null };
        }
    });

    // Taking over the `{ kind, mac }` payload: `mac` goes into a `bluetoothctl` argument (strict format), `kind` is a
    // short string (bluetooth.js whitelists the known kinds). Invalid → logged and dropped.
    /** @param {string} channel @param {unknown} payload */
    function takeBtTarget(channel, payload) {
        const p = plainObject(payload) ? payload : {};
        const kind = str(p.kind, 32);
        const mac = macAddress(p.mac);
        if (!kind || !mac) {
            log.warn(`${channel}: invalid payload dropped`);
            return null;
        }
        return { kind, mac };
    }

    ipcMain.on('bt-connect', async (event, payload) => {
        const t = takeBtTarget('bt-connect', payload);
        if (t) sendToRenderer('bt-device-changed', named(await bluetooth.performBtAction(t.kind, 'connect', t.mac, log)));
    });
    ipcMain.on('bt-disconnect', async (event, payload) => {
        const t = takeBtTarget('bt-disconnect', payload);
        if (t) sendToRenderer('bt-device-changed', named(await bluetooth.performBtAction(t.kind, 'disconnect', t.mac, log)));
    });
    // Forgetting a paired device = `bluetoothctl remove` (BlueZ disconnects it and drops the pairing); the push has `action: 'remove'`.
    ipcMain.on('bt-forget', async (event, payload) => {
        const t = takeBtTarget('bt-forget', payload);
        if (!t) return;
        const result = await bluetooth.performBtAction(t.kind, 'remove', t.mac, log);
        if (result.success) log(`BT device forgotten (${t.mac})`);
        sendToRenderer('bt-device-changed', named(result));
    });

    // Idle controller disconnect: sent by the renderer after `idleDisconnect` minutes of idleness. Every connected
    // BT gamepad; wired pads are not affected.
    ipcMain.on('disconnect-idle-controllers', async () => {
        try {
            const macs = await bluetooth.disconnectGamepads();
            log(`Idle controller disconnect: ${macs.length ? macs.join(', ') : 'no connected BT controller'}`);
        } catch (err) {
            log.warn(`Idle controller disconnect error: ${err.message}`);
        }
    });

    // Device discovery + pairing from the UI.
    ipcMain.on('bt-scan', async (event, payload) => {
        const kind = str(plainObject(payload) ? payload.kind : null, 32);
        if (!kind) { log.warn('bt-scan: invalid payload dropped'); return; }
        let found = null;
        try {
            found = await bluetooth.discoverDevices(kind, log);
        } catch (err) {
            log(`bt-scan error (${kind}): ${err.message}`);
        }
        sendToRenderer('bt-scan-result', { kind, ok: found != null, found: found || [] });
    });
    // Pairing: the agent's questions (PIN / passkey / code comparison / a code to type on the device) go out as `bt-pair-request`
    // (`{ kind, mac, type, code }`), the user's answer comes back on `bt-pair-respond` (`{ mac, accept, value }`). One pairing at a time.
    /** @type {{ mac: string, respond: (a: { accept?: boolean, value?: unknown }) => boolean } | null} */
    let pairSession = null;
    ipcMain.on('bt-pair', async (event, payload) => {
        const t = takeBtTarget('bt-pair', payload);
        if (!t) return;
        if (pairSession) {
            log.warn(`bt-pair: a pairing is already running (${pairSession.mac}), ${t.mac} dropped`);
            // the asking view waits for this device's answer (its row busy, its list locked): a failure releases it
            sendToRenderer('bt-device-changed', { kind: t.kind, success: false, action: 'pair', mac: t.mac, busy: true });
            return;
        }
        pairSession = { mac: t.mac.toUpperCase(), respond: () => false };
        try {
            const result = await bluetooth.performBtPair(t.kind, t.mac, log, {
                onSession: (s) => { pairSession = s; },
                onRequest: (req) => sendToRenderer('bt-pair-request', { kind: t.kind, mac: t.mac, type: req.type, code: req.code || null }),
            });
            sendToRenderer('bt-device-changed', named(result));
        } finally {
            pairSession = null;
        }
    });
    ipcMain.on('bt-pair-respond', (event, payload) => {
        const p = plainObject(payload) ? payload : {};
        const mac = macAddress(p.mac);
        if (!mac || !pairSession || pairSession.mac !== mac.toUpperCase()) {
            log.warn('bt-pair-respond: no pairing waits for this answer, dropped');
            return;
        }
        // the value is checked against the question's format in bt-agent-parse.js (`agentAnswerLine`) — here only its size
        pairSession.respond({ accept: p.accept === true, value: str(p.value, 16) || '' });
    });
}

module.exports = { registerBluetoothIpc };
