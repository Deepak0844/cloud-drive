import { File, Paths } from "expo-file-system/next";
import { and, eq, isNotNull, isNull } from "drizzle-orm";

// Db
import { db } from "@db/client";
import { items } from "@db/schema/schema";

// Transformer
import FileTransformer from "@api/fileTransformer";

// Config
import Config from "@config";

// Values of isOffline
const NOT_OFFLINE = 0;
const KEPT = 1;
const WANTED = 2; // the download has not finished yet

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
    .where(and(eq(items.isOffline, KEPT), isNotNull(items.parentId)));
  return rows.map(_fromRow);
}

function getMarkedFiles() {
  return db.select().from(items).where(eq(items.isOffline, KEPT));
}

/** Holds one row if the user keeps the file on the phone, otherwise none. */
function getMarkedFile(id) {
  return db
    .select()
    .from(items)
    .where(and(eq(items.id, id), eq(items.isOffline, KEPT)));
}

/** Also saves the file itself: one opened from a search or the favorites is not in the table yet. */
function _setOffline(file, isOffline) {
  return db
    .insert(items)
    .values({ ..._toRow(file), isOffline })
    .onConflictDoUpdate({ target: items.id, set: { isOffline } });
}

function markOffline(file) {
  return _setOffline(file, KEPT);
}

/** Remembers that the user wants to keep this file, until its download has finished. */
function wantOffline(file) {
  return _setOffline(file, WANTED);
}

function getWantedFiles() {
  return db.select().from(items).where(eq(items.isOffline, WANTED));
}

function _endWish(id, isOffline) {
  return db
    .update(items)
    .set({ isOffline })
    .where(and(eq(items.id, id), eq(items.isOffline, WANTED)));
}

function keepWanted(id) {
  return _endWish(id, KEPT);
}

function dropWanted(id) {
  return _endWish(id, NOT_OFFLINE);
}

function unmarkOffline(id) {
  return db.update(items).set({ isOffline: NOT_OFFLINE }).where(eq(items.id, id));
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
  wantOffline,
  getWantedFiles,
  keepWanted,
  dropWanted,
  unmarkOffline,
  clearAll,
  getDbSizeBytes,
};

export default itemsRepository;
