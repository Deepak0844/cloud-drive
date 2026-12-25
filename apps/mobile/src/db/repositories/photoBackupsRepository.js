import { and, eq, inArray, like, ne, notInArray, sql } from "drizzle-orm";

import { db } from "@db/client";
import { photoBackups, transfers } from "@db/schema/schema";

// Lib
import { PHOTO_TRANSFER_PREFIX } from "@lib/photoTransfers";

/** Adds assets that are not known yet and leaves existing ones as they are. */
function insertMissing(assets) {
  return db.insert(photoBackups).values(assets).onConflictDoNothing();
}

/** @returns {Promise<Set<string>>} ids of all assets already queued or backed up */
async function getKnownAssetIds() {
  const rows = await db.select({ assetId: photoBackups.assetId }).from(photoBackups);
  return new Set(rows.map((row) => row.assetId));
}

/**
 * Brings the backup list in line with the transfers table: the native engine can finish an upload
 * while the app is closed, and older versions queued photos under ids that cannot be uploaded on iOS.
 * An asset without a usable transfer is forgotten here, so the next scan queues it again.
 */
async function reconcileWithTransfers() {
  const finished = db.select({ id: transfers.fileId }).from(transfers).where(eq(transfers.status, "complete"));
  const cloudFileId = db
    .select({ id: transfers.cloudFileId })
    .from(transfers)
    .where(and(eq(transfers.fileId, photoBackups.assetId), eq(transfers.status, "complete")))
    .limit(1);
  await db
    .update(photoBackups)
    .set({ status: "backed_up", cloudFileId: sql`${cloudFileId}`, backedUpAt: new Date().toISOString() })
    .where(and(ne(photoBackups.status, "backed_up"), inArray(photoBackups.assetId, finished)));

  const assetIds = db.select({ id: photoBackups.assetId }).from(photoBackups);
  await db
    .delete(transfers)
    .where(and(inArray(transfers.id, assetIds), notInArray(transfers.status, ["active", "complete"])));

  const queued = db
    .select({ id: transfers.fileId })
    .from(transfers)
    .where(like(transfers.id, `${PHOTO_TRANSFER_PREFIX}%`));
  await db
    .delete(photoBackups)
    .where(and(ne(photoBackups.status, "backed_up"), notInArray(photoBackups.assetId, queued)));
}

function getPendingAssets() {
  return db.select().from(photoBackups).where(eq(photoBackups.status, "pending"));
}

function markBackedUp(assetId, cloudFileId) {
  return db
    .update(photoBackups)
    .set({ status: "backed_up", cloudFileId, backedUpAt: new Date().toISOString() })
    .where(eq(photoBackups.assetId, assetId));
}

function clearAll() {
  return db.delete(photoBackups);
}

const photoBackupsRepository = {
  insertMissing,
  getKnownAssetIds,
  reconcileWithTransfers,
  getPendingAssets,
  markBackedUp,
  clearAll,
};

export default photoBackupsRepository;
