// Native modules
import crypto from "crypto";
import os from "os";
import path from "path";

/**
 * Builds a collision-free path in the OS temp directory. Names must never be derived from the
 * clock: concurrent requests in the same millisecond would share, and overwrite, one file.
 *
 * @param {string} prefix
 * @param {string} extension  Including the leading dot, e.g. ".mp4"
 * @returns {string}
 */
function createTempPath(prefix, extension = "") {
  return path.join(os.tmpdir(), `${prefix}-${crypto.randomUUID()}${extension}`);
}

const TempFileUtils = { createTempPath };

export default TempFileUtils;
