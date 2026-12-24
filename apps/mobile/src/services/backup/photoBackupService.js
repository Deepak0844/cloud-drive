import * as MediaLibrary from "expo-media-library/legacy";
import * as Battery from "expo-battery";

// Db
import photoBackupsRepository from "@db/repositories/photoBackupsRepository";
import transfersRepository from "@db/repositories/transfersRepository";

// Lib
import { toPhotoTransferId } from "@lib/photoTransfers";
import uploadQueue from "@lib/uploadQueue";

const SCAN_PAGE_SIZE = 200;
const PHOTO = MediaLibrary.MediaType.photo;
const VIDEO = MediaLibrary.MediaType.video;

const MIME_BY_EXTENSION = {
  heic: "image/heic",
  heif: "image/heif",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  mov: "video/quicktime",
  webm: "video/webm",
  "3gp": "video/3gpp",
};

let _subscriptions = [];
let _scanPromise = null;
let _scanAgain = false;

function _mimeTypeOf(asset) {
  const extension = asset.filename.split(".").pop().toLowerCase();
  return MIME_BY_EXTENSION[extension] ?? (asset.mediaType === PHOTO ? "image/jpeg" : "video/mp4");
}

async function _queueAssets(assets) {
  const now = new Date().toISOString();
  // Transfers first: if the app dies in between, the next scan still sees these assets as new
  await transfersRepository.insertMissing(
    assets.map((asset) => ({
      id: toPhotoTransferId(asset.id),
      fileId: asset.id,
      type: "upload",
      status: "pending",
      name: asset.filename,
      dest: asset.uri,
      mimeType: _mimeTypeOf(asset),
      createdAt: now,
      updatedAt: now,
    }))
  );
  await photoBackupsRepository.insertMissing(
    assets.map((asset) => ({
      assetId: asset.id,
      fileName: asset.filename,
      mimeType: _mimeTypeOf(asset),
      status: "pending",
      createdAt: now,
    }))
  );
}

async function _scanLibrary() {
  await photoBackupsRepository.reconcileWithTransfers();
  const known = await photoBackupsRepository.getKnownAssetIds();

  async function scanFrom(cursor) {
    const { assets, endCursor, hasNextPage } = await MediaLibrary.getAssetsAsync({
      first: SCAN_PAGE_SIZE,
      after: cursor,
      mediaType: [PHOTO, VIDEO],
      sortBy: MediaLibrary.SortBy.creationTime,
    });
    const newAssets = assets.filter((asset) => !known.has(asset.id));
    if (newAssets.length > 0) await _queueAssets(newAssets);
    return hasNextPage ? scanFrom(endCursor) : undefined;
  }

  await scanFrom(undefined);
}

/** Queues every photo and video that is not backed up yet, then uploads as far as the rules allow. */
async function sync() {
  if (_scanPromise) {
    _scanAgain = true; // the library changed during a scan
    return _scanPromise;
  }
  _scanPromise = _scanLibrary().finally(() => {
    _scanPromise = null;
  });
  await _scanPromise;
  if (_scanAgain) {
    _scanAgain = false;
    return sync();
  }
  return uploadQueue.drainQueue();
}

/** Photos that already wait in the native queue would be uploaded without asking for the settings again. */
async function stop() {
  _subscriptions.forEach((subscription) => subscription.remove());
  _subscriptions = [];
  await transfersRepository.unqueuePhotos();
}

/** Starts backing up. Call again after the user changes a backup setting. */
async function start() {
  await stop();
  _subscriptions = [
    MediaLibrary.addListener(() => sync().catch(() => {})),
    Battery.addBatteryStateListener(() => uploadQueue.drainQueue().catch(() => {})),
  ];
  await transfersRepository.requeueFailedPhotos();
  await sync();
}

const photoBackupService = { start, stop };

export default photoBackupService;
