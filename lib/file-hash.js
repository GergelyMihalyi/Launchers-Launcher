// @ts-check
'use strict';

// The sha256 of a file, streamed — a downloaded release (RPCS3 AppImage, lsfg-vk archive) can be hundreds of MB, so it is never
// read whole. Background: docs/dev/infrastructure.md

const crypto = require('crypto');
const fs = require('fs');

/**
 * @param {string} file
 * @returns {Promise<string>} the lowercase hex digest; rejects on a read error
 */
function sha256File(file) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        fs.createReadStream(file).on('error', reject).on('data', (d) => hash.update(d)).on('end', () => resolve(hash.digest('hex')));
    });
}

module.exports = { sha256File };
