import { and, asc, eq, inArray, isNotNull, like, not } from "drizzle-orm";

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
 * Uploads that still have to be prepared for the native queue, oldest first.
 *
 * @param {{ photos: boolean, limit?: number }} options photos of the backup, or files the user picked
 * @returns {Promise<object[]>}
 */
function getPendingUploads({ photos, limit = -1 }) {
  return db
    .select()
    .from(transfers)
    .where(and(eq(transfers.type, "upload"), eq(transfers.status, "pending"), photos ? isPhotoRow : not(isPhotoRow)))
    .orderBy(asc(transfers.createdAt))
    .limit(limit);
}

function countQueuedPhotos() {
  return db.$count(transfers, and(isPhotoRow, eq(transfers.status, "queued")));
}

/** Takes waiting photos back, for example because the backup was switched off or its rules changed. */
function unqueuePhotos() {
  return db
    .update(transfers)
    .set({ status: "pending", updatedAt: new Date().toISOString() })
    .where(and(isPhotoRow, eq(transfers.status, "queued")));
}

/** Hands a prepared upload to the native queue, unless it was cancelled or paused in the meantime. */
function markQueued(id, { dest, uploadId, uploadedChunks, requiresWifi, requiresCharging }) {
  return db
    .update(transfers)
    .set({
      status: "queued",
      dest,
      uploadId,
      uploadedChunks,
      requiresWifi: requiresWifi ? 1 : 0,
      requiresCharging: requiresCharging ? 1 : 0,
      updatedAt: new Date().toISOString(),
    })
    .where(and(eq(transfers.id, id), eq(transfers.status, "pending")));
}

/**
 * Uploads that finished without JavaScript noticing still have their source in `dest`.
 *
 * @returns {Promise<string[]>} their ids; the next call no longer returns them
 */
async function takeFinishedUploads() {
  const finished = and(eq(transfers.type, "upload"), eq(transfers.status, "complete"), isNotNull(transfers.dest));
  const rows = await db.update(transfers).set({ dest: null }).where(finished).returning({ id: transfers.id });
  return rows.map((row) => row.id);
}

/** @returns {Promise<string[]>} those of the ids whose transfer needs its source file no longer */
async function getDoneIds(ids) {
  const rows = await db
    .select({ id: transfers.id })
    .from(transfers)
    .where(and(inArray(transfers.id, ids), inArray(transfers.status, ["complete", "cancelled"])));
  return rows.map((row) => row.id);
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
  return db.select().from(transfers).where(inArray(transfers.status, statuses)).orderBy(asc(transfers.createdAt));
}

function getById(id) {
  return db.select().from(transfers).where(eq(transfers.id, id));
}

function markComplete(id, cloudFileId) {
  return db
    .update(transfers)
    .set({
      status: "complete",
      cloudFileId,
      dest: null,
      uploadedChunks: null,
      errorMessage: null,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(transfers.id, id));
}

function markFailed(id, retryCount, errorMessage) {
  return db
    .update(transfers)
    .set({ status: "failed", retryCount, errorMessage, updatedAt: new Date().toISOString() })
    .where(eq(transfers.id, id));
}

function clearCompleted() {
  return db.delete(transfers).where(eq(transfers.status, "complete"));
}

function clearAll() {
  return db.delete(transfers);
}

/** Changes the status only if it is still the expected one: the native queue writes to the same table. */
function changeStatus(id, from, to) {
  return db
    .update(transfers)
    .set({ status: to, updatedAt: new Date().toISOString() })
    .where(and(eq(transfers.id, id), eq(transfers.status, from)));
}

const transfersRepository = {
  insertMissing,
  getPendingUploads,
  countQueuedPhotos,
  markQueued,
  unqueuePhotos,
  takeFinishedUploads,
  getDoneIds,
  requeueFailedPhotos,
  upsertTransfer,
  getByStatus,
  getById,
  markComplete,
  markFailed,
  clearCompleted,
  clearAll,
  changeStatus,
};

export default transfersRepository;
