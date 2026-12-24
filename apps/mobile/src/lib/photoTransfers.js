// Marks rows of the transfers table that belong to photo backup rather than to a file the user picked.
export const PHOTO_TRANSFER_PREFIX = "photo-";

/**
 * iOS asset ids contain slashes, which break the temporary file names the native engine builds.
 *
 * @param {string} assetId
 * @returns {string}
 */
export function toPhotoTransferId(assetId) {
  return `${PHOTO_TRANSFER_PREFIX}${assetId.replace(/[^\w-]/g, "_")}`;
}

/**
 * @param {string} transferId
 * @returns {boolean}
 */
export function isPhotoTransfer(transferId) {
  return transferId.startsWith(PHOTO_TRANSFER_PREFIX);
}
