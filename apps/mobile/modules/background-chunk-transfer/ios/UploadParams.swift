import Foundation

/// What an upload needs, worked out from its row in the queue.
struct UploadParams {
  static let chunkSize = 5 * 1024 * 1024

  let transferId: String
  let sourceUrl: URL
  let fileName: String
  let mimeType: String
  let folderId: String?
  let fileSize: Int
  let totalChunks: Int
  let allowsCellular: Bool

  init(row: TransferRow) throws {
    guard let dest = row.dest, let sourceUrl = TransferPaths.existingFileUrl(dest) else {
      throw TransferFailure.local("The file is no longer on this phone")
    }
    let attributes = try? FileManager.default.attributesOfItem(atPath: sourceUrl.path)
    guard let fileSize = attributes?[.size] as? Int else {
      throw TransferFailure.local("The file is no longer on this phone")
    }
    guard fileSize > 0 else {
      throw TransferFailure.local("The file is empty")
    }
    self.transferId = row.id
    self.sourceUrl = sourceUrl
    self.fileName = row.name
    self.mimeType = row.mimeType ?? "application/octet-stream"
    self.folderId = row.folderId
    self.fileSize = fileSize
    self.totalChunks = (fileSize + Self.chunkSize - 1) / Self.chunkSize
    self.allowsCellular = !row.requiresWifi
  }

  func bytes(inChunk index: Int) -> Int64 {
    Int64(min(Self.chunkSize, fileSize - index * Self.chunkSize))
  }
}
