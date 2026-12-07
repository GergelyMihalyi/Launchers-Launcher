// Removing a launcher with undo — the card menu and Settings → Launchers share it: after a confirmed removal (the caller's armed 2nd ✕,
// `CARD_REMOVE_ARM_MS`), for `CARD_REMOVE_UNDO_MS` △ on the home screen and in Settings → Launchers BRINGS BACK the launcher instead of its
// usual action (main keeps it for 30 s, `LAUNCHER_REMOVE_UNDO_MS`). Background: docs/dev/renderer/home.md

import { btnGlyph } from '../controller/controller-labels.js';
import { tr } from '../i18n/i18n.js';
import { dismissStatus, showStatus } from '../toast.js';
import { setSuppressLaunchersToast } from './card-menu.js';

export const CARD_REMOVE_ARM_MS = 3000;
const CARD_REMOVE_UNDO_MS = 8000;
// `{ id, name, until, toast }` — the undoable removal (`toast` is the visible text, closed early after the undo), or null.
let pendingLauncherUndo = null;

// The home screen's △ asks this (renderer/sidebar/sidebar-views.js, + the Launchers settings): is there still a valid undo.
export function launcherUndoPending(now = Date.now()) {
    return !!pendingLauncherUndo && now < pendingLauncherUndo.until;
}

// The final step of a confirmed removal: removes the launcher and shows the toast whose △ undoes it.
export function removeLauncherWithUndo(id, name) {
    const toast = tr('toast.cardRemovedUndo', { name: name.toUpperCase(), undo: btnGlyph('menu') });
    pendingLauncherUndo = { id, name, until: Date.now() + CARD_REMOVE_UNDO_MS, toast };
    setSuppressLaunchersToast(true);
    window.launcher.removeLauncher(id);
    showStatus(toast, false, { ms: CARD_REMOVE_UNDO_MS });
}

export function undoLauncherRemoval() {
    const u = pendingLauncherUndo;
    pendingLauncherUndo = null;
    if (!u) return;
    setSuppressLaunchersToast(true);
    window.launcher.undoRemoveLauncher(u.id);
    dismissStatus(u.toast);
    showStatus(tr('toast.cardRestored', { name: u.name.toUpperCase() }));
}
