import Foundation

enum TransferOutcome {
  case complete(cloudFileId: String?, localUri: String?)
  case failed(TransferFailure)
}

/// The one file being transferred. Used only on the engine's queue, and reports to its host until it has ended.
protocol ActiveTransfer: AnyObject {
  var row: TransferRow { get }
  /// 0...100, nil while the size is unknown.
  var progress: Double? { get }
  var bytesDone: Int64 { get }
  var bytesTotal: Int64? { get }
  /// True while the app itself has work to do, false while iOS transfers on its own.
  var needsRuntime: Bool { get }

  func start()
  /// Stops all network calls without reporting an outcome.
  func stop(keepsPartialFile: Bool)
  /// Takes over a task that an earlier app process started. Returns false if it is not needed.
  func adopt(_ task: URLSessionTask, info: TransferTaskInfo) -> Bool
  /// Continues after all tasks of the earlier app process are known.
  func resumeAfterRelaunch()
  func owns(_ task: URLSessionTask) -> Bool
  func taskDidComplete(_ task: URLSessionTask, error: Error?, body: Data?)
}

/// What a transfer needs from the engine.
protocol TransferHost: AnyObject {
  var workQueue: DispatchQueue { get }
  var session: URLSession { get }
  var http: TransferHttp { get }
  var resumeData: TransferResumeData { get }

  func didCreate(_ task: URLSessionTask)
  /// Called for a task that is being cancelled: whatever it still reports is ignored.
  func willAbandon(_ task: URLSessionTask)
  func transferDidProgress(_ transfer: ActiveTransfer)
  func transferDidEnd(_ transfer: ActiveTransfer, _ outcome: TransferOutcome)
  /// Called when `needsRuntime` may have changed.
  func updateAssertion()
}

/// Stored in a task's `taskDescription`, the only thing about it that survives a restart of the app.
enum TransferTaskInfo {
  case chunk(transferId: String, index: Int, uploadId: String)
  case download(transferId: String)

  var transferId: String {
    switch self {
    case .chunk(let transferId, _, _), .download(let transferId): return transferId
    }
  }

  var description: String {
    switch self {
    case .chunk(let transferId, let index, let uploadId): return "\(transferId)|chunk|\(index)|\(uploadId)"
    case .download(let transferId): return "\(transferId)|download"
    }
  }

  init?(_ task: URLSessionTask) {
    let parts = task.taskDescription?.components(separatedBy: "|") ?? []
    if parts.count == 4, parts[1] == "chunk", let index = Int(parts[2]) {
      self = .chunk(transferId: parts[0], index: index, uploadId: parts[3])
    } else if parts.count == 2, parts[1] == "download" {
      self = .download(transferId: parts[0])
    } else {
      return nil
    }
  }
}
