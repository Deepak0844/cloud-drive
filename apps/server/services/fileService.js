// Native modules
import fs from "fs";
import path from "path";
import mongoose from "mongoose";

// Models
import File from "#models/File.js";
import Folder from "#models/Folder.js";
import User from "#models/User.js";

// Config
import config from "#config/env.js";

// Constants
import {
  ErrorMessages,
  NotificationMessages,
  VideoExtensions,
  SocketEvents,
  SocketActions,
} from "#constants/generalConstants.js";

// Utils
import logger from "#utils/logger.js";
import FormatUtils from "#utils/formatUtils.js";
import FileUtils from "#utils/fileUtils.js";
import FolderUtils from "#utils/folderUtils.js";
import MetadataService from "#services/metadataService.js";
import CryptoUtils from "#utils/cryptoUtils.js";
import MediaUtils from "#utils/mediaUtils.js";
import TempFileUtils from "#utils/tempFileUtils.js";
import SocketService from "#services/socketService.js";
import DbUtils from "#utils/dbUtils.js";
import { applyAdvancedFilters, escapeRegex } from "#utils/filterUtils.js";
import { paginateQuery } from "#utils/paginationUtils.js";
import { AppError } from "#utils/errorUtils.js";
import {
  HttpStatus,
  ItemTypes,
  DefaultPagination,
  NotificationTypes,
  FileCategories,
} from "@shared-constants/constants";

// External
import { fileTypeFromFile } from "file-type";
import { ALLOWED_MIME_TYPES } from "#middlewares/uploadMiddleware.js";

import NotificationService from "#services/notificationService.js";

/**
 * Root storage dir for a user's files.
 * @param {string} userId
 * @returns {string}
 */
function getUserDir(userId) {
  const userDir = path.join(config.NAS_STORAGE_PATH, "users", userId, "files");
  if (!fs.existsSync(userDir)) {
    try {
      fs.mkdirSync(userDir, { recursive: true });
    } catch (err) {
      logger.error(`[FileService] Failed to create user directory: ${userDir}. Error: ${err.message}`);
      return null; // Return null if directory creation fails
    }
  }
  return userDir;
}

/**
 * Stable physical path for a file.
 * Filename is <fileId><ext> stored inside a 2-char hex bucket subdir.
 * This path never changes — renaming a file only updates the DB `name` field.
 *
 * @param {string} userId
 * @param {string} fileId  — MongoDB ObjectId string
 * @param {string} extension — with leading dot, e.g. ".mp4"  (pass "" for no ext)
 * @returns {string}
 */
function getPhysicalFilePath(userId, fileId, extension) {
  const bucket = fileId.toString().slice(0, 2);
  const bucketDir = path.join(config.NAS_STORAGE_PATH, "users", userId, "files", bucket);
  if (!fs.existsSync(bucketDir)) {
    try {
      fs.mkdirSync(bucketDir, { recursive: true });
    } catch (err) {
      logger.error(`[FileService] Failed to create bucket directory: ${bucketDir}. Error: ${err.message}`);
    }
  }
  const ext = extension && !extension.startsWith(".") ? `.${extension}` : extension;
  return path.join(bucketDir, `${fileId}${ext}`);
}

/**
 * Temp directory for in-progress chunked uploads.
 * Lives at users/<id>/.chunks — NOT inside files/.
 * @param {string} userId
 * @returns {string}
 */
function getChunksDir(userId) {
  const chunksDir = path.join(config.NAS_STORAGE_PATH, "users", userId, ".chunks");
  if (!fs.existsSync(chunksDir)) {
    try {
      fs.mkdirSync(chunksDir, { recursive: true });
    } catch (err) {
      logger.error(`[FileService] Failed to create chunks directory: ${chunksDir}. Error: ${err.message}`);
    }
  }
  return chunksDir;
}

/**
 * Directory for cached thumbnail images.
 * @param {string} userId
 * @returns {string}
 */
function getThumbnailDir(userId) {
  const thumbDir = path.join(config.NAS_STORAGE_PATH, "users", userId, "thumbnails");
  if (!fs.existsSync(thumbDir)) {
    try {
      fs.mkdirSync(thumbDir, { recursive: true });
    } catch (err) {
      logger.error(`[FileService] Failed to create thumbnail directory: ${thumbDir}. Error: ${err.message}`);
      // Return a temporary or different path if needed, or just let it fail later
    }
  }
  return thumbDir;
}

// ─── Quota ────────────────────────────────────────────────────────────────────

/**
 * Check if user has enough quota for incoming file size.
 * @param {string} userId
 * @param {number} incomingBytes
 * @returns {Promise<boolean>}
 */
async function checkQuota(userId, incomingBytes) {
  const user = await User.findById(userId);
  if (!user) {
    throw new AppError(ErrorMessages.USER_NOT_FOUND, HttpStatus.NOT_FOUND);
  }
  return user.used_bytes + incomingBytes <= user.quota_bytes;
}

/**
 * Recalculates and synchronizes the used_bytes field for a user based on their actual files.
 * This is a self-healing utility to fix any drift caused by historical bugs.
 * @param {string} userId
 */
async function recalculateUsedBytes(userId) {
  // Read current usage before updating (to detect threshold crossings)
  const userBefore = await User.findById(userId).select("used_bytes quota_bytes");

  const result = await File.aggregate([
    // Trashed files stay on disk and only free their space when permanently deleted
    { $match: { user: new mongoose.Types.ObjectId(userId) } },
    { $group: { _id: null, total: { $sum: "$size_bytes" } } },
  ]);

  const totalUsed = result.length > 0 ? result[0].total : 0;
  await User.findByIdAndUpdate(userId, { used_bytes: totalUsed });

  // ── Storage alert at 80% threshold ──────────────────────────────────────────
  if (userBefore && userBefore.quota_bytes > 0) {
    const prevPercent = (userBefore.used_bytes / userBefore.quota_bytes) * 100;
    const newPercent = (totalUsed / userBefore.quota_bytes) * 100;
    const THRESHOLD = 80;

    // Only notify on the crossing (was below, now at or above)
    if (prevPercent < THRESHOLD && newPercent >= THRESHOLD) {
      const usedPct = newPercent.toFixed(1);
      NotificationService.createNotification(
        userId,
        NotificationTypes.STORAGE_ALERT,
        NotificationMessages.STORAGE_ALMOST_FULL,
        `You've used ${usedPct}% of your storage quota. Consider requesting a quota increase or freeing up space.`,
        {
          usedPercentage: usedPct,
          totalQuota: FormatUtils.formatStorageSize(userBefore.quota_bytes),
        }
      ).catch((err) => logger.error("[StorageAlert] Failed to send storage alert:", err));
    }
  }

  return totalUsed;
}

/**
 * Perform a deep scan of the physical storage and synchronize it with the database.
 * 1. Scans all user storage directories.
 * 2. Matches physical files to DB records.
 * 3. Updates size discrepancies.
 * 4. Identifies orphaned DB records (physical file missing).
 * 5. Syncs quota totals.
 */
async function deepSyncStorage(specificUserId = null) {
  logger.info(`[StorageSync] Starting deep storage analysis${specificUserId ? ` for user ${specificUserId}` : ""}...`);
  const startTime = Date.now();
  const summary = {
    users_processed: 0,
    files_checked: 0,
    size_discrepancies_fixed: 0,
    orphans_identified: 0,
    total_size_synced: 0,
  };

  const usersDir = path.join(config.NAS_STORAGE_PATH, "users");
  if (!fs.existsSync(usersDir)) {
    logger.warn("[StorageSync] No users directory found at NAS_STORAGE_PATH");
    return summary;
  }

  const userIds = specificUserId
    ? [specificUserId]
    : fs.readdirSync(usersDir).filter((id) => id.match(/^[0-9a-fA-F]{24}$/));

  summary.users_processed = userIds.length;

  for (const userId of userIds) {
    // Validate userId before processing
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      logger.warn(`[StorageSync] Skipping invalid userId: ${userId}`);
      continue;
    }

    const userFilesDir = path.join(usersDir, userId, "files");
    const seenFileIds = new Set();

    if (fs.existsSync(userFilesDir)) {
      const physicalFilePaths = [];
      // Recursively find all files in the buckets
      try {
        const buckets = fs.readdirSync(userFilesDir);
        for (const bucket of buckets) {
          const bucketDir = path.join(userFilesDir, bucket);
          if (!fs.statSync(bucketDir).isDirectory()) {
            continue;
          }

          const filesInBucket = fs.readdirSync(bucketDir);
          for (const fileName of filesInBucket) {
            physicalFilePaths.push(path.join(bucketDir, fileName));
          }
        }

        for (const filePath of physicalFilePaths) {
          summary.files_checked++;
          const fileParsed = path.parse(filePath);
          const fileIdStr = fileParsed.name;

          if (fileParsed.base.startsWith(".") || fileParsed.base.startsWith("._")) {
            continue;
          }

          if (!mongoose.Types.ObjectId.isValid(fileIdStr)) {
            continue;
          }

          const fileRecord = await File.findOne({ _id: fileIdStr, user: userId });
          if (fileRecord) {
            seenFileIds.add(fileRecord._id.toString());
            const stats = fs.statSync(filePath);
            if (fileRecord.size_bytes !== stats.size) {
              logger.info(
                `[StorageSync] Size mismatch fixed for user ${userId}: ${fileRecord.name} (${fileIdStr}). DB: ${fileRecord.size_bytes}, Disk: ${stats.size}`
              );
              fileRecord.size_bytes = stats.size;
              summary.size_discrepancies_fixed++;
            }
            fileRecord.storage_path = filePath;
            fileRecord.is_orphaned = false;
            await fileRecord.save();
            summary.total_size_synced += stats.size;
          }
        }
      } catch (err) {
        logger.error(`[StorageSync] Error scanning directory for user ${userId}: ${err.message}`);
      }
    }

    // Mark DB records not seen on disk as orphaned
    const orphansToMark = await File.find({
      user: userId,
      _id: { $nin: Array.from(seenFileIds).map((id) => new mongoose.Types.ObjectId(id)) },
      is_orphaned: false,
      is_deleted: false,
    });

    if (orphansToMark.length > 0) {
      for (const orphan of orphansToMark) {
        logger.warn(`[StorageSync] Marking file as orphaned for user ${userId}: ${orphan.name} (${orphan._id})`);
        orphan.is_orphaned = true;
        await orphan.save();
      }
      summary.orphans_identified += orphansToMark.length;
    }

    // Finally recalculate used_bytes for this user
    await recalculateUsedBytes(userId);
  }

  const duration = ((Date.now() - startTime) / 1000).toFixed(2);
  logger.info(`[StorageSync] Finished deep scan in ${duration}s. Summary: ${JSON.stringify(summary)}`);
  return summary;
}

// ─── Filename Uniqueness ──────────────────────────────────────────────────────

/**
 * Ensure the display name (stored in DB) is unique within a folder.
 * The physical path is always <fileId>.<ext> — this only affects DB `name`.
 *
 * @param {string} userId
 * @param {string|null} folderId
 * @param {string} originalName
 * @returns {Promise<string>}
 */
async function getUniqueFilename(userId, folderId, originalName) {
  const extIndex = originalName.lastIndexOf(".");
  const nameWithoutExt = extIndex > 0 ? originalName.substring(0, extIndex) : originalName;
  const ext = extIndex > 0 ? originalName.substring(extIndex) : "";

  let name = originalName;
  let counter = 1;

  while (await File.exists({ user: userId, folder: folderId || null, name, is_deleted: false })) {
    name = `${nameWithoutExt} (${counter})${ext}`;
    counter++;
  }

  return name;
}

// ─── Copy ─────────────────────────────────────────────────────────────────────

/**
 * Internal helper to copy a single file.
 * The copy gets its own stable physical path based on its new DB ObjectId.
 */
async function copyFileInternal(userId, fileId, targetFolderId) {
  const sourceFile = await File.findOne({ _id: fileId, user: userId });
  if (!sourceFile) {
    return;
  }

  // Enforce quota before duplicating — a copy consumes as much space as the original.
  const hasQuota = await checkQuota(userId, sourceFile.size_bytes);
  if (!hasQuota) {
    throw new AppError(ErrorMessages.QUOTA_EXCEEDED, HttpStatus.FORBIDDEN);
  }

  const uniqueName = await getUniqueFilename(userId, targetFolderId, sourceFile.original_name);
  const ext = path.extname(sourceFile.original_name);

  // Create the DB record first to get a stable _id
  const newFileData = sourceFile.toObject();
  delete newFileData._id;
  delete newFileData.createdAt;
  delete newFileData.updatedAt;

  // Temp placeholder — we update storage_path right after
  const newFile = await File.create({
    ...newFileData,
    name: uniqueName,
    folder: targetFolderId || null,
    storage_path: "pending",
    thumbnail_path: null,
  });

  const newPath = getPhysicalFilePath(userId, newFile._id.toString(), ext);

  // Copy physical file
  if (fs.existsSync(sourceFile.storage_path)) {
    fs.copyFileSync(sourceFile.storage_path, newPath);
  }

  newFile.storage_path = newPath;
  await newFile.save();

  // Update user quota atomically
  await User.findByIdAndUpdate(userId, { $inc: { used_bytes: sourceFile.size_bytes } });

  return newFile;
}

/**
 * Internal helper to recursively copy a folder.
 */
async function copyFolderInternal(userId, folderId, targetFolderId) {
  const sourceFolder = await Folder.findOne({ _id: folderId, user: userId });
  if (!sourceFolder) {
    return;
  }

  const newFolder = await Folder.create({
    name: sourceFolder.name,
    user: userId,
    parent: targetFolderId || null,
    path: targetFolderId ? "child" : "/",
  });

  const files = await File.find({ folder: folderId, user: userId, is_deleted: false });
  for (const file of files) {
    await copyFileInternal(userId, file._id, newFolder._id);
  }

  const subfolders = await Folder.find({ parent: folderId, user: userId, is_deleted: false });
  for (const subfolder of subfolders) {
    await copyFolderInternal(userId, subfolder._id, newFolder._id);
  }

  return newFolder;
}

// ─── Bulk Operations ──────────────────────────────────────────────────────────

async function bulkMove(userId, items, targetFolderId) {
  if (targetFolderId) {
    const folder = await Folder.findOne({ _id: targetFolderId, user: userId });
    if (!folder) {
      throw new AppError(ErrorMessages.FOLDER_NOT_FOUND, HttpStatus.NOT_FOUND);
    }
  }
  await Promise.all(items.map((item) => DbUtils.moveItem(item.type, item.id, targetFolderId, userId)));
}

async function bulkCopy(userId, items, targetFolderId) {
  if (targetFolderId) {
    const folder = await Folder.findOne({ _id: targetFolderId, user: userId });
    if (!folder) {
      throw new AppError(ErrorMessages.FOLDER_NOT_FOUND, HttpStatus.NOT_FOUND);
    }
  }
  for (const item of items) {
    if (item.type === "file") {
      await copyFileInternal(userId, item.id, targetFolderId);
    } else if (item.type === "folder") {
      await copyFolderInternal(userId, item.id, targetFolderId);
    }
  }
}

// ─── Zip Export ───────────────────────────────────────────────────────────────

/**
 * Shared logic to finalize a file upload (Optimization -> Encryption -> DB Record)
 */
async function finalizeUploadedFile({
  userId,
  folderId,
  tempFilePath,
  originalName,
  mimeType,
  size,
  category: _category, // caller-supplied; overridden by finalCategory after magic-bytes verification
  extension,
  fileId = new mongoose.Types.ObjectId(),
  metadata = {},
  hash = "",
  extra = {},
}) {
  let finalSize = size;
  let finalMimeType = mimeType;
  const finalExtension = extension;
  let finalUploadPath = tempFilePath;

  // 0. Verify magic bytes to prevent MIME spoofing
  const fileTypeResult = await fileTypeFromFile(finalUploadPath);

  if (!fileTypeResult) {
    // file-type returned null: text/XML/JSON/SVG have no binary signature and are expected here.
    // A zero-byte file has no content to detect — reject it regardless of claimed MIME.
    if (finalSize === 0) {
      await fs.promises.unlink(finalUploadPath).catch(() => {});
      throw new AppError(ErrorMessages.FILE_TYPE_NOT_ALLOWED, HttpStatus.BAD_REQUEST);
    }
    // Any other claimed type is rejected unless it is in the allowlist.
    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      logger.warn(
        `[Upload] Rejected ${originalName}: no magic bytes detected and '${mimeType}' is not in the allowlist.`
      );
      await fs.promises.unlink(finalUploadPath).catch(() => {});
      throw new AppError(ErrorMessages.FILE_TYPE_NOT_ALLOWED, HttpStatus.BAD_REQUEST);
    }
  } else {
    if (!ALLOWED_MIME_TYPES.has(fileTypeResult.mime)) {
      logger.warn(
        `[Upload] Rejected ${originalName}: Magic byte detected ${fileTypeResult.mime} which is not allowed.`
      );
      await fs.promises.unlink(finalUploadPath).catch(() => {});
      throw new AppError(ErrorMessages.FILE_TYPE_NOT_ALLOWED, HttpStatus.BAD_REQUEST);
    }
    finalMimeType = fileTypeResult.mime;
  }

  // Recompute category from the verified MIME — the caller's category may have been
  // derived from a fallback MIME (e.g. application/octet-stream) before detection ran.
  const finalCategory = MetadataService.getCategory(finalMimeType, originalName);

  // 1. Optimize video (Fast Start) before encryption if needed
  if (finalCategory === FileCategories.VIDEO) {
    const lowerExt = extension.toLowerCase();
    if (lowerExt === VideoExtensions.MP4 || lowerExt === VideoExtensions.MOV) {
      const optimizedPath = TempFileUtils.createTempPath("cloud-drive-optimized", `.${VideoExtensions.MP4}`);
      try {
        await MediaUtils.relocateMoovAtom(tempFilePath, optimizedPath);
        // Clean up original temp file
        await fs.promises.unlink(tempFilePath).catch(() => {});
        finalUploadPath = optimizedPath;
        finalSize = fs.statSync(finalUploadPath).size;
        logger.info(`[Upload] Web-optimized video (Fast Start): ${originalName} (Size: ${finalSize})`);
      } catch (err) {
        logger.warn(
          `[Upload] Fast-start optimization failed for ${originalName}, continuing with original: ${err.message}`
        );
      }
    }
  }

  // 1a. Extract metadata if caller did not supply any (e.g. chunked uploads skip this step).
  //     This guarantees file.metadata.codec is populated for ALL uploads, which is crucial
  //     for detecting HEVC-in-MP4 when needsVideoPreview is called later.
  if (!metadata || Object.keys(metadata).length === 0) {
    try {
      const { metadata: extracted, extra: extractedExtra } = await MetadataService.extractMetadata(
        finalUploadPath,
        finalCategory
      );
      metadata = extracted;
      // Merge extra fields (e.g. audio_metadata, gps, taken_at) so chunked uploads
      // also benefit from these enrichments.
      extra = { ...extractedExtra, ...extra };
      logger.debug(`[Upload] Metadata extracted on-demand for ${originalName}: codec=${metadata?.codec ?? "n/a"}`);
    } catch (metaErr) {
      logger.warn(`[Upload] On-demand metadata extraction failed for ${originalName}: ${metaErr.message}`);
    }
  }

  // 2. Setup encryption & storage
  const user = await User.findById(userId).select("+encryption_key_wrapped");
  if (!user || !user.encryption_key_wrapped) {
    throw new AppError(ErrorMessages.ENCRYPTION_KEYS_MISSING, HttpStatus.INTERNAL_SERVER_ERROR);
  }

  const iv = CryptoUtils.generateFileIv();
  const stablePath = getPhysicalFilePath(userId, fileId.toString(), `.${finalExtension}`);

  const plaintextKey = CryptoUtils.unwrapUserKey(user.encryption_key_wrapped);
  const cipher = CryptoUtils.getCipherStream(plaintextKey, iv);

  // 3. Encrypt and save to disk
  await new Promise((resolve, reject) => {
    const readStream = fs.createReadStream(finalUploadPath);
    const writeStream = fs.createWriteStream(stablePath);

    readStream.pipe(cipher).pipe(writeStream).on("finish", resolve).on("error", reject);

    readStream.on("error", reject);
    cipher.on("error", reject);
  });

  // 3a. Compute HMAC over the ciphertext for storage-integrity verification on download
  const integrityHmac = await CryptoUtils.computeFileHmac(plaintextKey, stablePath);

  // 4. Cleanup final temp file
  await fs.promises.unlink(finalUploadPath).catch(() => {});

  // 5. Create DB record
  const uniqueName = await getUniqueFilename(userId, folderId, originalName);
  const file = await File.create({
    _id: fileId,
    user: userId,
    folder: folderId === "null" || !folderId ? null : folderId,
    name: uniqueName,
    original_name: originalName,
    mime_type: finalMimeType,
    extension: finalExtension,
    category: finalCategory,
    size_bytes: finalSize,
    storage_path: stablePath,
    encryption_iv: iv.toString("hex"),
    integrity_hmac: integrityHmac,
    metadata,
    hash,
    ...extra,
  });

  // 6. Housekeeping
  await User.findByIdAndUpdate(userId, { $inc: { used_bytes: finalSize } });
  SocketService.emitToUser(userId, SocketEvents.FILE_CHANGE, { action: SocketActions.UPLOAD, file });

  return file;
}

async function processUpload(userId, folderId, fileObj) {
  try {
    await FolderUtils.assertFolderOwned(userId, folderId);
  } catch (ex) {
    FileUtils.cleanupFile(fileObj.path);
    throw ex;
  }

  const hasQuota = await checkQuota(userId, fileObj.size);
  if (!hasQuota) {
    FileUtils.cleanupFile(fileObj.path);
    throw new AppError(ErrorMessages.QUOTA_EXCEEDED, HttpStatus.FORBIDDEN);
  }

  const extension = FileUtils.getFileExtension(fileObj.originalname);
  const category = MetadataService.getCategory(fileObj.mimetype, fileObj.originalname);

  // Extract metadata BEFORE encryption/optimization
  const [{ metadata, extra }, hash] = await Promise.all([
    MetadataService.extractMetadata(fileObj.path, category),
    MetadataService.calculateHash(fileObj.path),
  ]);

  return finalizeUploadedFile({
    userId,
    folderId,
    tempFilePath: fileObj.path,
    originalName: fileObj.originalname,
    mimeType: fileObj.mimetype,
    size: fileObj.size,
    category,
    extension,
    metadata,
    hash,
    extra,
  });
}

async function prepareZipPayload(userId, items) {
  const user = await User.findById(userId).select("+encryption_key_wrapped");
  if (!user || !user.encryption_key_wrapped) {
    throw new AppError(ErrorMessages.ENCRYPTION_KEYS_MISSING, HttpStatus.INTERNAL_SERVER_ERROR);
  }

  const plaintextKey = CryptoUtils.unwrapUserKey(user.encryption_key_wrapped);
  const zipItems = [];

  for (const item of items) {
    if (item.type === "file") {
      const file = await File.findOne({ _id: item.id, user: userId });
      if (file && fs.existsSync(file.storage_path)) {
        zipItems.push({
          path: file.storage_path,
          name: file.original_name || file.name,
          type: "file",
          userKey: plaintextKey,
          iv: Buffer.from(file.encryption_iv, "hex"),
        });
      }
    } else if (item.type === "folder") {
      // Need a custom collector that also attaches keys
      await collectFolderFilesEncrypted(item.id, userId, "", zipItems, plaintextKey);
    }
  }
  return zipItems;
}

async function collectFolderFilesEncrypted(folderId, userId, parentPath, zipItems, plaintextKey) {
  const folder = await Folder.findOne({ _id: folderId, user: userId });
  if (!folder) {
    return;
  }

  const currentPath = parentPath ? `${parentPath}/${folder.name}` : folder.name;

  const files = await File.find({ folder: folderId, user: userId, is_deleted: false });
  for (const f of files) {
    if (fs.existsSync(f.storage_path)) {
      zipItems.push({
        path: f.storage_path,
        name: `${currentPath}/${f.original_name || f.name}`,
        type: "file",
        userKey: plaintextKey,
        iv: Buffer.from(f.encryption_iv, "hex"),
      });
    }
  }

  const subfolders = await Folder.find({ parent: folderId, user: userId, is_deleted: false });
  for (const sf of subfolders) {
    await collectFolderFilesEncrypted(sf._id, userId, currentPath, zipItems, plaintextKey);
  }
}

// ─── Exports ──────────────────────────────────────────────────────────────────

// ─── Query helpers ────────────────────────────────────────────────────────────

async function getFiles(userId, queryParams) {
  const { folderId, search, extension, isFavorite, recursive, pg, pn, ps, category } = queryParams;

  let query = { user: userId, is_deleted: false };

  if (search && search !== "null" && search !== "undefined") {
    query.name = { $regex: escapeRegex(search), $options: "i" };
  }

  const isRecursive = recursive === "true" || recursive === true;
  const isFav = isFavorite === "true" || isFavorite === true;

  if (folderId && folderId !== "null" && folderId !== "undefined") {
    if (!(search && isRecursive)) {
      query.folder = folderId;
    }
  } else if (!search && !isRecursive && !isFav && !category) {
    query.folder = null;
  }

  if (extension) {
    query.extension = extension.toLowerCase();
  }
  if (isFav) {
    query.is_favorite = true;
  }

  query = applyAdvancedFilters(query, queryParams, false);

  const page = pg || pn;
  const sort = isFav ? "-favorited_at -_id" : "-createdAt -_id";

  return paginateQuery(File, query, { pg: page, ps, sort, populate: { path: "folder", select: "name" } });
}

async function getRecentFiles(userId, queryParams) {
  const { limit, search, pg, pn, ps } = queryParams;

  let query = { user: userId, is_deleted: false };

  if (search && search !== "null" && search !== "undefined") {
    query.name = { $regex: escapeRegex(search), $options: "i" };
  }

  query = applyAdvancedFilters(query, queryParams, false);

  const page = pg || pn;
  const pageSize = ps || limit || DefaultPagination.pageSize;

  return paginateQuery(File, query, {
    pg: page,
    ps: pageSize,
    sort: "-last_opened_at -_id", // _id keeps the order stable between pages when times are equal
    populate: { path: "folder", select: "name" },
  });
}

// ─── File CRUD ────────────────────────────────────────────────────────────────

async function renameFile(userId, fileId, name) {
  const file = await File.findOneAndUpdate({ _id: fileId, user: userId }, { name }, { new: true });
  if (!file) {
    throw new AppError(ErrorMessages.FILE_NOT_FOUND, HttpStatus.NOT_FOUND);
  }
  return file;
}

async function moveFile(userId, fileId, folderId) {
  if (folderId) {
    const folder = await Folder.findOne({ _id: folderId, user: userId });
    if (!folder) {
      throw new AppError(ErrorMessages.FOLDER_NOT_FOUND, HttpStatus.NOT_FOUND);
    }
  }
  const file = await DbUtils.moveItem(ItemTypes.FILE, fileId, folderId, userId);
  if (!file) {
    throw new AppError(ErrorMessages.FILE_NOT_FOUND, HttpStatus.NOT_FOUND);
  }
  return file;
}

async function copyFile(userId, fileId, folderId) {
  const file = await DbUtils.copyRecursive(ItemTypes.FILE, fileId, folderId, userId);
  if (!file) {
    throw new AppError(ErrorMessages.FILE_NOT_FOUND, HttpStatus.NOT_FOUND);
  }
  return file;
}

async function deleteFile(userId, fileId) {
  const file = await File.findOne({ _id: fileId, user: userId });
  if (!file) {
    throw new AppError(ErrorMessages.FILE_NOT_FOUND, HttpStatus.NOT_FOUND);
  }
  await DbUtils.softDeleteRecursive(ItemTypes.FILE, fileId, userId, true);
}

async function bulkDelete(userId, items) {
  await Promise.all(items.map((item) => DbUtils.softDeleteRecursive(item.type, item.id, userId, true)));
}

async function touchFile(userId, fileId) {
  const file = await File.findOne({ _id: fileId, user: userId });
  if (!file) {
    throw new AppError(ErrorMessages.FILE_NOT_FOUND, HttpStatus.NOT_FOUND);
  }
  file.last_opened_at = new Date();
  await file.save();
  return file;
}

async function toggleFileFavorite(userId, fileId) {
  const file = await File.findOne({ _id: fileId, user: userId });
  if (!file) {
    throw new AppError(ErrorMessages.FILE_NOT_FOUND, HttpStatus.NOT_FOUND);
  }
  file.is_favorite = !file.is_favorite;
  file.favorited_at = file.is_favorite ? new Date() : null;
  await file.save();
  return file;
}

async function updateFileTags(userId, fileId, tags) {
  const file = await File.findOneAndUpdate({ _id: fileId, user: userId }, { tags }, { new: true });
  if (!file) {
    throw new AppError(ErrorMessages.FILE_NOT_FOUND, HttpStatus.NOT_FOUND);
  }
  return file;
}

async function getPlaybackInfo(userId, fileId) {
  const file = await File.findOne({ _id: fileId, user: userId });
  if (!file) {
    throw new AppError(ErrorMessages.FILE_NOT_FOUND, HttpStatus.NOT_FOUND);
  }

  const isVideo = file.category === FileCategories.VIDEO;
  const isAudio = file.category === FileCategories.AUDIO;

  if (!isVideo && !isAudio) {
    throw new AppError(ErrorMessages.PLAYBACK_TYPE_UNSUPPORTED, HttpStatus.BAD_REQUEST);
  }

  const id = file._id.toString();
  const nativePlayback = isVideo
    ? !MediaUtils.needsVideoPreview(file.storage_path, file.mime_type, file.metadata?.codec)
    : MediaUtils.BROWSER_NATIVE_AUDIO_MIMES.has(file.mime_type);

  const playbackUrl = nativePlayback ? `/api/v1/files/${id}/preview` : `/api/v1/files/${id}/hls/master.m3u8`;

  return {
    fileId: id,
    mimeType: file.mime_type,
    category: file.category,
    nativePlayback,
    playbackUrl,
    audioMetadata: file.audio_metadata || null,
  };
}

// ─── Streaming auth helper ────────────────────────────────────────────────────

/**
 * Fetch file record and decryption credentials for a user.
 * Used by controllers that need to stream/decrypt file bytes.
 */
async function getFileWithKey(userId, fileId) {
  const file = await File.findOne({ _id: fileId, user: userId }).select("+integrity_hmac");
  if (!file) {
    throw new AppError(ErrorMessages.FILE_NOT_FOUND, HttpStatus.NOT_FOUND);
  }

  const user = await User.findById(userId).select("+encryption_key_wrapped");
  if (!user || !user.encryption_key_wrapped || !file.encryption_iv) {
    throw new AppError(ErrorMessages.ENCRYPTION_KEYS_MISSING, HttpStatus.INTERNAL_SERVER_ERROR);
  }

  const plaintextKey = CryptoUtils.unwrapUserKey(user.encryption_key_wrapped);

  if (file.integrity_hmac) {
    const valid = await CryptoUtils.verifyFileHmac(plaintextKey, file.storage_path, file.integrity_hmac);
    if (!valid) {
      logger.error(`[FileService] HMAC verification failed for file ${file._id} — storage may be corrupted`);
      throw new AppError("Storage integrity check failed", HttpStatus.INTERNAL_SERVER_ERROR);
    }
  } else {
    logger.warn(`[FileService] integrity_hmac absent for file ${file._id} — legacy file`);
  }

  const iv = Buffer.from(file.encryption_iv, "hex");
  return { file, user, plaintextKey, iv };
}

async function getUserQuota(userId) {
  const user = await User.findById(userId);
  if (!user) {
    throw new AppError(ErrorMessages.USER_NOT_FOUND, HttpStatus.NOT_FOUND);
  }
  return { quota_bytes: user.quota_bytes, used_bytes: user.used_bytes };
}

const MIN_THUMB_BYTES = 2000;

/**
 * Ensures a valid encrypted thumbnail exists for the given file, generating
 * one if needed. Returns { thumbPath, thumbIv } when ready, null otherwise.
 */
async function getOrGenerateThumbnail(file, plaintextKey, iv) {
  const userId = file.user.toString();
  const fileId = file._id.toString();
  const thumbDir = getThumbnailDir(userId);
  const thumbPath = path.join(thumbDir, `${fileId}.jpg`);

  const thumbSize = fs.existsSync(thumbPath) ? fs.statSync(thumbPath).size : 0;
  const thumbExistsAndValid = thumbSize >= MIN_THUMB_BYTES && !!file.thumbnail_iv;

  if (!thumbExistsAndValid && fs.existsSync(thumbPath)) {
    fs.unlinkSync(thumbPath);
    if (file.thumbnail_path || file.thumbnail_iv) {
      file.thumbnail_path = null;
      file.thumbnail_iv = null;
      await file.save();
    }
  }

  if (!thumbExistsAndValid) {
    if (!fs.existsSync(file.storage_path)) {
      return null;
    }
    try {
      const thumbIv = CryptoUtils.generateFileIv();
      const tempThumbPath = `${thumbPath}.tmp`;

      if (file.category === FileCategories.IMAGE || file.mime_type?.startsWith("image/")) {
        await MediaUtils.generateImageThumbnail(file.storage_path, tempThumbPath, plaintextKey, iv);
      } else if (file.category === FileCategories.VIDEO || file.mime_type?.startsWith("video/")) {
        await MediaUtils.generateVideoThumbnail(file.storage_path, thumbDir, `${fileId}.jpg.tmp`, plaintextKey, iv);
      } else if (file.category === FileCategories.AUDIO || file.mime_type?.startsWith("audio/")) {
        await MediaUtils.extractAudioAlbumArt(file.storage_path, tempThumbPath, plaintextKey, iv);
      } else {
        return null;
      }

      const tempThumbSize = fs.existsSync(tempThumbPath) ? fs.statSync(tempThumbPath).size : 0;
      if (tempThumbSize >= MIN_THUMB_BYTES) {
        const cipher = CryptoUtils.getCipherStream(plaintextKey, thumbIv);
        await new Promise((resolve, reject) => {
          const readStream = fs.createReadStream(tempThumbPath);
          const writeStream = fs.createWriteStream(thumbPath);
          readStream.pipe(cipher).pipe(writeStream).on("finish", resolve).on("error", reject);
        });
        await fs.promises.unlink(tempThumbPath).catch(() => {});
        file.thumbnail_path = thumbPath;
        file.thumbnail_iv = thumbIv.toString("hex");
        await file.save();
      } else {
        if (fs.existsSync(tempThumbPath)) {
          fs.unlinkSync(tempThumbPath);
        }
        logger.warn(`[FileService] Thumbnail undersized (${tempThumbSize}B < ${MIN_THUMB_BYTES}B) for ${fileId}`);
        return null;
      }
    } catch (err) {
      logger.warn(`[FileService] Thumbnail generation failed for ${fileId}: ${err.message}`);
      return null;
    }
  }

  if (!file.thumbnail_iv) {
    return null;
  }

  return { thumbPath, thumbIv: Buffer.from(file.thumbnail_iv, "hex") };
}

const FileService = {
  getUserDir,
  getPhysicalFilePath,
  getChunksDir,
  getThumbnailDir,

  checkQuota,
  recalculateUsedBytes,
  deepSyncStorage,
  getUniqueFilename,
  bulkMove,
  bulkCopy,
  prepareZipPayload,
  processUpload,
  finalizeUploadedFile,

  // Query helpers
  getFiles,
  getRecentFiles,

  // File CRUD
  renameFile,
  moveFile,
  copyFile,
  deleteFile,
  bulkDelete,
  touchFile,
  toggleFileFavorite,
  updateFileTags,
  getPlaybackInfo,
  getFileWithKey,
  getOrGenerateThumbnail,
  getUserQuota,
};

export default FileService;
