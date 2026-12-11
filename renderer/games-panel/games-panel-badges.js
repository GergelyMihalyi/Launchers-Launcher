// The cover badges of a game, in one row at the bottom right of a cover (games panel cells and the sidebar strip tiles): every per-game
// feature's `badge` (games-panel-feature-rows.js `GAME_FEATURE_ROWS` — Proton switches, performance overlay, frame generation's duck
// rightmost, where it always was). Every feature keeps its own data and image; this file only puts them together and redraws. A Steam game
// shows them only when its launch option runs the env wrapper (games-panel-steam-env.js `steamKeyWrapped`) — without it none of them
// reaches the game. Background: docs/dev/games-panel.md#cover-badges

import { parseGameKey, retroarchRomPathOf, steamAppIdOf } from '../../shared/game-key.js';
import { homeView } from '../state.js';
import { safeHtml, rawHtml } from '../util.js';
import { gameFeatureBadges } from './games-panel-feature-rows.js';
import { gameEnvFeaturesSupported } from './games-panel-game-features.js';
import { renderGamesPanel } from './games-panel-render.js';
import { steamKeyWrapped } from './games-panel-steam-env.js';
import { gamesPanel } from './games-panel.js';

/** All badges of a cover key, wrapped in `.cover-badges` — '' when the game has none. */
export function gameCoverBadges(key) {
    if (!key) return '';
    if (steamAppIdOf(key) && !steamKeyWrapped(key)) return '';
    const imgs = gameFeatureBadges(key);
    return imgs ? safeHtml`<span class="cover-badges">${rawHtml(imgs)}</span>` : '';
}

/**
 * Does the game behind a cover key take the env-only features (frame generation, the overlay, …) — the key's source, as
 * games-panel-game-features.js `gameEnvFeaturesSupported` decides it for the details view. Pure (a global-default badge must not land on a
 * Steam / Lutris / RPCS3 game that would not get it).
 */
export function coverBadgeKeyTakesEnv(key) {
    return coverBadgeKeyTakes(key, gameEnvFeaturesSupported);
}

/** A cover key's source by `supported(kind)` — a RetroArch ROM always, a Steam game only with the wrapper. Pure. */
function coverBadgeKeyTakes(key, supported) {
    if (retroarchRomPathOf(key)) return true;
    if (steamAppIdOf(key)) return steamKeyWrapped(key);
    const game = parseGameKey(key);
    return !!game && supported(game.source);
}

/** A badge's data changed: the visible covers are redrawn. */
export function rerenderCoverBadges() {
    if (homeView) homeView.render();
    if (gamesPanel.isOpen()) renderGamesPanel();
}
