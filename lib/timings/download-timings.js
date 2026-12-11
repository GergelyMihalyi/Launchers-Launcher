// @ts-check
'use strict';

// The network downloads and the background launcher updates (one domain file of lib/timings.js — require that, not this): covers,
// metadata databases, the top bar's download chips.

// --- Downloads + background launcher updates ---
// Background launcher updates (lib/update/app-updates.js): `flatpak update` of the added flatpak launchers (a runtime update can be
// hundreds of MB), the RPCS3 AppImage download (idle socket timeout, like every `lib/net.js` download) + its update-API query. The first
// check runs this long after the startup warmup; then every tick (cheap: only runs when the interval passed and no game is running).
const FLATPAK_UPDATE_TIMEOUT_MS = 30 * 60000;
const APP_UPDATE_DOWNLOAD_TIMEOUT_MS = 60000;
const APP_UPDATE_START_DELAY_MS = 2 * 60000;
const APP_UPDATE_TICK_MS = 30 * 60000;
const APP_UPDATE_INTERVAL_MS = 12 * 3600000;

// Downloading one cover (default of lib/net.js `downloadFile`).
const DOWNLOAD_TIMEOUT_MS = 8000;
// Downloading one GameTDB database zip (0.5–3 MB; lib/games/metadata/gametdb-metadata.js) — in the background after the startup warmup.
const GAMETDB_DOWNLOAD_TIMEOUT_MS = 30000;
// The gap between two Steam store API requests of the background prefetch (the Games panel filter's genres / players of every installed
// game, lib/games/metadata/steam-metadata.js) — the store allows ~200 requests per 5 minutes.
const STEAM_STORE_PREFETCH_GAP_MS = 1500;
// The top bar's download chips (lib/downloads/download-activity.js): a launcher's downloads show only after running this long (a quick
// cover batch never flickers up); a pause shorter than the settle time keeps one chip (a cover loop, the Steam store prefetch's gap);
// the changes go out at most this often; a finished chip stays this long (filled / in the warning colour) before it fades.
const DOWNLOAD_SHOW_DELAY_MS = 700;
const DOWNLOAD_SETTLE_MS = 2500;
const DOWNLOAD_PUSH_THROTTLE_MS = 250;
const DOWNLOAD_DONE_SHOW_MS = 1200;
const DOWNLOAD_FAILED_SHOW_MS = 2500;
// Downloading one libretro-thumbnails boxart listing from the GitHub API (NES: 4.3 MB JSON; lib/launchers/shared/libretro-thumb-index.js).
const LIBRETRO_INDEX_TIMEOUT_MS = 30000;

module.exports = {
    FLATPAK_UPDATE_TIMEOUT_MS, APP_UPDATE_DOWNLOAD_TIMEOUT_MS, APP_UPDATE_START_DELAY_MS, APP_UPDATE_TICK_MS, APP_UPDATE_INTERVAL_MS,
    DOWNLOAD_TIMEOUT_MS, GAMETDB_DOWNLOAD_TIMEOUT_MS, STEAM_STORE_PREFETCH_GAP_MS, DOWNLOAD_SHOW_DELAY_MS, DOWNLOAD_SETTLE_MS,
    DOWNLOAD_PUSH_THROTTLE_MS, DOWNLOAD_DONE_SHOW_MS, DOWNLOAD_FAILED_SHOW_MS, LIBRETRO_INDEX_TIMEOUT_MS,
};
