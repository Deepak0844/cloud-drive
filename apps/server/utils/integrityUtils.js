// Native modules
import crypto from "crypto";
import fs from "fs";
import { Transform } from "stream";

// Constants
import { ErrorMessages, IntegrityConfig } from "#constants/generalConstants.js";
import { HttpStatus } from "@shared-constants/constants";

// Utils
import CryptoUtils from "#utils/cryptoUtils.js";
import { AppError } from "#utils/errorUtils.js";
import { createJobQueue } from "#utils/jobQueue.js";
import logger from "#utils/logger.js";

// storage path → { version, intact } of the last check. A changed file has a new version and is checked again.
const checkedFiles = new Map();

// One large file at a time, so checks do not compete with playback for the disk
const queueCheck = createJobQueue(1);

function remember(filePath, version, intact) {
  checkedFiles.delete(filePath);
  checkedFiles.set(filePath, { version, intact });
  if (checkedFiles.size > IntegrityConfig.MAX_REMEMBERED_FILES) {
    checkedFiles.delete(checkedFiles.keys().next().value);
  }
  if (!intact) {
    logger.error(`[Integrity] HMAC verification failed for ${filePath} — storage may be corrupted`);
  }
}

function assertIntact(intact) {
  if (!intact) {
    throw new AppError(ErrorMessages.INTEGRITY_CHECK_FAILED, HttpStatus.INTERNAL_SERVER_ERROR);
  }
}

async function getVersion(filePath) {
  const stats = await fs.promises.stat(filePath).catch(() => null);
  return stats && { size: stats.size, version: `${stats.size}-${stats.mtimeMs}-${stats.ctimeMs}` };
}

async function check(file, plaintextKey, version) {
  const intact = await CryptoUtils.verifyFileHmac(plaintextKey, file.storage_path, file.integrity_hmac);
  remember(file.storage_path, version, intact);
  return intact;
}

/**
 * Refuses a stored file that was damaged or changed on disk. The result is remembered until the file
 * changes. A small file is checked before it is served. Checking a large one takes too long for that, so
 * it runs in the background and the file is refused from the moment damage is found.
 *
 * @param {object} file  File document including integrity_hmac
 * @param {Buffer} plaintextKey
 * @param {{ skipLarge?: boolean }} options  skipLarge: the caller checks large files itself while sending them
 */
async function assertFileIntact(file, plaintextKey, { skipLarge = false } = {}) {
  if (!file.integrity_hmac) {
    logger.warn(`[Integrity] integrity_hmac absent for file ${file._id} — legacy file`);
    return;
  }
  const current = await getVersion(file.storage_path);
  if (!current) {
    return; // the caller reports a missing file
  }

  const known = checkedFiles.get(file.storage_path);
  if (known?.version === current.version) {
    assertIntact(known.intact);
    return;
  }
  if (current.size <= IntegrityConfig.CHECK_FIRST_MAX_BYTES) {
    assertIntact(await check(file, plaintextKey, current.version));
    return;
  }
  if (!skipLarge) {
    queueCheck(file.storage_path, () => check(file, plaintextKey, current.version)).catch((ex) =>
      logger.warn(`[Integrity] Could not check ${file.storage_path}: ${ex.message}`)
    );
  }
}

/**
 * Checks a file while it is being sent. The last part is held back until the check is done, so a
 * damaged file never arrives complete: the stream fails and the client sees a broken download.
 *
 * @param {object} file  File document including integrity_hmac
 * @param {Buffer} plaintextKey
 * @returns {Transform}
 */
function createCheckStream(file, plaintextKey) {
  const hmac = crypto.createHmac("sha256", plaintextKey);
  let heldBack = null;
  return new Transform({
    transform(chunk, _encoding, callback) {
      hmac.update(chunk);
      const ready = heldBack;
      heldBack = chunk;
      callback(null, ready);
    },
    async flush(callback) {
      const intact = !file.integrity_hmac || hmac.digest("hex") === file.integrity_hmac;
      const current = file.integrity_hmac && (await getVersion(file.storage_path));
      if (current) {
        remember(file.storage_path, current.version, intact);
      }
      callback(intact ? null : new Error(ErrorMessages.INTEGRITY_CHECK_FAILED), intact ? heldBack : undefined);
    },
  });
}

const IntegrityUtils = { assertFileIntact, createCheckStream };

export default IntegrityUtils;
