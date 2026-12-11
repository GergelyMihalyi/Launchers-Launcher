# Devices: Bluetooth, controllers, Wi-Fi

## Contents

- [Bluetooth](#bluetooth)
  - [PIN pairing](#pin-pairing)
  - [Forgetting a device](#forgetting-a-device)
  - [Controllers off when the launcher quits](#controllers-off-when-the-launcher-quits)
- [Controller identification and battery](#controller-identification-and-battery)
- [Which pad pressed the PS combo (evdev)](#which-pad-pressed-the-ps-combo-evdev)
- [Wi-Fi (`nmcli`)](#wi-fi-nmcli)

## Bluetooth

Headsets and controllers share one mechanism keyed by `kind` (`headset` → `Icon: audio-headset` / `audio-headphones` /
`audio-card` — headphones and speakers, `controller` → `input-gaming`). **One icon set (`DISCOVER_ICONS`) serves the search AND
the paired list:** BlueZ keeps the Icon it derived from the Class of Device after pairing, so a speaker the search offered used to
pair and then never show (the list filtered on `audio-headset` only, until 2026-12-09). `lib/bluetooth/bluetooth.js` returns the fresh device list as a
payload (it does not know about IPC); the IPC layer pushes `bt-device-changed`
(`{ kind, success, action, mac, name, devices }`, `action` ∈ `connect`/`disconnect`/`pair`/`remove`). The UI
renders from the returned list, not from the `success` flag.

Verified behaviour of `bluetoothctl` (all without sudo, as the normal user):

- `bluetoothctl devices Paired` lists *every* paired device (keyboards, TVs too). **Filter on the
  `Icon:` field of `bluetoothctl info`** — not on `Class:` and not on the name.
- Call `bluetoothctl connect <mac>` as a plain argument (a single command that returns on its own:
  ~1 s on success, ~5 s `br-connection-page-timeout` failure if the device is off). **Never**
  `bluetoothctl --timeout N connect …` (an interactive session that always runs the full N seconds).
  A rarer stuck case (`br-connection-busy`) can hang longer, hence the 12 s `execFile` timeout.
  A powered-off Xbox pad returns quickly with exit 0 while staying `connected: no`.
- Pairing from the UI: `discoverDevices` = `bluetoothctl --timeout 10 scan on` (exits by itself) → the not-yet-paired devices with
  the kind's icon from ONE `listBluezDevices` call (2026-12-09 — a scan finds every phone / TV around, and the earlier `devices` + an
  `info` per device spawned one `bluetoothctl` each); if that fails, the old `devices` → `info` batch → `isDiscoverCandidate`
  (`Paired: no` + the kind's `Icon:`);
  `performBtPair` = `pair` in a session with its own agent (PIN / passkey / code comparison work — see
  [PIN pairing](#pin-pairing)) → `trust` → `connect`.
- The `Battery Percentage:` line has the form `0xNN (NN)` and is parsed with `/Battery Percentage:\s*0x[0-9a-f]+\s*\((\d+)\)/i`; no match → no indicator.
- **The device list (`listBluetoothDevices`) is ONE `busctl` call, not `bluetoothctl`** (2026-12-08) — see
  [Device list in one D-Bus call](#device-list-in-one-d-bus-call) — the discovery's candidate list too. The scan, pairing and connect
  paths above still use `bluetoothctl`. Listing is cheap, so refresh on every panel open; no cache.
- **User-given names** (`btDeviceNames` config key, `lib/bluetooth/bt-device-names.js`): □ on a paired device in the Controllers /
  Bluetooth headphones view opens the on-screen keyboard (`set-bt-device-name` `{ kind, mac, name }` → the fresh named list as
  `{ ok, items }`). The names are laid over the `bluetoothctl` name **in the IPC layer** (`list-bt-devices` and the `bt-device-changed`
  push, its toast name included), so every consumer — the lists, the main-controller picker, the home badge, the low-battery toast —
  shows them without knowing about it; each entry also carries `btName` (the device's own name, shown dimmed next to a custom one) and
  `customName`. Keyed by MAC (survives re-pairing); an empty name or the device's own name removes the entry. A BlueZ `Device1.Alias`
  was rejected: lost on unpairing, and one more external format to verify. In the Controllers view a standalone PS is **not** "back"
  (○ still is): PS is held for **PS + □**, which there also jumps the focus onto the pressing pad's row (`focusBtDeviceRow`, exact
  evdev MAC only) — this is how you tell which physical pad to rename. After a `bt-device-changed` push the focus goes to the pushed
  MAC's row among **all** navigable rows (`btRowIndexFor`: paired → "Search" → found) — a failed pairing leaves the device in the
  found list, and clamping against the paired list alone put the retry ✕ on a paired controller (disconnecting it).
- **A connect / pairing outlives its view:** ○ leaves it running, and re-entering keeps `busyMac` (with its found row and a shown
  code) until its `bt-device-changed` push — clearing it let a second pairing start, which main refuses (one pairing at a time): it
  now answers that with a `{ success: false, action: 'pair', busy: true }` push (toast *Another pairing is running*), which releases
  only the refused row and leaves the running pairing's prompt alone.
- The BT trigger parses `gdbus monitor --system --dest org.bluez`: `lib/bluetooth/bt-trigger-parse.js`
  `parseConnectEvent(line)` accepts only a `PropertiesChanged` `{'Connected': <true>}` on
  `org.bluez.Device1`. The `matches_connect()` glob in `bin/launchers-launcher-bt-trigger.sh` is its
  bash mirror (the trigger must not depend on `node`); the sample lines are real captures.

### PIN pairing

`lib/bluetooth/bt-pair-session.js` runs one pairing as an **interactive `bluetoothctl` session**, `lib/bluetooth/bt-agent-parse.js`
reads its output and builds the answer lines (pure), `lib/bluetooth/bt-pair-steps.js` decides what each agent event means for the
session (`pairStep`: state + event → next state + write / ask / log / rescan timer / finish; pure, tested without a process). Verified against the BlueZ 5.88 sources (`client/main.c`, `client/agent.c`,
`src/shared/shell.c`, `src/agent.c`) and live on the machine (2026-12-05):

- **stdout and stderr are read separately**, each with its own unfinished line and a UTF-8 decoder (`readSegments`; 2026-12-08:
  one shared buffer glued a half line of one stream to the other's, so a stderr warning arriving mid-prompt could hide it).

- **Why a session:** `bluetoothctl pair <mac>` (a command-line argument = non-interactive mode) registers **no agent**, so BlueZ
  used the desktop's default agent (KDE's dialog, hidden behind the kiosk) or Just Works — a PIN device failed. Without arguments
  bluetoothctl is interactive **even on a pipe** (the mode depends only on `argc`), registers a **KeyboardDisplay** agent at start
  (`Agent registered`), and BlueZ asks the agent of the **`Pair` caller** (`agent_get(sender)`) — the desktop's default agent is not
  replaced and gets no question. Just Works devices (every pad and headset seen so far) are still auto-accepted (BlueZ accepts a
  `confirm_hint` request itself while *we* are bonding).
- **Flow:** wait for `Agent registered` → `pair <MAC>` → the agent's question → `bt-pair-request` push → the user's answer on
  `bt-pair-respond` → the next stdin line (`agentAnswerLine`) → `Pairing successful` / `Failed to pair: <error>`; then stdin EOF
  (bluetoothctl quits, the agent goes with it; SIGTERM only after `BT_SESSION_EXIT_GRACE_MS`). Finish on `close`, not `exit` (the
  last lines may still be in the pipe). One pairing at a time (`bluetooth-ipc.js`).
- **The questions** (each a fixed line, then a readline prompt; the next stdin line answers whatever prompt is held):

  | Line | Agent method | Event / UI |
  |---|---|---|
  | `Request PIN code` | RequestPinCode (legacy) | `pin` → on-screen keyboard, prefilled `0000` |
  | `Request passkey` | RequestPasskey | `passkey` → keyboard, ≤ 6 digits (`no` rejects) |
  | `Request confirmation` + prompt `[agent] Confirm passkey 004213 (yes/no):` | RequestConfirmation | `confirm` with the code → ✕ yes / ○ no |
  | `Request authorization` | RequestAuthorization | `confirm` without a code |
  | `[agent] PIN code: 1234` / `[agent] Passkey: 123456` | DisplayPinCode / DisplayPasskey | `display` (type it on the device) |
  | `Request canceled` | Cancel | `cancel` → the question / keyboard closes |

- **Gotchas:** a **PIN has no "no"** in bluetoothctl (every input is the PIN) → declining / an invalid PIN ends the session (BlueZ
  cancels). readline **drops a line starting with `#`** and an empty line → PINs are `[0-9A-Za-z]{1,16}`. The numeric-comparison
  code is only in the **prompt**, which has no line end and is **redrawn after every printed line** → the session reads the unfinished
  rest too, and asks only once per `Request confirmation`. **Every status pattern is anchored** at the segment start: a nearby
  device's name is printed (`[NEW] Device <mac> <name>`) and must not count as "Pairing successful". The framing (prompt redraws,
  `\r` erases, colours) is the same with `TERM` unset / `dumb`.
- **The device forgotten since the scan:** BlueZ drops an unpaired, discovered device 30 s after discovery stops (`TemporaryTimeout`) →
  `Device <mac> not available` → one `scan on` for at most `BT_PAIR_RESCAN_MS`, `[NEW]`/`[CHG] Device <mac>` → `scan off` + `pair` again.
  Verified live with a non-existent MAC.
- **Timeouts:** BlueZ waits 60 s for an agent answer (`REQUEST_TIMEOUT`), bluetoothctl's own D-Bus call 300 s → the session ceiling is
  `BT_PAIR_SESSION_TIMEOUT_MS` (90 s).
- **Renderer:** `renderer/settings/devices/settings-bt-pair.js` — a PIN / passkey opens the keyboard (an invalid entry reopens it with the text
  kept), a code to compare / to type is a block under the list (`btPairPromptHtml`, `role="alert"`); ✕ / ○ answer a comparison
  (`handleBtPairInput` takes the frame). A question arriving after the subview was left is declined at once. The pair push carries
  `canceled` (→ "pairing cancelled" instead of "failed").
- **Format alarm:** `checkParsed('bluetoothctl-agent', …)` when no `Agent registered` line was seen; probe in
  `tools/capture-host-output.js` (`sh -c 'sleep 2 | bluetoothctl'`). Not machine-tested with a real PIN device yet
  ([open-items](open-items.md#waiting-for-a-machine-test)).

### Forgetting a device

△ on a paired device in either BT subview (2026-12-10; `renderer/settings/devices/settings-bt-forget.js`, the Wi-Fi forget's pattern):
the 1st △ arms the row (`createArm`, 3 s, the row `.armed` with *AGAIN △: FORGET*; ▲▼ / ✕ / □ / ○ drop it), the 2nd sends
`bt-forget { kind, mac }` → `performBtAction(kind, 'remove', mac)` = **`bluetoothctl remove <mac>`** (BlueZ `RemoveDevice`: disconnects
and deletes the pairing and its keys) → the usual `bt-device-changed` push with `action: 'remove'`. Verified on the machine (BlueZ
5.88): a MAC BlueZ does not know prints `Device <mac> not available` and exits 1 → the failure toast.

- **The toast name comes from the renderer's old list** (`bt-pushes.js` `knownName`): the device is gone from the fresh list, so main's
  `name` falls back to the MAC.
- **The last pad is refused at once** (no arming, a toast): a *connected* controller while the Gamepad API sees at most one pad —
  forgotten, nothing would be left to navigate with, and pairing another one needs input. A disconnected pad, one of several, or a
  headset may go. A Steam Input virtual pad counts as a second pad (the Gamepad API cannot tell).
- **A forgotten main controller → "any controller"** (`afterBtForget`, through `set-pref`, so the sidecar and the open views follow): the
  BT trigger starts the launcher only for the main controller's MAC, and a pad gone for good would silently end the autostart.
- **The user-given name stays** (`btDeviceNames` is keyed by MAC on purpose: re-pairing the same device gets it back).

### Controllers off when the launcher quits

`disconnectOnExit` pref (default on; Settings → Controllers → *Turn off controllers when the launcher closes*, user request 2026-12-10):
every **user quit** — ○ held (the TV-mode exit, `exit-tv-mode`), PS + ○ and the system menu's Quit (`quit-launcher`; the keyboard Esc and
the fatal overlay's Quit too) — first runs `disconnectGamepads()` (`bluetoothctl disconnect` for every connected `input-gaming` device;
BT has no power-off command, the disconnect is the "turn off"; a USB-wired pad is untouched), then quits.

- **One place:** `lib/bluetooth/quit-disconnect.js` `createUserQuit` wraps main's `quit` once in `registerDevicesIpc`
  (`lib/ipc/ipc-groups.js`), so the TV-mode handlers and the system-power handler get the same quit. The TV-mode exit no longer has its own
  gamepad step (`exitTvModeCleanup` = monitor + audio): before 2026-12-10 it always disconnected, while PS + ○ / the menu never did — the
  default `true` keeps the ○ hold's behaviour.
- **Never blocks the quit:** the pref is read at the quit; the disconnect is bounded by `QUIT_GAMEPAD_TIMEOUT_MS` (8 s, normally well under
  1 s), a failure is only logged (`quit: controller disconnect failed: …`), and a repeated request gets the running quit (one disconnect).
- **Not a quit:** a relaunch (self-update, restart — `relaunch()` goes through `app.exit()`), a crash, the window closed by the desktop
  (`window-all-closed`) or a session logout leave the controllers alone.

## Controller identification and battery

- Type detection is shared between main and renderer in `shared/controller-id.js` (`classifyController`:
  Sony `v054C` → `p0CE6` DualSense else DualShock; Microsoft `v045E` → Xbox; then name fallback).
  Never re-implement the vendor/product logic. Button glyph sets come from `CONTROLLER_SYMBOLS` /
  `controllerSymbols(type)` (Sony and unknown → `playstation`; `nintendo` is a placeholder that
  `classifyController` does not yet return — the A/B swap must be measured on a real pad).
- Battery: BlueZ's `org.bluez.Battery1` (`Battery Percentage:` in `bluetoothctl info`) exists only for connected devices with a GATT
  Battery Service (or a BlueZ battery provider) — the **Xbox** pad has it, the **DualSense / DualShock 4 over BT do not**. Their
  battery comes from the `hid-playstation` kernel driver as the power supply `/sys/class/power_supply/ps-controller-battery-<mac>`
  (lowercase, with colons; `capacity` = the %), which is exactly what **UPower** reads. So `listBluetoothDevices('controller')` fills
  the gap for a connected pad in this order: `Battery1` → the kernel power supply (`lib/bluetooth/sysfs-battery.js`: the MAC in the
  supply's name — `ps-controller-battery-`, `sony_controller_battery_`, `nintendo_switch_controller_battery_`, the generic
  `hid-<mac>-battery` — else the `HID_UNIQ=` of its `device/uevent`; **never `HID_PHYS`, that is the host adapter's address**) →
  one `upower -d` dump (`parseUpowerBattery`, the normalised MAC on the `serial:` line) **only** if a matching supply has no
  `capacity` number (`capacity_level` only) or sysfs is unreadable. A pad with no supply and no `Battery1` gets no `upower` call —
  UPower's only sources are these two. Neither → no indicator.
- **The home-screen badge settles after a change:** a pad appearing / going and a BT connect / disconnect poll at once AND again after
  1.5 s and 5 s (`scheduleControllerSettlePolls`, `renderer/controller/controller-status.js`). BlueZ, the kernel (its power supply)
  and Chromium follow each other a moment apart; a poll in between saw a half-gone pad — BlueZ still "connected" with the battery
  already gone, or Chromium still listing a pad BlueZ dropped — and that battery-less chip stayed until the next 30 s poll (seen on
  the machine, 2026-12-08).
- An Xbox pad that BlueZ hands over without its ids (`0000:0000`) is unmapped in Chromium — remapped in the renderer:
  [input.md](renderer/input.md#pads-chromium-does-not-recognize).
- A USB-cabled pad is invisible to `bluetoothctl` but present in the renderer's Gamepad API; the
  Controllers sub-view shows the surplus (`gamepads − connected BT devices`) as a read-only block,
  because a pad without a MAC cannot be matched exactly.

### Device list in one D-Bus call

The renderer polls `list-bt-devices` 'controller' every 30 s forever (`renderer/controller/controller-status.js`, the header battery
chip), also with no pad connected. It used to cost `bluetoothctl devices Paired` + one `bluetoothctl info` per paired device (9 on the
machine) + a `upower -d` for a connected DualSense / DualShock. `lib/bluetooth/bluez-objects.js` now asks BlueZ once:
`busctl --json=short call org.bluez / org.freedesktop.DBus.ObjectManager GetManagedObjects` (system bus, `LC_ALL=C`) — every
`Device1` (`Address`, `Name`, `Icon`, `Paired`, `Connected`, `Modalias`) and its `Battery1.Percentage` in one process.

- **The returned list is identical** to the `bluetoothctl` path (verified on the machine for both kinds: same entries, same order —
  bluetoothctl itself reads BlueZ's `GetManagedObjects`, so the order is BlueZ's; `name` = `Name`, else the MAC; `type` from
  `Modalias` + name). Only the paired devices of the kind's `Icon` are listed. One difference by design: with two adapters a device
  is listed once (the first copy), bluetoothctl lists only the default adapter's.
- **Fallback:** the parser (`parseBluezOutput` → `parseBluezObjects`) never throws — non-JSON text, another shape or a malformed
  entry parses to nothing (`test/tools/host-output-robustness.test.js` fuzzes it as a JSON probe) —, and `listBluezDevices` throws when
  `busctl` fails (missing, no system bus) or the output holds no `org.bluez.*` object at all (a running BlueZ always has
  `/org/bluez`); `listBluetoothDevices` then runs the old `bluetoothctl` path. **BlueZ not on the bus at all** (busctl's
  `org.bluez was not provided` / `ServiceUnknown` / `NameHasNoOwner` / a failed activation — a PC without an adapter:
  `bluetooth.service` has `ConditionPathIsDirectory=/sys/class/bluetooth`) is **no devices**, not a fallback: `bluetoothctl` would
  only wait for the daemon until the 8 s timeout, on every 30 s poll (2026-12-09). A parser problem never shows as "no devices". An unparsable output also raises the format alarm
  (`checkParsed('bluez-objects', …)`; probe + Fedora 45 KDE sample in `tools/capture-host-output.js`, whose MAC redaction also
  covers BlueZ's `dev_AA_BB_…` path form, and `Name` / `Alias` — the adapter's is the host name — become `Device-N`). A busctl
  that cannot reach BlueZ is not a format change, so no alarm; the `[resources]` log line's spawn counts show `bluetoothctl info`
  again if the fallback is in use.
- **Measured (2026-12-08, this machine, 9 paired devices, a DualShock 4 connected; CPU per call = the node process + its children +
  the woken `bluetoothd` / `dbus-broker` / `upowerd`):** the old path **~80 ms** (the 10 `bluetoothctl` runs ~68 ms — each client
  builds its own BlueZ proxy, ~13 ms of it in `dbus-broker` — + `upower -d` ~9.5 ms), the new one **~4.4 ms** (busctl ~3.9 ms + the
  sysfs read), wall time 31 → 4 ms. At one poll per 30 s: ~0.27 % → ~0.015 % of a core. With nothing connected the same single
  busctl call runs — there is nothing left to skip (the battery step runs only for a connected pad BlueZ has no battery for).

## Which pad pressed the PS combo (evdev)

The Gamepad API gives no MAC, but the kernel puts the BT MAC into the input device's sysfs `uniq`
field (`hid-playstation` / `xpad`), and logind's `uaccess` ACL makes `/dev/input/eventN` readable by
the user (the `/sys/class/leds/*` lightbar is root-only). `lib/evdev/evdev-pads.js` (the watcher: fds, drain, hotplug;
its pure side — the `input_event` records, the capability bits, the `uniq` MAC, the per-pad button state and the combo / hold
decisions — is `lib/evdev/evdev-pad-state.js`; the sysfs listing `lib/evdev/evdev-sysfs.js`):

- `listGamepadInputs()` (`evdev-sysfs.js`) keeps devices with `BTN_GAMEPAD` + `BTN_MODE` (drops the DualSense motion
  sensors / touchpad sub-devices); `pickComboPad` = PS pressed now + any face button (0x130–0x134)
  within 600 ms on exactly one device (the position ↔ code mapping differs by driver, hence no
  specific button).
- **Read with an `O_NONBLOCK` fd and a main-thread `fs.readSync` drain every 50 ms (until EAGAIN).
  Never `fs.createReadStream` on a char device** — a libuv threadpool thread would sit blocked
  forever. No worker needed. `ENODEV` closes the fd. It never grabs the device, so the Chromium Gamepad API is undisturbed.
  The drain interval stays 50 ms: a slower one risks the kernel's per-client evdev buffer overflowing under constant stick events.
  **With no pad open the loop does not tick every 50 ms** (2026-12-09): it sleeps until the next rescan is due (the 30 s safety one;
  2 s without inotify), and a hotplug event (`onDevEvent`) or a `resolveComboPad()` that opened a pad wakes it — the main process
  no longer wakes 20 times a second on a PC whose pads are all off.
- **Hotplug = an inotify watch on `/dev/input`** (`fs.watch`, `persistent: false`; 2026-12-08 — it was a `/sys/class/input` rescan
  every 2 s). An `eventN` node created / removed (`rename`) → a rescan on the next drain tick (a burst of nodes = one rescan) + a
  follow-up rescan `SETTLE_RESCAN_MS` (1 s) later; a safety rescan every `SAFETY_RESCAN_MS` (30 s) against a missed event. Observed on
  the machine with a uinput virtual pad: the node appears (`rename`) **with the open failing `EACCES` for ~55 ms**, then udev's
  mode / uaccess ACL changes arrive as `change` events on that node and the open succeeds. So a `change` triggers a rescan **only on a
  gamepad node the last rescan could not open** (`unopened`) — a `change` is also every write to an open node (rumble, LEDs), which
  is ignored, like `js*` / `mouse*` / `by-id`. A failed open during the settle window is not logged; if it still fails at the
  follow-up, `cannot open` is logged once per appearance (`failedPaths`, pruned when the node goes away). If `fs.watch` throws (no
  inotify, `ENOSPC` watches) or fails later (`error`, the watched folder removed), the old 2 s rescan takes over (logged once). In
  steady state the folder sees no events at all (15 s observed). End-to-end on the machine (a uinput pad via `python-evdev`): opened
  within ~100 ms of appearing, no error line; removed → closed. **Measured (2026-12-08, 90 s / 120 s runs in isolation, the real
  `/sys` + `/dev`, a DualShock 4 open):** one sysfs rescan (68 input entries) ≈ 0.5 ms CPU; the watcher **~0.145–0.15 % → ~0.10–0.12 %
  of a core**, within noise of the drain alone (~0.11 %) — what is left is the 50 ms drain timer.
- Facts verified on the machine (2026-09-24): `/sys/class/input/inputN/uniq` holds the controller's **BT MAC** (hid-playstation; `xpad` / `hid-microsoft`
  do the same for BT Xbox) — also on the `Motion Sensors` / `Touchpad` sub-devices, which must be filtered out; the button node's `/dev/input/eventN` has
  ACL `user:<name>:rw-` (logind `uaccess`), so reading needs no sudo and does not grab the device. evdev codes on hid-playstation: PS = `BTN_MODE` (0x13c),
  Circle = `BTN_EAST` (0x131), Triangle = `BTN_NORTH` (0x133), Square = `BTN_WEST` (0x134); the position ↔ code assignment differs per driver (xpad's X is
  `BTN_NORTH`), which is why the match accepts any face button.
- Alternatives rejected: a worker thread for the reads (a `createReadStream` thread would sit blocked and the default libuv pool has only 4 threads; the
  non-blocking drain needs none); detecting the combo in main and pushing `controller-combo` (the renderer must mask ○/△/□ anyway, so the detection would
  exist twice); Gamepad-API-only identification (two identical DualSenses are indistinguishable there); flashing the physical lightbar
  (`/sys/class/leds/*:rgb:indicator` is root-only and a raw output report over `/dev/hidraw*` is CRC-protected over BT and type-specific — too fragile). The
  pressing pad rumbles instead (`vibrationActuator` on the exact `padIndex`, always accurate).
- Started at app ready and when the launcher is shown; stopped on quit. While a game is in front (the launcher
  behind it or hidden), it keeps running **only for the PS + Select force close** (`forceCloseCombo` pref on, the
  default). The same drain then tracks `BTN_SELECT` (0x13a: DualSense Create / Xbox View) and
  `checkHoldCombo()` fires `onHoldCombo` after a 2 s hold (`HOLD_COMBO_MS`, a hold time, so not in
  `lib/timings.js`) — [launching.md](launching.md#force-close-combo-ps--select). With the pref off,
  it stops on hide as before. IPC: `resolve-combo-pad`.

## Wi-Fi (`nmcli`)

`lib/network/wifi.js` (the pure parsers / validators / `redact`: `lib/network/wifi-parse.js`), Settings → Power and network →
Wi-Fi. `createWifi({ exec, log })` takes an
injectable `exec` (tests drive the whole connect flow with a fake `nmcli`). IPC: `list-wifi`
(`{ rescan: true }` fresh scan / `{ cached: true }` cached / `{}` auto),
`connect-wifi` (`errorKey` ∈ `badPassword`, `badPasswordFormat`, `needPassword`, `notFound`,
`unsupported`, `denied`, `timeout`, `failed`), `set-wifi-radio`, `forget-wifi`. Verified on NM 1.52:

- **`LC_ALL=C.UTF-8`, not `C`.** The Hungarian locale translates even the terse `ACTIVE` field
  (`igen`/`nem`), but plain `C` mangles accented SSIDs into `?`. (The `pactl` `LC_ALL=C` habit is the
  wrong pattern here.)
- In terse mode (`-t`) `:` inside a field is escaped as `\:` and `\` as `\\` (`splitTerse`); the
  detailed `connection show` values are not escaped.
- **Profile name ≠ SSID.** Saved networks are matched through each profile's `802-11-wireless.ssid`
  (`parseSavedSsids`). A saved network is joined with `connection up uuid <saved>` (stored password);
  if that fails the renderer asks for a password with the on-screen keyboard and runs
  `device wifi connect <ssid> password <pwd>`.
- Permissions (`network-control`, `settings.modify.own`, `enable-disable-wifi`) are granted in the
  active local session with no polkit agent.
- **After a failed connect** the newly created (wrong-password) profile is deleted — autoconnect
  would otherwise keep trying it — and if the previous Wi-Fi connection dropped meanwhile,
  `connection up uuid <previous>` restores it. This matters on a Wi-Fi-only machine.
- **⚠️ The password is a command-line argument**, so an `execFile` error's `err.message` contains it
  verbatim. **Never log `err.message` or the args — only the redacted first line of stderr**
  (`test/network/wifi.test.js` guards this). The brief exposure in `/proc/<pid>/cmdline` is an accepted
  trade-off on a single-user kiosk.
- Hidden network: "＋ Hidden network…" asks for SSID then (masked) password and connects with
  `hidden yes`, skipping the list-based checks. △ on a saved network forgets it (two-step, 3 s; ▲▼, ○ and re-entering drop the
  armed △): every profile of that SSID is deleted, the connection is dropped if active.
- **A connect outlives its view:** ○ leaves it running, and re-entering keeps `busySsid` (the list locked, "..." on the row) until
  its answer — a second connect beside it let the first one's failure cleanup (`prevUuid`) restore the old network over the new choice.
- **The focus follows the network, not the row index** (`wifiRowKey`/`wifiFocusIndex`): the list is
  re-sorted on every reload (the active network first), and with an index-based focus a successful
  switch left the focus on the previous, now "saved" network — it looked like the switch did not
  happen, and the next ✕ switched back (seen on the laptop: MB → MB_5GHz → MB … in the log). After a
  successful connect the focus moves to the newly active network.
- **Opening is instant:** the "Searching for networks..." indicator shows immediately, then
  `list-wifi { cached: true }` (`--rescan no`, NetworkManager's last result, ~40 ms), then a background
  refresh (`--rescan auto` — a fresh scan if the last one is older than ~30 s, **~6 s on the laptop**;
  the subview looked empty meanwhile). Navigation works during the background refresh (`refreshing`);
  only the explicit "Rescan" / radio-on is blocking (`scanning`). A `loadSeq` counter drops stale
  responses. **The connect looks the network up in the cached scan too** (`--rescan no`, 2026-12-09 — the user picked it from that
  list); only a network missing there waits for an `auto` scan (it could cost ~6 s before the connect even started).
- **Failed connect feedback:** besides the toast, the reason is shown on the network's row for 8 s
  (`.wifi-error-tag`), and a typed password that was wrong / too short / timed out reopens the masked
  keyboard with the error in its title (`wifiRetryWithPassword`; the connect flow is `renderer/settings/devices/settings-wifi-connect.js`, the
  list `settings-wifi.js`). Rejections before any `nmcli`
  connect call (`badPasswordFormat`, `notFound`, `unsupported`, `needPassword`) are logged too
  (`Wi-Fi connect rejected (ssid="<name>"): <key>` — never the password; every Wi-Fi log line marks its network this way, `ssidTag`,
  so a bug report can hide it — [infrastructure.md](infrastructure.md#bug-report-package)).
- Not supported: WPA-Enterprise (802.1X — the UI says so; profile editing cannot be validated on
  the available machines).
