// @ts-check
/// <reference lib="dom" />
// SHARED, data-only vocabulary of the Games panel filters ("facets") — one file for main AND renderer (the launcher-registry.js pattern):
// main (lib/games/facets/) maps every game onto these ids, the renderer (games-panel-facets.js) labels and orders them. Background:
// docs/dev/games-panel.md#filters-platform-genre-players-not-played-yet
//
//   GAME_PLATFORMS — `id` = the ES-DE / EmuDeck folder name of lib/emu-setup/emu-systems.js (+ `pc`), `label` = the platform's own name
//                    (a proper name, not translated), in the order the filter lists them. `libretro` / `libretroPrefixes`: the RetroArch
//                    playlist (system) names of a platform the game folder table does not cover (`EMU_SYSTEMS` maps the rest). A
//                    RetroArch system known to neither is its own platform `ra:<system>` (labelled with its short name).
//   GAME_GENRES    — the shared genre ids (each source's own genre words are mapped onto them, lib/games/facets/facet-rules.js); the
//                    label is the `games.genre.<id>` i18n key.
//   FACET_PLAYER_STEPS — the "N+ players" choices (the most players who can play at once on ONE machine).

(function (root) {
    const GAME_PLATFORMS = [
        { id: 'pc', label: 'PC' },
        { id: 'switch', label: 'Nintendo Switch' },
        { id: 'wiiu', label: 'Wii U' },
        { id: 'wii', label: 'Wii', libretro: ['Nintendo - Wii'] },
        { id: 'gc', label: 'GameCube', libretro: ['Nintendo - GameCube'] },
        { id: 'n64', label: 'Nintendo 64' },
        { id: 'snes', label: 'SNES' },
        { id: 'nes', label: 'NES' },
        { id: 'fds', label: 'Famicom Disk System' },
        { id: 'n3ds', label: 'Nintendo 3DS', libretro: ['Nintendo - Nintendo 3DS'] },
        { id: 'nds', label: 'Nintendo DS' },
        { id: 'gba', label: 'Game Boy Advance' },
        { id: 'gbc', label: 'Game Boy Color' },
        { id: 'gb', label: 'Game Boy' },
        { id: 'ps3', label: 'PlayStation 3' },
        { id: 'ps2', label: 'PlayStation 2', libretro: ['Sony - PlayStation 2'] },
        { id: 'psx', label: 'PlayStation' },
        { id: 'psp', label: 'PSP' },
        { id: 'dreamcast', label: 'Dreamcast', libretro: ['Sega - Dreamcast'] },
        { id: 'saturn', label: 'Saturn' },
        { id: 'segacd', label: 'Mega-CD' },
        { id: 'sega32x', label: '32X', libretro: ['Sega - 32X'] },
        { id: 'megadrive', label: 'Mega Drive' },
        { id: 'mastersystem', label: 'Master System' },
        { id: 'gamegear', label: 'Game Gear' },
        { id: 'sg-1000', label: 'SG-1000', libretro: ['Sega - SG-1000'] },
        { id: 'pcengine', label: 'PC Engine' },
        { id: 'neogeo', label: 'Neo Geo', libretro: ['SNK - Neo Geo', 'SNK - Neo Geo CD'] },
        { id: 'atari2600', label: 'Atari 2600' },
        { id: 'arcade', label: 'Arcade', libretroPrefixes: ['MAME', 'FBNeo', 'FB Alpha', 'Arcade', 'FinalBurn'] },
        { id: 'dos', label: 'DOS', libretro: ['DOS'] },
    ];

    const GAME_GENRES = [
        'action', 'adventure', 'platformer', 'rpg', 'shooter', 'fighting', 'racing', 'sports', 'strategy', 'puzzle', 'simulation',
        'horror', 'music', 'party',
    ];

    const FACET_PLAYER_STEPS = [2, 3, 4];

    root.GAME_PLATFORMS = GAME_PLATFORMS;
    root.GAME_GENRES = GAME_GENRES;
    root.FACET_PLAYER_STEPS = FACET_PLAYER_STEPS;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { GAME_PLATFORMS, GAME_GENRES, FACET_PLAYER_STEPS };
    }
})(typeof window !== 'undefined' ? window : globalThis);
