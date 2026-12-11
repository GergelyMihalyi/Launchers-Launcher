# Testing in virtual machines

How to try Launchers Launcher on other distros and desktops (GNOME / KDE, Wayland / X11) on the development machine without
touching its own install: one VM per distro under libvirt / virt-manager, the working tree moved in as a git bundle, and a manual
checklist. It complements the [install smoke test](testing.md#install-smoke-test-in-containers), which covers the packages, Node and
`npm test` in containers but has no graphics, no session and no systemd.

**Status (2026-12-07):** the git-bundle transfer is verified on the dev machine: a clone the way `get-launchers-launcher.sh` makes
it gets `main` tracking `origin/main`; after the bundle is re-created with a new commit, `git fetch` sees it and `git pull --ff-only`
applies it (the calls of the Update view, `lib/update/self-update.js`). The virt-manager steps have **not** been run end to end on
this machine yet: correct this page on the first run wherever the UI differs.

## What a VM can and cannot show

| Testable in a VM | Not (or not meaningfully) |
|---|---|
| `get-launchers-launcher.sh` + `install.sh` on a fresh system: packages, Node, Flathub, `.desktop`, units, watcher | CEC, a real TV, TV hotplug (no `/dev/cec*` in the guest) |
| first start, the setup wizard, Diagnostics (desktop, session, GPU status, missing packages) | colour, HDR, VRR, refresh-rate behaviour |
| the desktop backends: window activation, foreground guard, Do not disturb, display switch (two virtual heads), audio output switch (two sound devices) | performance: CPU / VRAM numbers, frame pacing (virgl is not the real GPU path) |
| launch → wait behind the app → return, the menu icon, PS + Select (a USB-redirected pad) | Vulkan games, DXVK / Proton, frame generation: virgl gives the guest OpenGL only, Vulkan falls back to the CPU (lavapipe) at best |
| Wayland vs X11 (one VM, two login sessions) | Bluetooth, unless a USB Bluetooth adapter is passed to the guest |
| self-update + rollback, crash restart, uninstall | the NAS / NFS cases (possible, but a setup of its own) |

Run the checklist once on a **Fedora KDE** VM first: it is the dev machine's platform, so whatever fails there is a VM artefact (or a
bug the real machine has too); what fails only on another VM belongs to that distro / desktop.

## 1. Host setup (Fedora, once)

```bash
ls -l /dev/kvm                          # must exist (KVM)
sudo dnf install @virtualization        # libvirt, QEMU/KVM, virt-manager, virt-viewer
sudo systemctl enable --now libvirtd
sudo usermod -aG libvirt "$USER"        # virt-manager without a password prompt — log out and back in
mkdir -p ~/ll-vm                        # the bundle and the bootstrap script go here
ls ~/.ssh/id_*.pub || ssh-keygen -t ed25519
```

- Download the ISOs anywhere (e.g. `~/Downloads`). The system libvirt runs QEMU as the `qemu` user, which cannot read the home
  folder: at *Finish* virt-manager offers to fix the path's search permission — answer yes.
- Quit the host's own launcher while testing: it is fullscreen, and it reads the pad until the pad is redirected into the VM.

## 2. Creating a VM (virt-manager)

1. *File → New Virtual Machine → Local install media* → the ISO; the OS is usually detected (otherwise pick the closest entry).
2. Memory **8192 MiB**, CPUs **4**, disk **40 GiB** (qcow2, grows as used).
3. A name such as `ll-fedora-gnome`, network *NAT* (the default), tick **Customize configuration before install**, *Finish*.
4. In the customise window:
   - *Overview*: Chipset **Q35**, Firmware **BIOS**. virt-manager's snapshots are libvirt internal snapshots, which libvirt may
     refuse for a UEFI (pflash) VM. If a distro must boot UEFI, use *Clone* instead of snapshots (section 3).
   - *CPUs*: tick **Copy host CPU configuration**.
   - *Video*: Model **Virtio**, tick **3D acceleration**.
   - *Display Spice*: Listen type **None**, tick **OpenGL**, render node: the AMD card.
   - Keep the defaults: *Sound ich9*, the *spice* channel (clipboard, display resize), the USB redirectors.
   - *Begin Installation*.
5. Install the OS: a normal user with sudo, **no** automatic login (the kiosk autologin is a test of its own), the desktop from the
   [matrix](#4-distro-matrix).

With OpenGL and *Listen type None* the console only works locally (virt-manager's window, `virt-viewer --attach`). If the guest
desktop shows a black screen or crashes with 3D on, turn off *3D acceleration* and *OpenGL*: the guest then renders on the CPU
(llvmpipe) — slower, still fine for everything except the GPU checks.

## 3. Preparing the guest (once per VM)

In a guest terminal:

```bash
# 1) all updates, then reboot
sudo dnf upgrade --refresh                     # Fedora
sudo apt update && sudo apt full-upgrade       # Debian / Ubuntu
sudo pacman -Syu                               # Arch-based

# 2) an SSH server, so the host can copy files in and logs out
sudo dnf install openssh-server && sudo systemctl enable --now sshd   # Fedora
sudo apt install openssh-server                                      # Debian / Ubuntu (starts by itself)
sudo pacman -S openssh && sudo systemctl enable --now sshd           # Arch-based

# 3) the guest's address on the libvirt NAT network
ip -4 -br addr | grep 192.168.122
```

- **Do not** install git, Node, flatpak or ncat by hand: installing them is part of the installer test.
- Clipboard and auto-resize need `spice-vdagent` in the guest (preinstalled on most desktops; Arch-based: `sudo pacman -S
  spice-vdagent`).
- Set the guest to **1920×1080** in the desktop's display settings and show the VM fullscreen (*View → Fullscreen*): the launcher is
  laid out for a TV. Ctrl + Alt releases the keyboard / mouse grab.

On the host, once per VM: `ssh-copy-id <user>@<guest-ip>` (key login from then on).

Then shut the guest down and take a snapshot named `clean` (VM window → *View → Snapshots* → **+**). Every test run starts from it
(*Run selected snapshot*). A UEFI VM instead: right-click the shut-off VM → *Clone*, test in the clone, delete it with its storage
afterwards.

## 4. Distro matrix

| VM | ISO / install | Sessions to test | What it adds |
|---|---|---|---|
| **Fedora KDE Plasma** (reference) | the Fedora KDE edition | Plasma Wayland | the dev machine's platform → separates VM artefacts from distro bugs |
| **Fedora Workstation** | the Workstation edition | GNOME Wayland | GNOME on Wayland, the largest unverified area ([platforms.md](platforms.md#verified-where-as-of-the-last-record)) |
| **Debian 13** | netinst; tasksel: KDE Plasma (and GNOME, if both are wanted) | Plasma Wayland + X11, GNOME on Xorg | apt, the per-user Node download (Debian's Node is 20), the X11 sessions |
| **Ubuntu 26.04 LTS** (Kubuntu for Plasma — 24.04's Plasma 5 is not supported) | the desktop ISO | GNOME Wayland | apt through `ID_LIKE`, no flatpak preinstalled, the AppArmor user-namespace restriction (below) |
| **EndeavourOS** | the ISO, online install, KDE | Plasma Wayland | pacman, the newest packages |

Immutable distros (Bazzite, SteamOS, Fedora Atomic) are outside `install.sh`'s package step (`--no-packages` at best) — not a target yet.

**Ubuntu — likely first-start failure:** Ubuntu restricts unprivileged user namespaces through AppArmor
(`kernel.apparmor_restrict_unprivileged_userns`); an Electron binary run from a home folder without an AppArmor profile then aborts
at start with a SUID sandbox / `chrome-sandbox` error, because Chromium cannot set up its sandbox. The launcher has no handling for it
(no profile, no sandbox switch). If it happens, keep the exact stderr line (the watcher log, or `npm start` in a terminal): that is
a real finding for [open-items.md](open-items.md), not a VM artefact.

## 5. Moving the working tree in

On the host, in the repo (the bundle holds the **committed** `main`; uncommitted changes are not in it):

```bash
git bundle create ~/ll-vm/launchers-launcher.bundle HEAD main
cp get-launchers-launcher.sh ~/ll-vm/
ssh <user>@<guest-ip> mkdir -p ll-vm && scp ~/ll-vm/* <user>@<guest-ip>:ll-vm/
```

In the guest, one of two ways:

- **A — like the one-liner** (the fresh-install test; asks for git if it is missing, then for the folder — Enter =
  `~/launchers-launcher` — clones, and runs `install.sh`):

  ```bash
  LAUNCHERS_LAUNCHER_REPO="$HOME/ll-vm/launchers-launcher.bundle" bash ~/ll-vm/get-launchers-launcher.sh
  ```

- **B — by hand** (needs git):

  ```bash
  git clone ~/ll-vm/launchers-launcher.bundle ~/launchers-launcher
  cd ~/launchers-launcher && ./install.sh --dry-run && ./install.sh
  ```

The clone's `origin` is the bundle file, so the self-update works against it: after a new host commit, re-create the bundle, copy it
over the guest's copy (the `scp` above), and Settings → System → Update finds the commit. A branch instead of `main`: `git bundle
create … <branch>` and `git clone -b <branch> …` (way B). The real one-liner (`curl … | bash`, README) only once the public repo is
public.

Logs to the host: `scp '<user>@<guest-ip>:.local/share/launchers-launcher*.log' <folder>/` (the launcher, the watcher and the
Bluetooth trigger logs).

## 6. Controller and extra hardware

- **DualSense on a USB cable:** plug it into the host, then in the VM window *Virtual Machine → Redirect USB device* → the Sony
  device. The host loses it until it is released there. In the guest it is a USB pad, so the Bluetooth trigger does not apply. A
  permanent alternative: *Add Hardware → USB Host Device* (attached at every VM start).
- **No pad:** the keyboard fallback (arrows, Enter / Space, Esc = back).
- **Bluetooth** (pairing, *Start on controller connect*): pass a USB Bluetooth adapter the same way. `lsusb` shows whether the host's
  own adapter is a USB device; passing that one takes Bluetooth away from the host while the VM runs.
- **Two monitors** (display switch, startup display, Couch mode) — *not tried yet*: with the VM shut off, *Video Virtio → XML*, add
  `heads="2"` to `<model>`. The guest gets `Virtual-1` / `Virtual-2`; `virt-viewer --attach -c qemu:///system <vm>` shows the
  second head (*View → Displays*).
- **Two audio outputs** (Audio output, Startup display & audio) — *not tried yet*: *Add Hardware → Sound*, a second model (e.g.
  `usb`); both reach the host through Spice.

## 7. Checklist

What to do → what must happen. The IDs are for reporting ("L3 fails on Ubuntu"). Run a VM's sections in order, from the `clean`
snapshot; *(GNOME)* / *(KDE)* / *(X11)* mark the lines that apply to one desktop or session only. Test apps: **RetroArch** (Flathub,
fullscreen — if its window is black, set its video driver to `gl`) and **Heroic** (Flathub, windowed, can close to the tray).

### Install (I)

- **I1** Way A from `clean` → git is installed after one question (if missing), the folder question, the clone, then `install.sh`.
- **I2** `install.sh` asks **once** for the missing packages (the list names the distro's own packages) → installed with sudo. If
  the distro's Node is older than `engines.node` (Debian 13), a second question downloads Node into
  `~/.local/share/launchers-launcher/node` without sudo.
- **I3** `flatpak remotes --user` lists `flathub`.
- **I4** The auto-start question answered **yes** → sudo for the watcher: `/usr/local/bin/launchers-launcher-watcher.sh` exists;
  `systemctl --user status launchers-launcher-watcher.service` is active (the Bluetooth trigger unit: note its state without an
  adapter).
- **I5** The app menu has *Launchers Launcher* with the rocket icon; starting it there brings the launcher up.

### First start (S)

- **S1** The splash, then the setup wizard: fullscreen, from the first frame, no desktop frame around it. The `[startup]` line in
  `~/.local/share/launchers-launcher.log` gives the start time.
- **S2** The wizard with the pad (and once with the keyboard): launchers, controller, keyboard layout, game folder, *Done*; □ on
  *Done* installs the chosen Flatpaks (the % rises, then the success toast).
- **S3** Settings (Select) → System → *Diagnostics*: the desktop (KDE / GNOME) and the session (Wayland / X11) are right, the GPU
  status is hardware (with 3D on — note a software / fallback status), no missing required package.
- **S4** The pad: D-pad and left stick move, ✕ selects, ○ goes back, L1 / R1 change the volume, Start = system menu, PS alone does
  nothing.

### Launch and return (L)

- **L1** RetroArch's tile → the loading screen, then RetroArch in front; no desktop frame in between.
- **L2** During it: holding ○, ✕, Select and Start do nothing in the launcher (RetroArch keeps running, no Settings behind it later).
- **L3** Quit RetroArch from its menu → "BACK TO THE LAUNCHER..." with no desktop flash, the home screen ~0.3 s after the process
  ended; the pad works at once, with no stale press (no overlay, no PS combo firing).
- **L4** PS + Select held for 2 s during RetroArch → it closes, the launcher comes back without a "failed launch" toast.
- **L5** During RetroArch, the app-menu icon → the launcher comes forward; *Back to the game* → RetroArch in front; quitting it shows
  no desktop either. *(GNOME)*: no window activation there, so *Back to the game* hides the launcher instead ("COULD NOT ACTIVATE
  THE GAME WINDOW — LAUNCHER HIDDEN").
- **L6** Heroic's tile → Heroic's window with the launcher's screen around it. With Heroic's *Exit to System Tray* on, close its
  window → the home screen within ~3 s (not 45 s); *Back to the game* then says "THE GAME HAS NO WINDOW — …" and the launcher
  stays.
- **L7** Click another window on the desktop so the launcher loses the focus, then ✕ on a tile with the pad → the launcher takes the
  focus first; holding ○ cancels the launch.

### Desktop integration (D)

- **D1** *Always on top* on: in a guest terminal `sleep 10; <the desktop's terminal app>`, switch to the launcher → when the new
  window opens, the launcher takes the front back within ~1 s. With *Always on top* off, the new window stays above.
- **D2** With the launcher running, start it again from the app menu → the running one comes forward, no second window.
- **D3** *Do not disturb while playing* on: `sleep 20; notify-send test` in a terminal, launch RetroArch → no banner during the game;
  after the return banners show again. *(GNOME)*: `gsettings get org.gnome.desktop.notifications show-banners` is `true` again
  after the return.
- **D4** *(X11)* Log in to the X11 session (Debian: *Plasma (X11)*, *GNOME on Xorg*) → the launcher starts, Diagnostics says X11;
  L1–L4 again.

### Outputs (O) — two heads / two sound devices

- **O1** Settings → Couch mode → *Startup display & audio* lists `Virtual-1` / `Virtual-2` and the audio devices. ✕ on `Virtual-2` →
  the picture moves, the "Keep this display? Reverting in N s" bar shows; let it expire → the old layout returns; again and confirm
  → it stays.
- **O2** Quit (PS + ○) and start from the app menu → the launcher comes up on `Virtual-2`, fullscreen, the splash from its first
  frame; the log's `[startup]` line has `windowCreated` before `outputsApplied`.
- **O3** The Couch mode exit (hold ○) → the desktop layout is restored. *(GNOME)*: GNOME's own "keep these settings" dialog does
  not appear.
- **O4** *Audio output*: switch between the two devices → `pactl get-default-sink` follows; L1 / R1 change the chosen one.
- **O5** No `/dev/cec*` in the guest → no CEC attempt in the log.

### Update, restart, uninstall (U)

- **U1** A new commit on the host → re-bundle, `scp` → Settings → System → *Update* shows it → apply → the launcher restarts on it
  (`git -C ~/launchers-launcher log -1`).
- **U2** `kill -KILL "$(pgrep -o -f node_modules/electron/dist/electron)"` → the watcher starts the launcher again at once; more than
  5 crashes within 60 s → it stops restarting and waits (the watcher log says so).
- **U3** Rollback: in a **throwaway clone** on the host, a commit that breaks `main.js` (e.g. a syntax error), bundled from there →
  *Update* in the guest → the restart fails, the bootstrap resets to the previous commit and the launcher comes back; the log has
  `performPendingRollback: restored to <sha>`. Then re-bundle from the real repo.
- **U4** *Start on login* on → log out and in → the launcher starts by itself.
- **U5** The watcher socket without Bluetooth: `echo launch | ncat --send-only -U "$XDG_RUNTIME_DIR/launchers-launcher.sock"` → the
  launcher starts.
- **U6** With a passed-in Bluetooth adapter and a paired pad: *Start on controller connect* on, the launcher closed, connect the pad →
  the launcher starts (`~/.local/share/launchers-launcher-bt-trigger.log`).
- **U7** `./install.sh --uninstall` → the user units and the `.desktop` are gone (`systemctl --user list-unit-files
  'launchers-launcher*'` lists nothing); it prints the `sudo rm` for the watcher copy; `~/.config/launchers-launcher/` stays.

## 8. After a run

- Note per VM: the distro and its version, the desktop and the session, the date, and the failed IDs with their log lines.
- A verified area: its row in [open-items.md](open-items.md#waiting-for-a-machine-test) is cleared, and the distro / session goes
  into [platforms.md](platforms.md#verified-where-as-of-the-last-record). A bug: open-items (or fixed at once). A VM-only artefact:
  the list below.
- Settings → System → *Diagnostics* → the bug report puts the log, the diagnostics and the filtered settings into one zip in the home
  folder; copy it to the host with `scp`.

## Known VM artefacts

None recorded yet.
