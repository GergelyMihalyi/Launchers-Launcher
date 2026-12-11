// @ts-check
'use strict';

// The startup config chain in one place: recoverCorruptConfig → normalizeConfig → backupDaily → runMigrations.
// Sync, call BEFORE any other config read; every step logs in place. A corrupt config.json is set aside (.corrupt-<ts>) and the newest
// intact daily backup restored (none → a clean config) — the result goes to the renderer once (`configRecovery`, the boot state); for a
// config written by NEWER code (after a rollback) normalization drops nothing; the daily backup runs BEFORE the migrations (the snapshot
// keeps the pre-migration state). Background: docs/dev/infrastructure.md#config-store

const config = require('./config.js');
const { recoverCorruptConfig, backupDaily } = require('./config-backups.js');
const configMigrations = require('./config-migrations.js');
const { setCorruptionWarning } = require('./config-file.js');

/**
 * @param {Object} o
 * @param {Array<object>} o.catalog the launcher catalog (passed to the migrations)
 * @param {((msg: string) => void) & { warn: (msg: string) => void, error: (msg: string) => void }} o.log
 * @returns {{ newerThanCode: boolean, configRecovery: { backupDate: string|null } | null }} `configRecovery`: a corrupt config.json was
 *   met at this start — `backupDate` = the date of the daily backup restored (`null` = none was intact, the start is clean); `null` = no
 *   corruption (the `get-boot-state` field → the one-time toast of renderer/home/config-recovery-toast.js)
 */
function bootConfig({ catalog, log }) {
    // A config.json that stops parsing LATER, while the launcher runs (config-file.js keeps the last intact state, sets the file aside).
    setCorruptionWarning((msg) => log.warn(msg));
    const recovery = recoverCorruptConfig();
    const configRecovery = logRecovery(recovery, log);

    const newerThanCode = configMigrations.isConfigNewerThanCode();
    const normalization = config.normalizeConfig({ lenient: newerThanCode });
    if (newerThanCode) {
        const affected = normalization.kept.length ? `, affected key(s): ${normalization.kept.join(', ')}` : '';
        log.warn('Config: carries the schema of a newer launcher version (configVersion '
            + `${configMigrations.storedConfigVersion()} > ${configMigrations.CONFIG_VERSION}) — normalization/migration skipped${affected}`);
    }
    if (normalization.normalized) {
        log(`Config normalized: wrongly typed key(s) dropped — ${normalization.dropped.join(', ')}`);
    }

    // Daily snapshot — source of the "Restore settings" subview. Never throws. NOT right after a rescue from a backup: the restored
    // state IS a backup already — a `bak-<today>` of it would be an older state under today's date, and its pruning would push the
    // oldest distinct backup out of the rotation. The next start backs up as usual (by then the state is one the user ran with).
    if (recovery.restoredFrom) {
        log(`Config backup: skipped — config.json was just restored from ${recovery.restoredFrom}`);
    } else {
        const backup = backupDaily();
        if (backup.created) {
            log(`Config backup: ${backup.name}${backup.pruned.length ? ` (pruned: ${backup.pruned.join(', ')})` : ''}`);
        } else if (backup.error) {
            log(`Config backup error: ${backup.error}`);
        }
    }

    const schema = configMigrations.runMigrations({ catalog, logInfo: log, logError: log.error });
    if (schema.ran.length) log(`Config migration: v${schema.from} → v${schema.to} (${schema.ran.join(', ')})`);
    if (schema.failed) log.error(`Config migration error: ${schema.failed} — the next start retries`);

    return { newerThanCode, configRecovery };
}

/**
 * The log line of the corrupt-config rescue + what the renderer is told (see `bootConfig`'s `configRecovery`).
 * @param {ReturnType<typeof recoverCorruptConfig>} recovery
 * @param {((msg: string) => void) & { warn: (msg: string) => void, error: (msg: string) => void }} log
 * @returns {{ backupDate: string|null } | null}
 */
function logRecovery(recovery, log) {
    if (recovery.error) {
        // could not be set aside: the readers fall back to their defaults, and the first write replaces the junk
        log.error(`Corrupt config.json could not be set aside: ${recovery.error} — starting with a clean config`);
        return { backupDate: null };
    }
    if (!recovery.recovered) return null;
    const skipped = recovery.skipped.length ? ` (broken backup(s) passed over: ${recovery.skipped.join(', ')})` : '';
    if (recovery.restoredFrom) {
        log.warn(`Corrupt config.json set aside: ${recovery.backup} — restored from ${recovery.restoredFrom}${skipped}`);
        return { backupDate: recovery.restoredDate };
    }
    const why = recovery.restoreError ? `restoring a backup failed: ${recovery.restoreError}` : 'no intact backup';
    log.warn(`Corrupt config.json set aside: ${recovery.backup} — ${why}${skipped}, starting with a clean config`);
    return { backupDate: null };
}

module.exports = { bootConfig };
