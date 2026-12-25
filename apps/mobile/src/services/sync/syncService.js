// Db
import transfersRepository from "@db/repositories/transfersRepository";

// Lib
import uploadQueue from "@lib/uploadQueue";
import nativeTransfer from "@lib/nativeTransfer";
import offlineFiles from "@lib/offlineFiles";

async function drainUploadQueue() {
  await uploadQueue.drainQueue();
}

/**
 * The native queue goes on while the app is closed, so an "active" row is usually still running. Only a row the
 * native code does not know goes back: its process was ended during the transfer. Uploads are prepared again,
 * because an iOS photo may need a new copy. "paused" rows stay paused until the user resumes them.
 */
async function reconcileActiveTransfers() {
  const activeRows = await transfersRepository.getByStatus(["active"]);
  if (activeRows.length === 0) return;

  const nativeActiveTransferId = await nativeTransfer.getActiveTransferId();
  await Promise.all(
    activeRows
      .filter((row) => row.id !== nativeActiveTransferId)
      .map((row) => transfersRepository.changeStatus(row.id, "active", row.type === "upload" ? "pending" : "queued"))
  );
}

async function resumeTransfers() {
  await offlineFiles.keepFinished();
  uploadQueue.retryPhotos();
  await uploadQueue.finishMissedUploads();
  await reconcileActiveTransfers();
  await drainUploadQueue();
}

const syncService = { drainUploadQueue, resumeTransfers };

export default syncService;
