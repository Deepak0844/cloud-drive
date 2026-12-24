/**
 * Folder holding the private copies uploadQueue.enqueue makes before an upload.
 *
 * @param {string} documentDirectory  FileSystem.documentDirectory, with its trailing slash
 * @returns {string}
 */
export function getPendingUploadsDir(documentDirectory) {
  return `${documentDirectory}pending-uploads/`;
}

/**
 * True only for a private copy the app made itself. Photo backup uploads straight from the media
 * library, so any other URI may be the user's original and must never be deleted.
 *
 * @param {string|null} uri
 * @param {string|null} documentDirectory
 * @returns {boolean}
 */
export function isPendingUploadCopy(uri, documentDirectory) {
  if (!uri || !documentDirectory) return false;
  return uri.startsWith(getPendingUploadsDir(documentDirectory)) && !uri.split("/").includes("..");
}
