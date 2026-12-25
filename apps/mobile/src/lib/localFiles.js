import { Directory, Paths } from "expo-file-system/next";

// The native queue adds this to the name until the download is complete
const UNFINISHED_SUFFIX = ".part";

function _getDirectory(fileId) {
  return new Directory(Paths.document, "downloads", fileId);
}

/**
 * A copy that is smaller than the file was cut off: earlier versions wrote to the final name from the first byte.
 *
 * @param {{ id: string, size: number|null }} file
 * @returns {string|null} address of the complete copy on this phone
 */
export function getLocalUri({ id, size }) {
  const directory = _getDirectory(id);
  if (!directory.exists) return null;
  const isComplete = (copy) => !copy.uri.endsWith(UNFINISHED_SUFFIX) && copy.size >= (size ?? 0);
  return directory.list().find(isComplete)?.uri ?? null;
}

export function deleteLocalFile(fileId) {
  const directory = _getDirectory(fileId);
  if (directory.exists) directory.delete();
}

export function deleteAllLocalFiles() {
  const directory = new Directory(Paths.document, "downloads");
  if (directory.exists) directory.delete();
}
