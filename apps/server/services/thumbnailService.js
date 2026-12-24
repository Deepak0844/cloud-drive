// Native modules
import fs from "fs";
import path from "path";

// Models
import File from "#models/File.js";

// Services
import FileService from "#services/fileService.js";

// Constants
import { MediaProcessing } from "#constants/generalConstants.js";
import { FileCategories } from "@shared-constants/constants";

// Utils
import CryptoUtils from "#utils/cryptoUtils.js";
import { createJobQueue } from "#utils/jobQueue.js";
import logger from "#utils/logger.js";
import MediaUtils from "#utils/mediaUtils.js";
import TempFileUtils from "#utils/tempFileUtils.js";

const { MAX_CONCURRENT_THUMBNAILS, THUMBNAIL_RETRY_MS } = MediaProcessing;

// A photo grid asks for dozens of thumbnails at once; unlimited work would exhaust a small server
const queueThumbnail = createJobQueue(MAX_CONCURRENT_THUMBNAILS);

// file id → time of the last failure, so a file without a usable image is not decoded on every view
const failures = new Map();

function hasFailedRecently(fileId) {
  return Date.now() - (failures.get(fileId) ?? 0) < THUMBNAIL_RETRY_MS;
}

function rememberFailure(fileId) {
  [...failures.keys()].filter((id) => !hasFailedRecently(id)).forEach((id) => failures.delete(id));
  failures.set(fileId, Date.now());
}

function isOfType(file, category) {
  return file.category === category || Boolean(file.mime_type?.startsWith(`${category}/`));
}

function drawThumbnail(file, destPath, plaintextKey, iv) {
  if (isOfType(file, FileCategories.IMAGE)) {
    return MediaUtils.generateImageThumbnail(file.storage_path, destPath, plaintextKey, iv);
  }
  if (isOfType(file, FileCategories.VIDEO)) {
    const { dir, base } = path.parse(destPath);
    return MediaUtils.generateVideoThumbnail(file.storage_path, dir, base, plaintextKey, iv);
  }
  return MediaUtils.extractAudioAlbumArt(file.storage_path, destPath, plaintextKey, iv);
}

async function findThumbnail(file, thumbPath) {
  const stats = await fs.promises.stat(thumbPath).catch(() => null);
  if (!file.thumbnail_iv || !stats || stats.size === 0) {
    return null;
  }
  return { thumbPath, thumbIv: Buffer.from(file.thumbnail_iv, "hex") };
}

async function createThumbnail(file, thumbPath, plaintextKey, iv) {
  const fileId = file._id.toString();
  // Another request may have finished this thumbnail after `file` was loaded
  const latest = await File.findById(fileId).select("thumbnail_iv");
  const existing = latest && (await findThumbnail(latest, thumbPath));
  if (existing) {
    return existing;
  }

  const tempPath = TempFileUtils.createTempPath("cloud-drive-thumbnail", ".jpg");
  try {
    await drawThumbnail(file, tempPath, plaintextKey, iv);
    const { size } = await fs.promises.stat(tempPath);
    if (size === 0) {
      throw new Error(`#createThumbnail :: thumbnail is empty - ${fileId}`);
    }
    const thumbIv = CryptoUtils.generateFileIv();
    await CryptoUtils.encryptFile(plaintextKey, thumbIv, tempPath, thumbPath);
    const { matchedCount } = await File.updateOne(
      { _id: file._id },
      { thumbnail_path: thumbPath, thumbnail_iv: thumbIv.toString("hex") }
    );
    if (matchedCount === 0) {
      await fs.promises.rm(thumbPath, { force: true }); // the file was deleted in the meantime
      return null;
    }
    failures.delete(fileId);
    return { thumbPath, thumbIv };
  } catch (ex) {
    logger.warn(`[Thumbnail] Generation failed for ${fileId}: ${ex.message}`);
    rememberFailure(fileId);
    return null;
  } finally {
    await fs.promises.rm(tempPath, { force: true });
  }
}

/**
 * Returns the encrypted thumbnail of a file, creating it if needed. Requests for the same file share
 * one job, and only a few jobs run at a time.
 *
 * @param {object} file
 * @param {Buffer} plaintextKey
 * @param {Buffer} iv
 * @param {{ isUrgent?: boolean }} options  isUrgent: someone is waiting for it, so it goes before background work
 * @returns {Promise<{ thumbPath: string, thumbIv: Buffer }|null>} null if no thumbnail can be made
 */
async function getThumbnail(file, plaintextKey, iv, { isUrgent = true } = {}) {
  const fileId = file._id.toString();
  const thumbPath = path.join(FileService.getThumbnailDir(file.user.toString()), `${fileId}.jpg`);
  const existing = await findThumbnail(file, thumbPath);
  if (existing) {
    return existing;
  }

  const canHaveThumbnail = [FileCategories.IMAGE, FileCategories.VIDEO, FileCategories.AUDIO].some((category) =>
    isOfType(file, category)
  );
  if (!canHaveThumbnail || hasFailedRecently(fileId) || !fs.existsSync(file.storage_path)) {
    return null;
  }
  return queueThumbnail(fileId, () => createThumbnail(file, thumbPath, plaintextKey, iv), { isUrgent });
}

/**
 * Creates the thumbnail of a new upload ahead of time, so photo grids open quickly.
 *
 * @param {string} userId
 * @param {string} fileId
 */
async function prepareThumbnail(userId, fileId) {
  try {
    const { file, plaintextKey, iv } = await FileService.getFileWithKey(userId, fileId, { check: false });
    await getThumbnail(file, plaintextKey, iv, { isUrgent: false });
  } catch (ex) {
    logger.warn(`[Thumbnail] Could not prepare thumbnail for ${fileId}: ${ex.message}`);
  }
}

const ThumbnailService = { getThumbnail, prepareThumbnail };

export default ThumbnailService;
