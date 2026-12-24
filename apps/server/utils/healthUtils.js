// Native modules
import fs from "fs";

// Third-party modules
import mongoose from "mongoose";

// Config
import Env from "#config/env.js";

// Constants
import { HealthConfig } from "#constants/generalConstants.js";

// Utils
import logger from "#utils/logger.js";

let storageCheck = null; // shared, so a hanging network storage does not collect waiting checks

function checkStorage() {
  storageCheck ??= fs.promises
    .access(Env.NAS_STORAGE_PATH, fs.constants.R_OK | fs.constants.W_OK)
    .then(() => true)
    .catch((ex) => {
      logger.error("[Health] The storage folder cannot be used:", ex);
      return false;
    })
    .finally(() => {
      storageCheck = null;
    });
  return storageCheck;
}

/**
 * Checks what the server cannot work without.
 *
 * @returns {Promise<string[]>} "database" and "storage" if they are unavailable; empty if all is well
 */
async function findProblems() {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, HealthConfig.STORAGE_TIMEOUT_MS, false);
  });
  const isStorageReady = await Promise.race([checkStorage(), timeout]);
  clearTimeout(timer);

  const isDatabaseReady = mongoose.connection.readyState === mongoose.ConnectionStates.connected;
  return [!isDatabaseReady && "database", !isStorageReady && "storage"].filter(Boolean);
}

const HealthUtils = { findProblems };

export default HealthUtils;
