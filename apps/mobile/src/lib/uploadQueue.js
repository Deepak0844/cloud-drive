import * as FileSystem from "expo-file-system/legacy";
import * as Notifications from "expo-notifications";
import { isAxiosError } from "axios";
import uuid from "react-native-uuid";

// Db
import transfersRepository from "@db/repositories/transfersRepository";

// Lib
import backgroundTransfer from "@lib/backgroundTransfer";
import { getPendingUploadsDir } from "@lib/pendingUploads";
import { canBackUpNow } from "@lib/photoBackupRules";
import { isPhotoTransfer } from "@lib/photoTransfers";

// Single-flight guard: only one drain loop runs at a time. A trigger arriving mid-drain records that
// another pass is needed via drainRequested rather than being dropped.
let isDraining = false;
let drainRequested = false;

function _notify(title, body) {
  return Notifications.scheduleNotificationAsync({ content: { title, body }, trigger: null });
}

/**
 * Handles an upload that threw.
 *
 * @returns {Promise<"next"|"skipPhotos"|"stop">} what the drain loop should do
 */
async function _handleUploadError(row, ex) {
  const status = ex?.response?.status;
  const isOffline = isAxiosError(ex) && !ex.response;

  // Nothing is wrong with the file: wait for the connection or the next sign-in
  if (isOffline || status === 401) {
    await transfersRepository.updateStatus(row.id, "pending");
    return "stop";
  }
  if (isPhotoTransfer(row.id)) {
    if (status === 403) {
      await transfersRepository.updateStatus(row.id, "pending");
      await _notify("Photo backup paused", "Your cloud storage is full");
      return "skipPhotos";
    }
    // No notification: a large library would send hundreds. Failed photos are retried on next launch.
    await transfersRepository.markFailed(row.id, (row.retryCount ?? 0) + 1);
    return "next";
  }
  await transfersRepository.markFailed(row.id, (row.retryCount ?? 0) + 1);
  await _notify("Upload failed", row.name);
  return "next";
}

async function drainQueue() {
  if (isDraining) {
    // Record the request instead of no-op'ing: closes the window where a row committed just as the
    // loop's final empty query returned would otherwise wait for a later trigger (the "stranded at
    // 0%" TOCTOU). The outer do/while re-runs for it.
    drainRequested = true;
    return;
  }
  isDraining = true;
  let skipPhotos = false;
  try {
    do {
      drainRequested = false;
      // Re-query the next pending row after every upload rather than snapshotting once: the native
      // engine is single-slot, so a file enqueued mid-flight is rejected "busy" and reset to
      // "pending", and without this loop nothing would retry it (the "second upload stuck at 0%"
      // bug). "paused" is excluded — draining it would silently auto-resume and defeat the Pause
      // button. The backup rules are checked each time, because Wi-Fi can drop between two photos.
      // eslint-disable-next-line no-constant-condition -- intentional loop, exited via the breaks below
      while (true) {
        const includePhotos = !skipPhotos && (await canBackUpNow());
        const row = await transfersRepository.getNextPendingUpload({ includePhotos });
        if (!row) break;

        try {
          await backgroundTransfer.upload(row.id, row.dest, row.name, row.mimeType);
        } catch (ex) {
          const next = await _handleUploadError(row, ex);
          if (next === "stop") break;
          if (next === "skipPhotos") skipPhotos = true;
          continue;
        }

        // A row still "pending" after upload() returned means the engine was busy with a different
        // transfer — every other outcome moves it off "pending". Break and let the next trigger
        // resume rather than spinning on the same row.
        const [after] = await transfersRepository.getById(row.id);
        if (after?.status === "pending") break;
      }
    } while (drainRequested);
  } finally {
    isDraining = false;
  }
}

// Strictly-increasing createdAt across enqueues, so files added within the same millisecond (a
// multi-select batch) still sort in insertion order — plain Date.now() would tie and break the
// FIFO drain sort. Only createdAt uses this; updatedAt keeps the plain wall-clock value.
let lastCreatedAtMs = 0;
function nextCreatedAt() {
  lastCreatedAtMs = Math.max(Date.now(), lastCreatedAtMs + 1);
  return new Date(lastCreatedAtMs).toISOString();
}

async function enqueue(localUri, fileName, mimeType, folderId = null) {
  const transferId = uuid.v4();

  // Picker libraries hand back a file under Caches — an OS-purgeable directory a paused upload can
  // outlive, silently breaking Resume. Copying into documentDirectory up front makes the source as
  // durable as the transfer row; the copy is deleted once the upload completes (see upload()).
  const destDir = `${getPendingUploadsDir(FileSystem.documentDirectory)}${transferId}`;
  await FileSystem.makeDirectoryAsync(destDir, { intermediates: true }).catch(() => {});
  const dest = `${destDir}/${fileName}`;
  await FileSystem.copyAsync({ from: localUri, to: dest });

  await transfersRepository.upsertTransfer({
    id: transferId,
    fileId: transferId,
    type: "upload",
    status: "pending",
    name: fileName,
    dest,
    mimeType,
    folderId,
    createdAt: nextCreatedAt(),
    updatedAt: new Date().toISOString(),
  });

  // Fire-and-forget: kick the drain without awaiting, so a multi-select batch inserts every row
  // promptly instead of blocking each enqueue on the previous upload. drainQueue is single-flight.
  drainQueue().catch(() => {});
}

const uploadQueue = { enqueue, drainQueue };

export default uploadQueue;
