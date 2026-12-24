import * as FileSystem from "expo-file-system/legacy";
import * as MediaLibrary from "expo-media-library/legacy";
import * as Notifications from "expo-notifications";
import { Buffer } from "buffer";
import uuid from "react-native-uuid";

// Lib
import nativeTransfer from "@lib/nativeTransfer";
import { requestWithAuth } from "@lib/authSession";
import { toPathSegment } from "@lib/pathSegment";

// Db
import transfersRepository from "@db/repositories/transfersRepository";

// Constants
import { BulkUrls } from "@constants/serviceUrls";

// Config
import Config from "@config";

export const MAX_ZIP_ITEMS = 20;

// ─── Notification helpers ─────────────────────────────────────────────────────

function _showProgressNotification(title, progress) {
  return Notifications.scheduleNotificationAsync({
    content: { title, data: {}, sticky: true, progress: { max: 100, current: progress } },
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

/** @returns {Promise<string|null>} address of the downloaded file; null if the user paused or stopped the download */
function _waitForDownload(transferId) {
  return new Promise((resolve, reject) => {
    const unsubscribe = nativeTransfer.addTransferListener(({ transferId: id, status, localUri, errorMessage }) => {
      if (id !== transferId || !["complete", "failed", "paused", "cancelled"].includes(status)) return;
      unsubscribe();
      if (status === "failed") {
        reject(new Error(errorMessage));
      } else {
        resolve(status === "complete" ? localUri : null);
      }
    });
  });
}

/**
 * Adds a download to the native queue, where it waits for the transfers before it. It continues while the app is in
 * the background.
 */
async function download(fileId, url, fileName) {
  const unfinished = await transfersRepository.getByStatus(["paused", "pending", "queued", "active", "failed"]);
  const existing = unfinished.find((row) => row.fileId === fileId && row.type === "download");
  const transferId = existing?.id ?? uuid.v4();
  // A continued download keeps its name, because the part that is already there belongs to it
  const name = existing?.name ?? fileName;
  const now = new Date().toISOString();

  const result = _waitForDownload(transferId);
  if (existing) {
    await nativeTransfer.resume(transferId);
  } else {
    await transfersRepository.upsertTransfer({
      id: transferId,
      fileId,
      type: "download",
      status: "queued",
      url,
      dest: `${FileSystem.documentDirectory}downloads/${fileId}/${toPathSegment(name)}`,
      name,
      createdAt: now,
      updatedAt: now,
    });
    await nativeTransfer.resumeQueue();
  }
  return result;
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

const backgroundTransfer = { download, downloadZip, saveToGallery };

export default backgroundTransfer;
