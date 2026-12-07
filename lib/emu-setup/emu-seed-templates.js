// @ts-check
'use strict';

// The starting configs (as INI tables) a FRESH emulator gets: no first-run wizard, fullscreen, no exit confirmation, player 1 = the first
// SDL controller, the default keyboard hotkeys + a controller pause menu (Select + Start), the game folder's system folders, the BIOS.
// Every key / value name was checked against the emulator's binary and a real config of the machine (DuckStation v0.1-12640, PCSX2 2.8).
// `SettingsVersion` MUST match the emulator's own (a mismatch makes it reset everything to its defaults — the seed then simply does
// nothing); with it present, the emulator does NOT add its defaults, so the hotkeys are listed here. Background:
// docs/dev/emu-setup.md#starting-configs

const { buildIni } = require('../emu-config/ini-text.js');

/** Select + Start = the emulator's pause menu (PS is the launcher's: PS + Select closes the game). */
const PAUSE_CHORD = 'SDL-0/Back & SDL-0/Start';

/** The analog sticks of player 1 (the same SDL axis names in both). @param {Record<string, string>} names */
function sticks(names) {
    const out = {};
    for (const [key, axis] of Object.entries(names)) out[key] = `SDL-0/${axis}`;
    return out;
}

/**
 * DuckStation `settings.ini` (SDL button names: A / B / X / Y).
 * @param {{ gameDirs: string[] }} ctx
 */
function duckstationSeed({ gameDirs }) {
    return buildIni({
        Main: { SettingsVersion: 3, SetupWizardIncomplete: false, StartFullscreen: true, ConfirmPowerOff: false },
        ...(gameDirs.length ? { GameList: { RecursivePaths: gameDirs } } : {}),
        InputSources: { SDL: true },
        Pad1: {
            Type: 'AnalogController',
            Up: 'SDL-0/DPadUp', Down: 'SDL-0/DPadDown', Left: 'SDL-0/DPadLeft', Right: 'SDL-0/DPadRight',
            Cross: 'SDL-0/A', Circle: 'SDL-0/B', Square: 'SDL-0/X', Triangle: 'SDL-0/Y',
            Select: 'SDL-0/Back', Start: 'SDL-0/Start',
            L1: 'SDL-0/LeftShoulder', R1: 'SDL-0/RightShoulder', L2: 'SDL-0/+LeftTrigger', R2: 'SDL-0/+RightTrigger',
            L3: 'SDL-0/LeftStick', R3: 'SDL-0/RightStick',
            ...sticks({
                LLeft: '-LeftX', LRight: '+LeftX', LUp: '-LeftY', LDown: '+LeftY',
                RLeft: '-RightX', RRight: '+RightX', RUp: '-RightY', RDown: '+RightY',
            }),
            SmallMotor: 'SDL-0/SmallMotor', LargeMotor: 'SDL-0/LargeMotor',
        },
        Hotkeys: {
            OpenPauseMenu: ['Keyboard/Escape', PAUSE_CHORD],
            ToggleFullscreen: 'Keyboard/F11', TogglePause: 'Keyboard/Space', FastForward: 'Keyboard/Tab',
            LoadSelectedSaveState: 'Keyboard/F1', SaveSelectedSaveState: 'Keyboard/F2',
            SelectPreviousSaveStateSlot: 'Keyboard/F3', SelectNextSaveStateSlot: 'Keyboard/F4', Screenshot: 'Keyboard/F10',
        },
    });
}

/**
 * PCSX2 `inis/PCSX2.ini` (SDL button names: FaceSouth / FaceEast / FaceWest / FaceNorth). PCSX2 does not pick a BIOS by itself —
 * `bios` is the file name in its BIOS folder (none → it asks on boot).
 * @param {{ gameDirs: string[], bios?: string | null }} ctx
 */
function pcsx2Seed({ gameDirs, bios }) {
    return buildIni({
        UI: { SettingsVersion: 1, SetupWizardIncomplete: false, StartFullscreen: true, ConfirmShutdown: false, HideMouseCursor: true },
        ...(bios ? { Filenames: { BIOS: bios } } : {}),
        ...(gameDirs.length ? { GameList: { RecursivePaths: gameDirs } } : {}),
        InputSources: { Keyboard: true, Mouse: true, SDL: true },
        Pad1: {
            Type: 'DualShock2',
            Up: 'SDL-0/DPadUp', Down: 'SDL-0/DPadDown', Left: 'SDL-0/DPadLeft', Right: 'SDL-0/DPadRight',
            Cross: 'SDL-0/FaceSouth', Circle: 'SDL-0/FaceEast', Square: 'SDL-0/FaceWest', Triangle: 'SDL-0/FaceNorth',
            Select: 'SDL-0/Back', Start: 'SDL-0/Start',
            L1: 'SDL-0/LeftShoulder', R1: 'SDL-0/RightShoulder', L2: 'SDL-0/+LeftTrigger', R2: 'SDL-0/+RightTrigger',
            L3: 'SDL-0/LeftStick', R3: 'SDL-0/RightStick',
            ...sticks({
                LLeft: '-LeftX', LRight: '+LeftX', LUp: '-LeftY', LDown: '+LeftY',
                RLeft: '-RightX', RRight: '+RightX', RUp: '-RightY', RDown: '+RightY',
            }),
            SmallMotor: 'SDL-0/SmallMotor', LargeMotor: 'SDL-0/LargeMotor',
        },
        Hotkeys: {
            OpenPauseMenu: ['Keyboard/Escape', PAUSE_CHORD],
            ToggleFullscreen: 'Keyboard/Alt & Keyboard/Return', TogglePause: 'Keyboard/Space', ToggleTurbo: 'Keyboard/Tab',
            SaveStateToSlot: 'Keyboard/F1', NextSaveStateSlot: 'Keyboard/F2', LoadStateFromSlot: 'Keyboard/F3',
            ToggleFrameLimit: 'Keyboard/F4', Screenshot: 'Keyboard/F8',
        },
    });
}

module.exports = { duckstationSeed, pcsx2Seed, PAUSE_CHORD };
