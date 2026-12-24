import { Directory, Paths } from "expo-file-system/next";

// The native queue adds this to the name until the download is complete
const UNFINISHED_SUFFIX = ".part";

function _getDirectory(fileId) {
  return new Directory(Paths.document, "downloads", fileId);
}

/** @returns {string|null} address of the complete copy of a file on this phone */
export function getLocalUri(fileId) {
  const directory = _getDirectory(fileId);
  if (!directory.exists) return null;
  return directory.list().find(({ uri }) => !uri.endsWith(UNFINISHED_SUFFIX))?.uri ?? null;
}

export function deleteLocalFile(fileId) {
  const directory = _getDirectory(fileId);
  if (directory.exists) directory.delete();
}
