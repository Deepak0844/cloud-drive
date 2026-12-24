import { and, asc, eq, inArray, like, not } from "drizzle-orm";

// Db
import { db } from "@db/client";
import { transfers } from "@db/schema/schema";

// Lib
import { PHOTO_TRANSFER_PREFIX } from "@lib/photoTransfers";

const isPhotoRow = like(transfers.id, `${PHOTO_TRANSFER_PREFIX}%`);

/** Adds rows that do not exist yet and leaves existing ones as they are. */
function insertMissing(rows) {
  return db.insert(transfers).values(rows).onConflictDoNothing();
}

/**
 * Oldest pending upload. Files the user picked come first, so they never wait behind a photo backup.
 *
 * @param {{ includePhotos: boolean }} options
 * @returns {Promise<object|undefined>}
 */
async function getNextPendingUpload({ includePhotos }) {
  const isPendingUpload = and(eq(transfers.type, "upload"), eq(transfers.status, "pending"));
  const [row] = await db
    .select()
    .from(transfers)
    .where(includePhotos ? isPendingUpload : and(isPendingUpload, not(isPhotoRow)))
    .orderBy(asc(isPhotoRow), asc(transfers.createdAt))
    .limit(1);
  return row;
}

/**
 * Queues failed photo uploads again. They keep their uploadId, because the server may have finished them. If it
 * did not, they start over (uploadedChunks is null), because the photo may have been edited since.
 */
function requeueFailedPhotos() {
  return db
    .update(transfers)
    .set({ status: "pending", uploadedChunks: null, updatedAt: new Date().toISOString() })
    .where(and(isPhotoRow, eq(transfers.status, "failed")));
}

function upsertTransfer(transfer) {
  return db.insert(transfers).values(transfer).onConflictDoUpdate({
    target: transfers.id,
    set: transfer,
  });
}

function getByStatus(statuses) {
  return db.select().from(transfers).where(inArray(transfers.status, statuses));
}

function getById(id) {
  return db.select().from(transfers).where(eq(transfers.id, id));
}

function updateProgress(id, progress, resumeData = null) {
  return db
    .update(transfers)
    .set({ progress, resumeData, updatedAt: new Date().toISOString() })
    .where(eq(transfers.id, id));
}

function updateUploadChunks(id, uploadedChunks) {
  return db.update(transfers).set({ uploadedChunks, updatedAt: new Date().toISOString() }).where(eq(transfers.id, id));
}

function markComplete(id) {
  return db
    .update(transfers)
    .set({ status: "complete", resumeData: null, uploadedChunks: null, updatedAt: new Date().toISOString() })
    .where(eq(transfers.id, id));
}

function markFailed(id, retryCount) {
  return db
    .update(transfers)
    .set({ status: "failed", retryCount, updatedAt: new Date().toISOString() })
    .where(eq(transfers.id, id));
}

function markCancelled(id) {
  return db
    .update(transfers)
    .set({ status: "cancelled", updatedAt: new Date().toISOString() })
    .where(eq(transfers.id, id));
}

function clearCompleted() {
  return db.delete(transfers).where(eq(transfers.status, "complete"));
}

function deleteById(id) {
  return db.delete(transfers).where(eq(transfers.id, id));
}

function updateStatus(id, status) {
  return db.update(transfers).set({ status, updatedAt: new Date().toISOString() }).where(eq(transfers.id, id));
}

const transfersRepository = {
  insertMissing,
  getNextPendingUpload,
  requeueFailedPhotos,
  upsertTransfer,
  getByStatus,
  getById,
  updateProgress,
  updateUploadChunks,
  markComplete,
  markFailed,
  markCancelled,
  clearCompleted,
  deleteById,
  updateStatus,
};

export default transfersRepository;
