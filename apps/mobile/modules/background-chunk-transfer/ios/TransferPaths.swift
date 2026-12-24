import Foundation

/// Turns an address stored in the `transfers` table into a file on this phone. The app's folder gets a new
/// name with every update, so the part before Documents, Library or tmp is always replaced by the current one.
enum TransferPaths {
  private static let containerPattern = "^.*/Containers/Data/Application/[^/]+/"

  static func currentUri(_ stored: String) -> String {
    guard let container = stored.range(of: containerPattern, options: .regularExpression) else { return stored }
    let home = stored.hasPrefix("file://")
      ? URL(fileURLWithPath: NSHomeDirectory(), isDirectory: true).absoluteString
      : NSHomeDirectory() + "/"
    return home + stored[container.upperBound...]
  }

  static func fileUrl(_ stored: String) -> URL {
    URL(fileURLWithPath: candidatePaths(stored)[0])
  }

  /// The first reading of the address that exists, since old rows hold addresses that were never encoded.
  static func existingFileUrl(_ stored: String) -> URL? {
    candidatePaths(stored)
      .first { FileManager.default.fileExists(atPath: $0) }
      .map { URL(fileURLWithPath: $0) }
  }

  private static func candidatePaths(_ stored: String) -> [String] {
    let uri = currentUri(stored)
    guard uri.hasPrefix("file://") else { return [uri] }

    let raw = String(uri.dropFirst("file://".count))
    guard let url = URL(string: uri) else { return [raw.removingPercentEncoding ?? raw, raw] }
    // An encoded address has no "#" or "?", so here they belong to the name
    let isEncoded = url.fragment == nil && url.query == nil
    let decoded = [url.path, raw.removingPercentEncoding ?? raw, raw]
    return isEncoded ? decoded : [raw, decoded[1], url.path]
  }
}
