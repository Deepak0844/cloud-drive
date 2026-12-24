import { Directory, File, Paths } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import * as MediaLibrary from "expo-media-library/legacy";
import uuid from "react-native-uuid";

// Lib
import nativeTransfer from "@lib/nativeTransfer";
import { fetchWithAuth } from "@lib/authSession";
import { toPathSegment } from "@lib/pathSegment";

// Db
import transfersRepository from "@db/repositories/transfersRepository";

// Constants
import { BulkUrls } from "@constants/serviceUrls";

// Config
import Config from "@config";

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
 * Asks the server for a zip of the given items and writes it to disk while it arrives. Runs in JavaScript, so the app
 * has to stay open. The zip goes to the cache folder and replaces the one before it.
 *
 * @param {{id: string, type: string}[]} items
 * @param {{ onProgress?: (bytes: number) => void, signal?: AbortSignal }} [options]
 * @returns {Promise<string>} local file URI of the written zip
 */
async function downloadZip(items, { onProgress = () => {}, signal } = {}) {
  const response = await fetchWithAuth(`${Config.API_SERVICE_URL}${BulkUrls.download}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items }),
    signal,
  });
  if (!response.ok) {
    const { message } = await response.json().catch(() => ({}));
    throw new Error(message ?? "The server could not prepare the zip");
  }

  const folder = new Directory(Paths.cache, "zip");
  if (folder.exists) folder.delete();
  folder.create({ intermediates: true });
  const file = new File(folder, `cloud-drive-${Date.now()}.zip`);
  file.create();

  const reader = response.body.getReader();
  const writer = file.writableStream().getWriter();
  let bytes = 0;
  try {
    let chunk = await reader.read();
    while (!chunk.done) {
      await writer.write(chunk.value);
      bytes += chunk.value.byteLength;
      onProgress(bytes);
      chunk = await reader.read();
    }
    await writer.close();
  } catch (ex) {
    await writer.abort().catch(() => {});
    file.delete();
    throw ex;
  }
  return file.uri;
}

const backgroundTransfer = { download, downloadZip, saveToGallery };

export default backgroundTransfer;
