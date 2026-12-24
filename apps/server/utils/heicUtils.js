// Native modules
import fs from "fs";
import { Worker } from "worker_threads";

// Third-party modules
import sharp from "sharp";

// Constants
import { MediaProcessing } from "#constants/generalConstants.js";

// Utils
import { createJobQueue } from "#utils/jobQueue.js";

// A 12-megapixel photo needs about 100 MB while it is decoded, so only one is decoded at a time
const queueDecode = createJobQueue(1);

function decodeInWorker(bytes) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./heicWorker.js", import.meta.url), { workerData: bytes });
    const timer = setTimeout(() => worker.terminate(), MediaProcessing.THUMBNAIL_TOOL_TIMEOUT_MS);
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", () => {
      clearTimeout(timer);
      reject(new Error("#decodeInWorker :: HEIC decoder stopped without a result")); // no effect after a result
    });
  });
}

/**
 * Opens a HEIC image as a sharp pipeline. Decoding takes seconds of pure CPU time on a small server, so
 * it runs in a worker thread; on the main thread it would block every other request.
 *
 * @param {string} key  Identifies the image; simultaneous calls with the same key share one decode
 * @param {() => Promise<Buffer>} readImage  Called when it is this image's turn, to keep memory low
 * @returns {Promise<import("sharp").Sharp>}
 */
async function openHeic(key, readImage) {
  const { width, height, pixels } = await queueDecode(key, async () => decodeInWorker(await readImage()));
  return sharp(pixels, { raw: { width, height, channels: 4 } }).flatten();
}

/** @param {string} filePath  Unencrypted HEIC file */
function openHeicFile(filePath) {
  return openHeic(filePath, () => fs.promises.readFile(filePath));
}

const HeicUtils = { openHeic, openHeicFile };

export default HeicUtils;
