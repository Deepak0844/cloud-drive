import { File, Paths } from "expo-file-system/next";
import { and, eq, isNotNull, isNull } from "drizzle-orm";

// Db
import { db } from "@db/client";
import { items } from "@db/schema/schema";

// Transformer
import FileTransformer from "@api/fileTransformer";

// Config
import Config from "@config";

// Without isOffline, so that saving a list again keeps the user's choice
function _toRow(item) {
  return {
    id: item.id,
    parentId: item.parent ?? item.folderId ?? null, // a folder names its "parent", a file its folder
    name: item.name,
    type: item.type === "folder" ? "folder" : "file",
    size: item.size ?? null,
    mimeType: item.mimeType ?? null,
    updatedAt: item.updatedAt ?? null,
  };
}

// With the same addresses as an item from the API
function _fromRow(row) {
  return row.type === "folder" ? row : FileTransformer.normalizeItem({ ...row, folderId: row.parentId });
}

/** @param {object[]} newItems files and folders as the API returns them */
async function upsertItems(newItems) {
  for (const item of newItems) {
    const row = _toRow(item);
    await db.insert(items).values(row).onConflictDoUpdate({ target: items.id, set: row });
  }
}

/**
 * @param {string} folderId  "root" for the top level, which is stored as null
 * @returns {Promise<object[]>} the saved items
 */
async function queryItems(folderId) {
  const isInFolder = folderId === "root" ? isNull(items.parentId) : eq(items.parentId, folderId);
  const rows = await db.select().from(items).where(isInFolder);
  return rows.map(_fromRow);
}

/** The files kept on the phone that lie in a folder. The phone may not know that folder. */
async function queryMarkedFilesInFolders() {
  const rows = await db
    .select()
    .from(items)
    .where(and(eq(items.isOffline, 1), isNotNull(items.parentId)));
  return rows.map(_fromRow);
}

function getMarkedFiles() {
  return db.select().from(items).where(eq(items.isOffline, 1));
}

/** Holds one row if the user keeps the file on the phone, otherwise none. */
function getMarkedFile(id) {
  return db
    .select()
    .from(items)
    .where(and(eq(items.id, id), eq(items.isOffline, 1)));
}

/** Also saves the file itself: one opened from a search or the favorites is not in the table yet. */
function markOffline(file) {
  return db
    .insert(items)
    .values({ ..._toRow(file), isOffline: 1 })
    .onConflictDoUpdate({ target: items.id, set: { isOffline: 1 } });
}

function unmarkOffline(id) {
  return db.update(items).set({ isOffline: 0 }).where(eq(items.id, id));
}

function clearAll() {
  return db.delete(items);
}

function getDbSizeBytes() {
  const file = new File(Paths.document, "SQLite", Config.DB_NAME);
  return file.exists ? file.size : 0;
}

const itemsRepository = {
  upsertItems,
  queryItems,
  queryMarkedFilesInFolders,
  getMarkedFiles,
  getMarkedFile,
  markOffline,
  unmarkOffline,
  clearAll,
  getDbSizeBytes,
};

export default itemsRepository;
