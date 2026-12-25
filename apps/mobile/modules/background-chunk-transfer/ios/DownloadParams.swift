import Foundation

/// What a download needs, worked out from its row in the queue.
struct DownloadParams {
  let transferId: String
  let url: URL
  let destUrl: URL
  /// The target as JavaScript stored it, but in the current folder of the app. Old rows hold addresses that
  /// were never encoded; those are encoded here if they would otherwise point to another file.
  let localUri: String
  let allowsCellular: Bool

  /// Only a complete file ever has the name of the target.
  var partUrl: URL { Self.partUrl(for: destUrl) }

  init(row: TransferRow) throws {
    guard let address = row.url, let url = URL(string: address), let dest = row.dest else {
      throw TransferFailure.local(TransferFailure.unknownReason)
    }
    self.transferId = row.id
    self.url = url
    self.destUrl = TransferPaths.fileUrl(dest)
    let currentUri = TransferPaths.currentUri(dest)
    self.localUri = URL(string: currentUri)?.path == destUrl.path ? currentUri : destUrl.absoluteString
    self.allowsCellular = !row.requiresWifi
  }

  static func removePart(of row: TransferRow) {
    guard !row.isUpload, let dest = row.dest else { return }
    try? FileManager.default.removeItem(at: partUrl(for: TransferPaths.fileUrl(dest)))
  }

  private static func partUrl(for destUrl: URL) -> URL {
    URL(fileURLWithPath: destUrl.path + ".part")
  }
}
