// Main -> renderer notifications (window.launcher.on*): the entry that subscribes every push once, grouped by domain in renderer/ipc/
// (launch course, home screen, Settings answers, Bluetooth, preferences). Nothing imports it. The home screen is reached ONLY via
// `homeView` (renderer/state.js); toast texts go through `tr('toast.*')`.

import { wireBtPushes } from './ipc/bt-pushes.js';
import { wireHomePushes } from './ipc/home-pushes.js';
import { wireLaunchPushes } from './ipc/launch-pushes.js';
import { wirePrefPushes } from './ipc/pref-pushes.js';
import { wireSettingsPushes } from './ipc/settings-pushes.js';

// The order keeps the initial loads' order: the sleep timer, the sections / collections / warmup, the preferences.
wireLaunchPushes();
wireSettingsPushes();
wireHomePushes();
wireBtPushes();
wirePrefPushes();
