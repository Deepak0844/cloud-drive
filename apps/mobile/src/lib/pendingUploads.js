import * as FileSystem from "expo-file-system/legacy";

// Lib
import { toPathSegment } from "@lib/pathSegment";

const DIRECTORY = `${FileSystem.documentDirectory}pending-uploads/`;

const getPath = (transferId, fileName) => `${DIRECTORY}${transferId}/${toPathSegment(fileName)}`;

/** @returns {Promise<string|null>} the private copy of an upload's source, if there is one */
async function find(transferId, fileName) {
  const path = getPath(transferId, fileName);
  return (await FileSystem.getInfoAsync(path)).exists ? path : null;
}

/**
 * Copies a file to a place the system never empties, so a waiting upload cannot lose its source. A copy that was
 * interrupted is never taken for a complete one.
 *
 * @returns {Promise<string>} address of the copy
 */
async function create(transferId, fileName, sourceUri) {
  const path = getPath(transferId, fileName);
  const partial = `${DIRECTORY}${transferId}/copy.part`;
  await FileSystem.makeDirectoryAsync(`${DIRECTORY}${transferId}`, { intermediates: true }).catch(() => {});
  await FileSystem.deleteAsync(partial, { idempotent: true });
  await FileSystem.copyAsync({ from: sourceUri, to: partial });
  await FileSystem.moveAsync({ from: partial, to: path });
  return path;
}

function remove(transferId) {
  return FileSystem.deleteAsync(`${DIRECTORY}${transferId}`, { idempotent: true }).catch(() => {});
}

/** @returns {Promise<string[]>} ids of the transfers that have a copy */
function getTransferIds() {
  return FileSystem.readDirectoryAsync(DIRECTORY).catch(() => []);
}

function removeAll() {
  return FileSystem.deleteAsync(DIRECTORY, { idempotent: true }).catch(() => {});
}

const pendingUploads = { find, create, remove, getTransferIds, removeAll };

export default pendingUploads;
