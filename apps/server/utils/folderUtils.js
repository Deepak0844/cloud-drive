// Third-party modules
import mongoose from "mongoose";

// Models
import File from "#models/File.js";
import Folder from "#models/Folder.js";

// Constants
import { ErrorMessages } from "#constants/generalConstants.js";
import { HttpStatus } from "@shared-constants/constants";

// Utils
import { AppError } from "#utils/errorUtils.js";

/**
 * Ensures a destination folder belongs to the user and is not in the trash.
 *
 * @param {string} userId
 * @param {string|null|undefined} folderId  Empty (or the form value "null") means the root
 * @returns {Promise<void>}
 */
export async function assertFolderOwned(userId, folderId) {
  if (!folderId || folderId === "null") {
    return;
  }
  const isValid = mongoose.isValidObjectId(folderId);
  if (!isValid || !(await Folder.exists({ _id: folderId, user: userId, is_deleted: false }))) {
    throw new AppError(ErrorMessages.FOLDER_NOT_FOUND, HttpStatus.NOT_FOUND);
  }
}

/**
 * Returns the name itself, or "name (1)", "name (2)"... if the parent already has an active folder
 * called that.
 *
 * @param {string} userId
 * @param {string|null} parentId
 * @param {string} name
 * @returns {Promise<string>}
 */
export async function getUniqueFolderName(userId, parentId, name) {
  let candidate = name;
  let counter = 1;
  while (await Folder.exists({ user: userId, parent: parentId || null, name: candidate, is_deleted: false })) {
    candidate = `${name} (${counter})`;
    counter += 1;
  }
  return candidate;
}

/**
 * Generate breadcrumbs for a folder by traversing up the hierarchy
 * @param {Object} folder - Folder document
 * @returns {Promise<Array>} Array of breadcrumb objects with id and name
 */
export async function generateBreadcrumbs(folder) {
  const parents = [];
  let currentParentId = folder.parent;

  // Traverse up the folder hierarchy
  while (currentParentId) {
    const parent = await Folder.findOne({ _id: currentParentId, user: folder.user });
    if (!parent) {
      break;
    }

    parents.unshift({ id: parent._id, name: parent.name });
    currentParentId = parent.parent;
  }

  // Add current folder at the end
  return [...parents, { id: folder._id, name: folder.name }];
}

/**
 * Calculate the full path for a folder based on its parent
 * @param {string|null} parentId - Parent folder ID (null for root)
 * @returns {Promise<string>} Full folder path
 * @throws {Error} If parent folder not found
 */
export async function calculateFolderPath(parentId) {
  if (!parentId) {
    return "/";
  }

  const parentFolder = await Folder.findById(parentId);
  if (!parentFolder) {
    throw new AppError(ErrorMessages.FOLDER_NOT_FOUND, HttpStatus.NOT_FOUND);
  }

  // Build path: if parent is root ("/"), just add name, otherwise append to existing path
  return parentFolder.path === "/" ? `/${parentFolder.name}` : `${parentFolder.path}/${parentFolder.name}`;
}

/**
 * Validate folder hierarchy to prevent circular references
 * @param {string} folderId - Folder being moved
 * @param {string|null} targetParentId - Target parent folder ID
 * @returns {Promise<boolean>} True if valid, false if circular reference detected
 */
export async function validateFolderHierarchy(folderId, targetParentId) {
  if (!targetParentId) {
    return true; // Moving to root is always valid
  }

  if (folderId === targetParentId) {
    return false; // Can't move folder into itself
  }

  // Check if target parent is a descendant of the folder being moved
  let currentParentId = targetParentId;

  while (currentParentId) {
    if (currentParentId === folderId) {
      return false; // Circular reference detected
    }

    const parent = await Folder.findById(currentParentId);
    if (!parent) {
      break;
    }

    currentParentId = parent.parent;
  }

  return true;
}

/**
 * Get all ancestor folder IDs for a given folder
 * @param {string} folderId - Folder ID
 * @returns {Promise<string[]>} Array of ancestor folder IDs (from root to immediate parent)
 */
export async function getAncestorIds(folderId) {
  const ancestors = [];
  const folder = await Folder.findById(folderId);

  if (!folder) {
    return ancestors;
  }

  let currentParentId = folder.parent;

  while (currentParentId) {
    ancestors.unshift(currentParentId);
    const parent = await Folder.findById(currentParentId);
    if (!parent) {
      break;
    }
    currentParentId = parent.parent;
  }

  return ancestors;
}

/**
 * Counts the direct children (files and subfolders) of several folders with two queries.
 *
 * @param {string} userId
 * @param {object[]} folders
 * @param {{ is_deleted: boolean }} filter
 * @returns {Promise<Map<string, number>>} folder id → number of items; empty folders are missing
 */
async function countChildren(userId, folders, { is_deleted }) {
  const ids = folders.map((folder) => folder._id);
  const countBy = (model, parentField) =>
    model.aggregate([
      { $match: { user: new mongoose.Types.ObjectId(String(userId)), [parentField]: { $in: ids }, is_deleted } },
      { $group: { _id: `$${parentField}`, count: { $sum: 1 } } },
    ]);
  const [files, subfolders] =
    ids.length > 0 ? await Promise.all([countBy(File, "folder"), countBy(Folder, "parent")]) : [[], []];

  return [...files, ...subfolders].reduce(
    (counts, { _id, count }) => counts.set(String(_id), (counts.get(String(_id)) ?? 0) + count),
    new Map()
  );
}

// Exports
const FolderUtils = {
  countChildren,
  assertFolderOwned,
  getUniqueFolderName,
  generateBreadcrumbs,
  calculateFolderPath,
  validateFolderHierarchy,
  getAncestorIds,
};

export default FolderUtils;
