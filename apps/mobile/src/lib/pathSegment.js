/**
 * File names may hold characters that mean something else in a file:// address, such as # or %.
 *
 * @param {string} fileName
 * @returns {string} the name as one part of an address
 */
export function toPathSegment(fileName) {
  return encodeURIComponent(fileName.replaceAll("/", "_"));
}
