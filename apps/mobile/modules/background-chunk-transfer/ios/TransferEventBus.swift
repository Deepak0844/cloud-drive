import Foundation

/// In-process pub/sub between BackgroundChunkTransferManager (which has the actual progress
/// data) and BackgroundChunkTransferModule (which is what can call sendEvent to reach JS) —
/// mirrors the Android TransferEventBus/BackgroundChunkTransferService split.
enum TransferEventBus {
  enum QueueState: String {
    case running, paused, idle
  }

  enum QueueReason: String {
    case offline
    case signedOut = "signed-out"
    case storageFull = "storage-full"
  }

  static var transferListener: (([String: Any?]) -> Void)?
  static var queueListener: (([String: Any?]) -> Void)?

  static func emitTransfer(
    _ row: TransferRow,
    status: String,
    progress: Double? = nil,
    bytesDone: Int64? = nil,
    bytesTotal: Int64? = nil,
    cloudFileId: String? = nil,
    localUri: String? = nil,
    errorMessage: String? = nil
  ) {
    transferListener?([
      "transferId": row.id,
      "type": row.type,
      "status": status,
      "progress": progress,
      "cloudFileId": cloudFileId,
      "localUri": localUri,
      "errorMessage": errorMessage,
      "bytesDone": bytesDone.map(Double.init),
      "bytesTotal": bytesTotal.map(Double.init)
    ])
  }

  static func emitQueue(_ state: QueueState, reason: QueueReason? = nil) {
    queueListener?(["state": state.rawValue, "reason": reason?.rawValue])
  }
}
