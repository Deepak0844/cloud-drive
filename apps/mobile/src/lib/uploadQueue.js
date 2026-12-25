import { Platform } from "react-native";
import * as MediaLibrary from "expo-media-library/legacy";
import { isAxiosError } from "axios";
import uuid from "react-native-uuid";

// Db
import transfersRepository from "@db/repositories/transfersRepository";
import photoBackupsRepository from "@db/repositories/photoBackupsRepository";
import Store from "@store";

// Rtk
import { api } from "@rtkQuery/api";

// Actions
import { setLastBackupTimestamp } from "@redux-slices/photoBackupSlice";

// Lib
import nativeTransfer from "@lib/nativeTransfer";
import pendingUploads from "@lib/pendingUploads";
import { requestWithAuth } from "@lib/authSession";
import { canBackUpNow } from "@lib/photoBackupRules";
import { isPhotoTransfer } from "@lib/photoTransfers";

// Constants
import { FileUrls } from "@constants/serviceUrls";
import { ApiTagTypes } from "@constants/generalConstants";
import { TIMEOUTS } from "@shared-constants";

// Utils
import { ThrottleUtils } from "@shared-utils/utils";

// Config
import Config from "@config";

// How many photos wait in the native queue. iOS photos are copied first, which takes storage.
const MAX_QUEUED_PHOTOS = Platform.select({ ios: 10, default: 200 });

// Single-flight guard: a request during a run is remembered, so a row added at that moment is not missed
let isDraining = false;
let drainRequested = false;
// Set when the server refuses a photo because the storage is full; tried again when the app is opened
let isStorageFull = false;

// ─── Preparing rows for the native queue ──────────────────────────────────────

/**
 * Photos on iOS have a ph:// address, which only the photo library can read. Copies such a photo to a
 * private file first, downloading it from iCloud if needed. The copy is reused if the upload resumes.
 */
async function _prepareSource(row) {
  if (Platform.OS !== "ios" || !isPhotoTransfer(row.id)) return row.dest;

  const copy = await pendingUploads.find(row.id, row.name);
  if (copy) return copy;
  const asset = await MediaLibrary.getAssetInfoAsync(row.fileId, { shouldDownloadFromNetwork: true });
  if (!asset?.localUri) throw new Error(`#_prepareSource :: photo is not available - ${row.fileId}`);
  return pendingUploads.create(row.id, row.name, asset.localUri.split("#")[0]);
}

/**
 * The server can have received chunks out of order. The native code continues after the last chunk before the
 * first gap.
 */
function _countContiguousChunks(uploadedChunks) {
  const received = new Set(uploadedChunks);
  const firstGap = Array.from({ length: received.size }, (_, index) => index).find((index) => !received.has(index));
  return firstGap ?? received.size;
}

/**
 * @returns {Promise<{ uploadId: string|null, uploadedChunks: number|null, fileId?: string }>} where to continue, or
 *   the id of the file if the server finished this upload after the app stopped waiting for its reply
 */
async function _getUploadPosition({ uploadId, uploadedChunks }) {
  if (!uploadId) return { uploadId: null, uploadedChunks: null };
  try {
    const url = `${Config.API_SERVICE_URL}${FileUrls.uploadStatus}?uploadId=${encodeURIComponent(uploadId)}`;
    const status = (await requestWithAuth({ url })).data.data;
    if (status.fileId) return { uploadId, uploadedChunks: null, fileId: status.fileId };
    if (uploadedChunks === null) return { uploadId: null, uploadedChunks: null };
    return { uploadId, uploadedChunks: _countContiguousChunks(status.uploadedChunks) };
  } catch (ex) {
    if (ex.response?.status === 404) return { uploadId: null, uploadedChunks: null }; // the server dropped it
    throw ex;
  }
}

async function _queueUpload(row) {
  const { fileId, ...position } = await _getUploadPosition(row);
  if (fileId) {
    await transfersRepository.markComplete(row.id, fileId);
    await _finishUpload(row, fileId);
    return;
  }
  const { wifiOnly, chargingOnly } = Store.getState().photoBackup;
  const isPhoto = isPhotoTransfer(row.id);
  await transfersRepository.markQueued(row.id, {
    ...position,
    dest: await _prepareSource(row),
    requiresWifi: isPhoto && wifiOnly,
    requiresCharging: isPhoto && chargingOnly,
  });
}

async function _getRowsToQueue() {
  const files = await transfersRepository.getPendingUploads({ photos: false });
  if (isStorageFull || !(await canBackUpNow())) return files;
  const limit = Math.max(0, MAX_QUEUED_PHOTOS - (await transfersRepository.countQueuedPhotos()));
  return [...files, ...(await transfersRepository.getPendingUploads({ photos: true, limit }))];
}

/** @returns {Promise<boolean>} false if the rest has to wait for the connection or the next sign-in */
async function _queueRows(rows) {
  for (const [index, row] of rows.entries()) {
    try {
      await _queueUpload(row);
    } catch (ex) {
      const isOffline = isAxiosError(ex) && !ex.response;
      if (isOffline || ex.response?.status === 401) return false;
      await transfersRepository.markFailed(row.id, (row.retryCount ?? 0) + 1, "The file could not be read");
    }
    // The first file starts while the others are still being prepared
    if (index === 0) await nativeTransfer.runQueue();
  }
  return true;
}

/** Hands all waiting uploads to the native queue and starts it. The native code uploads without JavaScript. */
async function drainQueue() {
  if (isDraining) {
    drainRequested = true;
    return;
  }
  isDraining = true;
  try {
    do {
      drainRequested = false;
      const canContinue = await _queueRows(await _getRowsToQueue());
      // Also without new rows: files that already wait in the queue continue. No await may follow this one
      // inside the run, or a request that arrives meanwhile would be missed.
      await nativeTransfer.runQueue();
      if (!canContinue) break;
    } while (drainRequested);
  } finally {
    isDraining = false;
  }
}

// ─── After an upload ──────────────────────────────────────────────────────────

// During a photo backup, reloading every list after every photo would flood the server
const _refreshLists = ThrottleUtils.batchCalls(
  (tags) => Store.dispatch(api.util.invalidateTags(tags)),
  TIMEOUTS.LIVE_REFRESH_MS
);

async function _finishUpload(row, cloudFileId) {
  if (isPhotoTransfer(row.id)) {
    await photoBackupsRepository.markBackedUp(row.fileId, cloudFileId).catch(() => {});
    Store.dispatch(setLastBackupTimestamp(Date.now()));
  }
  _refreshLists([ApiTagTypes.FILES, ApiTagTypes.FOLDERS, ApiTagTypes.QUOTA]);
  await pendingUploads.remove(row.id);
}

/** Does the same for uploads that finished while JavaScript was not running. */
async function finishMissedUploads() {
  const finishedIds = await transfersRepository.takeFinishedUploads();
  if (finishedIds.some(isPhotoTransfer)) {
    await photoBackupsRepository.reconcileWithTransfers();
    Store.dispatch(setLastBackupTimestamp(Date.now()));
  }
  if (finishedIds.length > 0) {
    _refreshLists([ApiTagTypes.FILES, ApiTagTypes.FOLDERS, ApiTagTypes.QUOTA]);
  }
  const doneIds = await transfersRepository.getDoneIds(await pendingUploads.getTransferIds());
  await Promise.all(doneIds.map(pendingUploads.remove));
}

async function _handleTransferEvent({ transferId, type, status, cloudFileId }) {
  if (type !== "upload") return;
  if (status === "cancelled") await pendingUploads.remove(transferId);
  if (status !== "complete") return;
  const [row] = await transfersRepository.getById(transferId);
  if (!row) return;
  await transfersRepository.markComplete(transferId, cloudFileId);
  await _finishUpload(row, cloudFileId);
  if (isPhotoTransfer(transferId)) await drainQueue(); // a place for the next photo is free
}

nativeTransfer.addTransferListener((event) => {
  _handleTransferEvent(event).catch(() => {}); // finishMissedUploads repeats what failed here
});
nativeTransfer.addQueueListener(({ reason }) => {
  if (reason === "storage-full") isStorageFull = true;
});

// ─── Adding files ─────────────────────────────────────────────────────────────

// Strictly increasing, so files added within the same millisecond keep their order in the queue
let lastCreatedAtMs = 0;
function _nextCreatedAt() {
  lastCreatedAtMs = Math.max(Date.now(), lastCreatedAtMs + 1);
  return new Date(lastCreatedAtMs).toISOString();
}

async function enqueue(localUri, fileName, mimeType, folderId = null) {
  const transferId = uuid.v4();
  const createdAt = _nextCreatedAt();
  // Pickers hand back a file in a cache folder that the system may empty while the upload waits
  const dest = await pendingUploads.create(transferId, fileName, localUri);

  await transfersRepository.upsertTransfer({
    id: transferId,
    fileId: transferId,
    type: "upload",
    status: "pending",
    name: fileName,
    dest,
    mimeType,
    folderId,
    createdAt,
    updatedAt: createdAt,
  });

  // Not awaited, so that all files of a selection are added promptly. A new file ends a pause of the queue.
  nativeTransfer
    .resumeQueue()
    .then(drainQueue)
    .catch(() => {});
}

/** Allows photos again after the storage was full. */
function retryPhotos() {
  isStorageFull = false;
}

const uploadQueue = { enqueue, drainQueue, finishMissedUploads, retryPhotos };

export default uploadQueue;
