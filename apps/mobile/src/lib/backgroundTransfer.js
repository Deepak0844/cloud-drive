import * as FileSystem from "expo-file-system/legacy";
import * as MediaLibrary from "expo-media-library/legacy";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import axios from "axios";
import { Buffer } from "buffer";
import uuid from "react-native-uuid";

// Lib
import nativeTransfer, { BusyError } from "@lib/nativeTransfer";
import { totalChunksFor } from "@lib/nativeTransfer/chunkPlan";
import { requestWithAuth } from "@lib/authSession";
import { getPendingUploadsDir, isPendingUploadCopy } from "@lib/pendingUploads";
import { isPhotoTransfer } from "@lib/photoTransfers";

// Db
import transfersRepository from "@db/repositories/transfersRepository";
import photoBackupsRepository from "@db/repositories/photoBackupsRepository";
import Store from "@store";

// Rtk
import { api } from "@rtkQuery/api";

// Actions
import { setLastBackupTimestamp } from "@redux-slices/photoBackupSlice";

// Constants
import { FileUrls, BulkUrls } from "@constants/serviceUrls";
import { ApiTagTypes } from "@constants/generalConstants";
import { TIMEOUTS } from "@shared-constants";

// Utils
import TokenStorage from "@utils/tokenStorage";
import { ThrottleUtils } from "@shared-utils/utils";

// Config
import Config from "@config";

const UPLOAD_TASK = "background-upload-task";
export const MAX_ZIP_ITEMS = 20;

// ─── Notification helpers ─────────────────────────────────────────────────────

function _showProgressNotification(title, progress) {
  return Notifications.scheduleNotificationAsync({
    content: { title, data: {}, sticky: true, progress: { max: 100, current: progress } },
    trigger: null,
  });
}

async function _updateProgressNotification(id, progress) {
  await Notifications.dismissNotificationAsync(id);
  return Notifications.scheduleNotificationAsync({
    identifier: id,
    content: { title: "Transfer in progress…", sticky: true, progress: { max: 100, current: progress } },
    trigger: null,
  });
}

function _showCompleteNotification(title) {
  return Notifications.scheduleNotificationAsync({
    content: { title, body: "Tap to open" },
    trigger: null,
  });
}

// ─── Gallery publish ────────────────────────────────────────────────────────────

/**
 * Publish an already-downloaded image/video into the device's public Gallery.
 * No-op for non-media mime types — there's no Gallery equivalent for documents.
 * @param {string} uri local file uri returned by download()
 * @param {string} mimeType
 */
async function saveToGallery(uri, mimeType) {
  const isMedia = mimeType?.startsWith("image/") || mimeType?.startsWith("video/");
  if (!isMedia) {
    return;
  }

  const { status } = await MediaLibrary.requestPermissionsAsync(true);
  if (status !== "granted") {
    throw new Error("MEDIA_LIBRARY_PERMISSION_DENIED");
  }

  await MediaLibrary.saveToLibraryAsync(uri);
}

// ─── Download ─────────────────────────────────────────────────────────────────

/**
 * Hands the download to the native BackgroundChunkTransfer module (single request, no chunking —
 * server Range support + the OS's native resumability handle resume) so it survives backgrounding.
 * Resolves on "complete" (to the local file uri) or "paused"/"cancelled" (both null, not failures),
 * rejects on "failed". "busy" deletes the just-created row — nothing else drains a pending download
 * row — and rejects with BusyError so the caller can show a distinct "try again" message.
 */
function _downloadViaNative({ transferId, fileId, url, destPath, fileName, baseUrl }) {
  return new Promise((resolve, reject) => {
    const unsubscribe = nativeTransfer.addTransferListener((event) => {
      if (event.transferId !== transferId) return;
      if (event.status === "complete") {
        unsubscribe();
        resolve(event.localUri);
      } else if (event.status === "failed") {
        unsubscribe();
        reject(new Error(`Download failed for transfer ${transferId}`));
      } else if (event.status === "busy") {
        unsubscribe();
        transfersRepository
          .deleteById(transferId)
          .catch(() => {})
          .finally(() => reject(new BusyError(transferId)));
      } else if (event.status === "paused" || event.status === "cancelled") {
        unsubscribe();
        resolve(null);
      }
    });

    // Rejects the promise on a native-side argument/decode error too — otherwise a bad argument left
    // this promise hanging forever with a leaked listener instead of surfacing as a caught exception.
    Promise.resolve(nativeTransfer.startDownload({ transferId, fileId, url, destPath, fileName, baseUrl })).catch(
      (ex) => {
        unsubscribe();
        reject(ex);
      }
    );
  });
}

async function download(fileId, url, fileName) {
  const existing = (await transfersRepository.getByStatus(["paused", "pending", "active"])).find(
    (r) => r.fileId === fileId && r.type === "download"
  );
  const transferId = existing?.id ?? uuid.v4();
  // A resumed download must keep the SAME dest path/name it started with (like upload()'s resume
  // trusting row.uploadId), since the partial file / transferId-keyed resumeData is only valid there.
  const resolvedFileName = existing?.name ?? fileName;
  const destDir = `${FileSystem.documentDirectory}downloads/${fileId}`;
  const destPath = existing?.dest ?? `${destDir}/${resolvedFileName}`;

  // Runs on every call, including resumes, so the download self-heals if the directory was removed.
  await FileSystem.makeDirectoryAsync(destDir, { intermediates: true }).catch(() => {});

  if (!existing) {
    await transfersRepository.upsertTransfer({
      id: transferId,
      fileId,
      type: "download",
      status: "active",
      url,
      dest: destPath,
      name: resolvedFileName,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  } else {
    // Resuming a paused/pending row — flip it back to "active". Native never touches status, so
    // without this the row stays stuck showing "paused" for the rest of the transfer.
    await transfersRepository.upsertTransfer({
      ...existing,
      status: "active",
      updatedAt: new Date().toISOString(),
    });
  }

  const localUri = await _downloadViaNative({
    transferId,
    fileId,
    url,
    destPath,
    fileName: resolvedFileName,
    baseUrl: Config.API_SERVICE_URL,
  });

  if (localUri !== null) {
    await transfersRepository.markComplete(transferId);
  }
  return localUri;
}

// ─── Upload ───────────────────────────────────────────────────────────────────

const CHUNK_SIZE = 5 * 1024 * 1024;

/**
 * The server's uploadStatus returns `uploadedChunks` as an array of received indices (chunks can
 * land out of order, gaps possible), not a count. Both engines upload sequentially from a single
 * numeric startChunk, so resume must use the length of the contiguous run from 0 — passing the raw
 * array to native's Int startChunk failed to decode and hung every resume.
 */
function contiguousChunkCount(uploadedChunks) {
  const sorted = [...uploadedChunks].sort((a, b) => a - b);
  let expected = 0;
  for (const idx of sorted) {
    if (idx !== expected) break;
    expected += 1;
  }
  return expected;
}

// During a photo backup, reloading every list after every photo would flood the server
const _refreshLists = ThrottleUtils.batchCalls(
  (tags) => Store.dispatch(api.util.invalidateTags(tags)),
  TIMEOUTS.LIVE_REFRESH_MS
);

/**
 * Photo-backup bookkeeping and cache invalidation shared by the native (Android) and legacy JS (iOS)
 * upload paths, once a file has genuinely finalized.
 */
async function _onUploadComplete(row, cloudFileId) {
  if (isPhotoTransfer(row.id)) {
    await photoBackupsRepository.markBackedUp(row.fileId, cloudFileId).catch(() => {});
    Store.dispatch(setLastBackupTimestamp(Date.now()));
  }
  _refreshLists([ApiTagTypes.FILES, ApiTagTypes.FOLDERS, ApiTagTypes.QUOTA]);
}

/**
 * Android: hands the chunk loop to the native BackgroundChunkTransfer module so it survives
 * backgrounding — init/status stay in JS, finalize is native. Resolves on
 * "complete"/"paused"/"cancelled" (paused/cancelled aren't failures — the row goes back to
 * pending/paused for a later drainQueue), rejects on "failed". "busy" resets the row to "pending",
 * which drainQueue already retries, so no error surfaces.
 */
function _uploadViaNative({
  transferId,
  localUri,
  fileName,
  mimeType,
  folderId,
  baseUrl,
  uploadId,
  totalChunks,
  startChunk,
  retryCount,
}) {
  return new Promise((resolve, reject) => {
    const unsubscribe = nativeTransfer.addTransferListener((event) => {
      if (event.transferId !== transferId) return;
      if (event.status === "complete") {
        unsubscribe();
        resolve(event.cloudFileId);
      } else if (event.status === "failed") {
        unsubscribe();
        reject(new Error(`Upload failed for transfer ${transferId}`));
      } else if (event.status === "busy") {
        unsubscribe();
        transfersRepository
          .updateStatus(transferId, "pending")
          .catch(() => {})
          .finally(() => resolve(null));
      } else if (event.status === "paused" || event.status === "cancelled") {
        unsubscribe();
        resolve(null);
      }
    });

    // Rejects the promise on a native-side argument/decode error too — see _downloadViaNative. A
    // malformed startChunk failing to decode is exactly what silently hung every Resume.
    Promise.resolve(
      nativeTransfer.startUpload({
        transferId,
        localUri,
        fileName,
        mimeType,
        folderId,
        baseUrl,
        uploadId,
        totalChunks,
        startChunk,
        retryCount,
      })
    ).catch((ex) => {
      unsubscribe();
      reject(ex);
    });
  });
}

/** Deletes an upload's source only if it is the app's own copy, never a media-library original. */
async function _deletePendingCopy(localUri) {
  if (!isPendingUploadCopy(localUri, FileSystem.documentDirectory)) return;
  await FileSystem.deleteAsync(localUri, { idempotent: true }).catch(() => {});
}

/**
 * Photos on iOS have a ph:// address, which only the photo library can read. Copies such a photo to a
 * private file first, downloading it from iCloud if needed. The copy is reused if the upload resumes
 * and is deleted once it completes.
 */
async function _prepareSource(row, uri) {
  if (!uri.startsWith("ph://")) return uri;

  const dir = `${getPendingUploadsDir(FileSystem.documentDirectory)}${row.id}`;
  const copy = `${dir}/${row.name}`;
  if ((await FileSystem.getInfoAsync(copy)).exists) return copy;

  const asset = await MediaLibrary.getAssetInfoAsync(row.fileId, { shouldDownloadFromNetwork: true });
  if (!asset?.localUri) throw new Error(`#_prepareSource :: photo is not available - ${row.fileId}`);

  const partial = `${copy}.part`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
  await FileSystem.deleteAsync(partial, { idempotent: true });
  await FileSystem.copyAsync({ from: asset.localUri.split("#")[0], to: partial });
  await FileSystem.moveAsync({ from: partial, to: copy });
  return copy;
}

/**
 * @returns {Promise<{ uploadedChunks: number[], fileId?: string }|null>} the chunks the server holds, and the
 *   id of the file if the upload already finished; null if the server dropped the upload
 */
async function _getUploadStatus(uploadId) {
  try {
    const url = `${Config.API_SERVICE_URL}${FileUrls.uploadStatus}?uploadId=${encodeURIComponent(uploadId)}`;
    return (await requestWithAuth({ url })).data.data;
  } catch (ex) {
    if (ex.response?.status === 404) return null;
    throw ex;
  }
}

async function _finishUpload(row, localUri, cloudFileId) {
  // Without this the row stays "active" forever — UploadProgressSheet queries getByStatus, so a
  // completed upload would never drop out of the sheet's list. Mirrors download()'s markComplete.
  await transfersRepository.markComplete(row.id);
  await _onUploadComplete(row, cloudFileId);
  await _deletePendingCopy(localUri);
}

async function upload(transferId, sourceUri, fileName, mimeType) {
  const [row] = await transfersRepository.getById(transferId);
  const localUri = await _prepareSource(row, sourceUri);
  const baseUrl = Config.API_SERVICE_URL;

  const fileInfo = await FileSystem.getInfoAsync(localUri, { size: true });
  const totalSize = fileInfo.size;
  const totalChunks = totalChunksFor(totalSize);

  const status = row.uploadId ? await _getUploadStatus(row.uploadId) : null;
  if (status?.fileId) {
    // The server finished this upload after the app stopped waiting for its reply
    return _finishUpload(row, localUri, status.fileId);
  }
  const canContinue = status !== null && row.uploadedChunks !== null;
  // The last chunk is always sent: the iOS engine finalizes when a chunk completes, never without one
  const startChunk = canContinue ? Math.min(contiguousChunkCount(status.uploadedChunks), totalChunks - 1) : 0;
  let uploadId = row.uploadId;

  if (!canContinue) {
    const initRes = await requestWithAuth({
      url: `${baseUrl}${FileUrls.uploadInit}`,
      method: "post",
      data: { fileName, mimeType, fileSize: totalSize, totalChunks, folderId: row.folderId ?? null },
    });
    uploadId = initRes.data.data.uploadId;
    await transfersRepository.upsertTransfer({
      ...row,
      uploadId,
      totalChunks,
      status: "active",
      updatedAt: new Date().toISOString(),
    });
  } else {
    // Resuming a paused/pending row — flip it back to "active". Native never touches status, so
    // without this the row stays stuck showing "paused" (and the UI offering "Resume") the whole time.
    await transfersRepository.upsertTransfer({ ...row, status: "active", updatedAt: new Date().toISOString() });
  }

  if (nativeTransfer.isNativeAvailable) {
    const cloudFileId = await _uploadViaNative({
      transferId,
      localUri,
      fileName,
      mimeType,
      folderId: row?.folderId ?? null,
      baseUrl,
      uploadId,
      totalChunks,
      startChunk,
      retryCount: row?.retryCount ?? 0,
    });
    if (cloudFileId !== null) {
      await _finishUpload(row, localUri, cloudFileId);
    }
    return;
  }

  // Legacy JS chunk-loop path — unreachable now both platforms are native (isNativeAvailable always
  // true), kept as a fallback; removal deferred until the native path is stable for a full release.
  // Register iOS background task so the OS grants extended execution time.
  const token = await TokenStorage.getAccessToken();
  TaskManager.defineTask(UPLOAD_TASK, () => TaskManager.TaskManagerTaskResult.SUCCESS);

  const notifId = await _showProgressNotification(
    `Uploading ${fileName}`,
    Math.round((startChunk / totalChunks) * 100)
  );

  for (let i = startChunk; i < totalChunks; i++) {
    const offset = i * CHUNK_SIZE;
    const chunkData = await FileSystem.readAsStringAsync(localUri, {
      encoding: FileSystem.EncodingType.Base64,
      position: offset,
      length: CHUNK_SIZE,
    });

    // Server's rawChunkMiddleware requires raw binary — NOT multipart/form-data.
    const binary = Buffer.from(chunkData, "base64");

    const chunkUrl = `${baseUrl}${FileUrls.uploadChunk}?uploadId=${encodeURIComponent(uploadId)}&chunkIndex=${i}`;
    await axios.post(chunkUrl, binary, {
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/octet-stream",
      },
    });

    await transfersRepository.updateUploadChunks(row.id, i + 1);
    const pct = Math.round(((i + 1) / totalChunks) * 100);
    await _updateProgressNotification(notifId, pct);
  }

  const finalizeRes = await axios.post(
    `${baseUrl}${FileUrls.uploadFinalize}`,
    { uploadId, fileName, folderId: row?.folderId ?? null, mimeType, totalSize },
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const cloudFileId = finalizeRes.data?.data?._id ?? finalizeRes.data?.data?.id ?? null;

  await _finishUpload(row, localUri, cloudFileId);

  // Notification failures here must not undo the upload success recorded above.
  try {
    await Notifications.dismissNotificationAsync(notifId);
    await _showCompleteNotification(`Uploaded ${fileName}`);
  } catch {
    // best-effort — upload already succeeded and is recorded as complete
  }
}

// ─── Bulk zip download ────────────────────────────────────────────────────────

/**
 * POST the selected items to /files/bulk-download and write the zip response
 * to the downloads directory. The zip is buffered in memory (axios arraybuffer),
 * so callers cap the selection size.
 * @param {{id: string, type: string}[]} items
 * @returns {Promise<string>} local file URI of the written zip
 */
async function downloadZip(items) {
  if (items.length > MAX_ZIP_ITEMS) throw new Error("TOO_MANY_ITEMS");
  const notifId = await _showProgressNotification("Preparing zip…", 0);

  try {
    const res = await requestWithAuth({
      url: `${Config.API_SERVICE_URL}${BulkUrls.download}`,
      method: "post",
      data: { items },
      responseType: "arraybuffer",
    });

    const dest = `${FileSystem.documentDirectory}downloads/bulk-${Date.now()}.zip`;
    await FileSystem.makeDirectoryAsync(`${FileSystem.documentDirectory}downloads`, { intermediates: true }).catch(
      () => {}
    );
    await FileSystem.writeAsStringAsync(dest, Buffer.from(res.data).toString("base64"), {
      encoding: FileSystem.EncodingType.Base64,
    });

    await Notifications.dismissNotificationAsync(notifId);
    await _showCompleteNotification("Zip ready");
    return dest;
  } catch (ex) {
    await Notifications.dismissNotificationAsync(notifId);
    throw ex;
  }
}

const backgroundTransfer = { download, upload, downloadZip, saveToGallery };

export default backgroundTransfer;
