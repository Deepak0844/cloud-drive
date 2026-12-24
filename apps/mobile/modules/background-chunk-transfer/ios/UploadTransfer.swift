import Foundation

/// Sends one file in chunks. Many chunk tasks are handed to iOS at once, so that it keeps uploading while the
/// app is suspended. The server accepts chunks in any order.
final class UploadTransfer: ActiveTransfer {
  private struct RunningChunk {
    let index: Int
    let task: URLSessionTask
    // nil if an earlier app process started the task
    let token: String?
    var bytesSent: Int64 = 0
  }

  // Upper limit for the copies of chunks that wait on disk
  private static let maxTempBytes: Int64 = 2 * 1024 * 1024 * 1024
  private static let freeDiskUsableFraction = 0.4
  private static let minWindowChunks = 6
  // Chunks written to disk before other work on the queue, such as Pause, gets a turn
  private static let chunksPerTurn = 4

  let row: TransferRow
  private let params: UploadParams
  private unowned let host: TransferHost
  private let windowSize: Int

  private var uploadId: String?
  private var waitingChunks: [Int] = []
  private var runningChunks: [Int: RunningChunk] = [:]
  private var doneChunks: Set<Int> = []
  // Chunks 0..<confirmedChunks are all on the server: where a later start continues
  private var confirmedChunks = 0
  private var attempts: [Int: Int] = [:]
  private var request: TransferHttp.Call?

  private var isClosed = false
  private var isHeld = false
  private var isFilling = false
  private var isRenewing = false
  private var isFinalizing = false
  private var hasStartedOver = false
  private var delayedChunks = 0
  // The newest sign-in, until the server has accepted a chunk with it
  private var untestedToken: String?
  // Chunks that were under way when the file was paused are sent again; the percent does not go back for that
  private var minProgress: Double

  init(row: TransferRow, host: TransferHost) throws {
    self.row = row
    self.host = host
    self.params = try UploadParams(row: row)
    self.windowSize = Self.windowSize(totalChunks: params.totalChunks)
    let matchesFile = row.totalChunks == nil || row.totalChunks == params.totalChunks
    self.uploadId = matchesFile ? row.uploadId : nil
    self.minProgress = uploadId != nil && row.uploadedChunks != nil ? row.progress : 0
    reset(startChunk: uploadId == nil ? 0 : row.uploadedChunks ?? 0)
  }

  // MARK: - Progress

  var bytesTotal: Int64? { Int64(params.fileSize) }

  var bytesDone: Int64 {
    // Only the last chunk is not full
    let lastIndex = params.totalChunks - 1
    let missing = doneChunks.contains(lastIndex) ? Int64(UploadParams.chunkSize) - params.bytes(inChunk: lastIndex) : 0
    let done = Int64(doneChunks.count) * Int64(UploadParams.chunkSize) - missing
    return runningChunks.values.reduce(done) { $0 + min($1.bytesSent, params.bytes(inChunk: $1.index)) }
  }

  var progress: Double? {
    min(100, max(minProgress, Double(bytesDone) * 100 / Double(params.fileSize)))
  }

  var needsRuntime: Bool {
    request != nil || isHeld || isFilling || isRenewing || delayedChunks > 0
  }

  // MARK: - Start and stop

  func start() {
    if uploadId == nil {
      requestUploadId()
    } else {
      // The last chunk is always sent again, because the upload is finished when a chunk completes
      reset(startChunk: min(row.uploadedChunks ?? 0, params.totalChunks - 1))
      fill()
    }
  }

  func stop(keepsPartialFile: Bool) {
    isClosed = true
    request?.cancel()
    request = nil
    abandonChunks { _ in true }
  }

  private func reset(startChunk: Int) {
    let start = min(max(startChunk, 0), params.totalChunks)
    waitingChunks = Array(start..<params.totalChunks)
    doneChunks = Set(0..<start)
    confirmedChunks = start
    attempts = [:]
  }

  private func end(_ outcome: TransferOutcome) {
    guard !isClosed else { return }
    stop(keepsPartialFile: false)
    host.transferDidEnd(self, outcome)
  }

  private func requestUploadId() {
    let body: [String: Any] = [
      "fileName": params.fileName,
      "mimeType": params.mimeType,
      "fileSize": params.fileSize,
      "totalChunks": params.totalChunks,
      "folderId": params.folderId ?? NSNull()
    ]
    request = host.http.post(
      "/api/v1/files/upload/init", body: body, allowsCellular: params.allowsCellular
    ) { [weak self] result in
      guard let self else { return }
      self.request = nil
      switch result {
      case .success(let data):
        guard let uploadId = data["uploadId"] as? String else {
          return self.end(.failed(.local(TransferFailure.unknownReason)))
        }
        self.uploadId = uploadId
        SqliteProgressWriter.setUploadId(
          transferId: self.row.id, uploadId: uploadId, totalChunks: self.params.totalChunks
        )
        self.reset(startChunk: 0)
        self.fill()
      case .failure(let failure):
        self.end(.failed(failure))
      }
    }
    host.updateAssertion()
  }

  /// The server no longer knows the upload.
  private func startOver(_ failure: TransferFailure) {
    SqliteProgressWriter.clearUpload(transferId: row.id)
    guard !hasStartedOver else { return end(.failed(failure)) }
    hasStartedOver = true
    isFinalizing = false
    abandonChunks { _ in true }
    uploadId = nil
    minProgress = 0
    reset(startChunk: 0)
    requestUploadId()
  }

  // MARK: - Sending chunks

  /// If the whole file fits on the disk a second time, all chunks are handed to iOS at once.
  private static func windowSize(totalChunks: Int) -> Int {
    let values = try? FileManager.default.temporaryDirectory.resourceValues(
      forKeys: [.volumeAvailableCapacityForImportantUsageKey]
    )
    let freeBytes = values?.volumeAvailableCapacityForImportantUsage ?? maxTempBytes
    let budget = min(maxTempBytes, Int64(Double(freeBytes) * freeDiskUsableFraction))
    return min(totalChunks, max(minWindowChunks, Int(budget / Int64(UploadParams.chunkSize))))
  }

  private func fill() {
    isFilling = false
    guard !isClosed, !isHeld, !isRenewing, let uploadId else { return host.updateAssertion() }

    var written = 0
    while runningChunks.count < windowSize, let index = waitingChunks.first {
      if written == Self.chunksPerTurn {
        isFilling = true
        host.workQueue.async { [weak self] in
          guard let self, self.isFilling else { return }
          self.fill()
        }
        break
      }
      written += 1
      waitingChunks.removeFirst()
      guard send(index, uploadId: uploadId) else { break }
    }
    host.updateAssertion()
  }

  /// Returns false if no further chunk can be sent now.
  private func send(_ index: Int, uploadId: String) -> Bool {
    let token: String
    switch host.http.token() {
    case .success(let value): token = value
    case .failure(.locked) where !runningChunks.isEmpty:
      // The chunks under way do not need the sign-in any more
      waitingChunks.insert(index, at: 0)
      return false
    case .failure(let failure):
      end(.failed(failure))
      return false
    }
    guard let url = chunkUrl(index, uploadId: uploadId) else {
      end(.failed(.local(TransferFailure.unknownReason)))
      return false
    }
    let info = TransferTaskInfo.chunk(transferId: row.id, index: index, uploadId: uploadId)
    let tempUrl = Self.tempUrl(transferId: row.id, index: index)
    do {
      try copyChunk(index, to: tempUrl)
    } catch {
      try? FileManager.default.removeItem(at: tempUrl)
      return copyDidFail(index)
    }

    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.allowsCellularAccess = params.allowsCellular
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")

    let task = host.session.uploadTask(with: request, fromFile: tempUrl)
    task.taskDescription = info.description
    runningChunks[task.taskIdentifier] = RunningChunk(index: index, task: task, token: token)
    host.didCreate(task)
    task.resume()
    return true
  }

  private func chunkUrl(_ index: Int, uploadId: String) -> URL? {
    guard let baseUrl = TransferQueue.baseUrl,
          var components = URLComponents(string: "\(baseUrl)/api/v1/files/upload/chunk") else { return nil }
    components.queryItems = [
      URLQueryItem(name: "uploadId", value: uploadId), URLQueryItem(name: "chunkIndex", value: String(index))
    ]
    return components.url
  }

  private func copyChunk(_ index: Int, to tempUrl: URL) throws {
    let handle = try FileHandle(forReadingFrom: params.sourceUrl)
    defer { try? handle.close() }
    try handle.seek(toOffset: UInt64(index) * UInt64(UploadParams.chunkSize))
    let bytes = try handle.read(upToCount: UploadParams.chunkSize) ?? Data()
    guard bytes.count == Int(params.bytes(inChunk: index)) else { throw CocoaError(.fileReadCorruptFile) }
    try bytes.write(to: tempUrl, options: .atomic)
  }

  private func copyDidFail(_ index: Int) -> Bool {
    guard FileManager.default.fileExists(atPath: params.sourceUrl.path) else {
      end(.failed(.local("The file is no longer on this phone")))
      return false
    }
    if runningChunks.isEmpty {
      end(.failed(.local("There is not enough free space on this phone")))
    } else {
      // Each chunk that arrives frees its copy
      waitingChunks.insert(index, at: 0)
    }
    return false
  }

  static func tempUrl(transferId: String, index: Int) -> URL {
    FileManager.default.temporaryDirectory.appendingPathComponent("chunk-\(transferId)-\(index).bin")
  }

  /// Deletes the copies of chunks left by an earlier app process.
  static func removeTempFiles(except transferId: String?) {
    let directory = FileManager.default.temporaryDirectory
    let names = (try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? []
    for name in names where name.hasPrefix("chunk-") && name.hasSuffix(".bin") {
      if let transferId, name.hasPrefix("chunk-\(transferId)-") { continue }
      try? FileManager.default.removeItem(at: directory.appendingPathComponent(name))
    }
  }

  private func abandonChunks(where isIncluded: (RunningChunk) -> Bool) {
    for (taskId, chunk) in runningChunks where isIncluded(chunk) {
      runningChunks[taskId] = nil
      host.willAbandon(chunk.task)
      chunk.task.cancel()
      try? FileManager.default.removeItem(at: Self.tempUrl(transferId: row.id, index: chunk.index))
    }
  }

  // MARK: - Results of chunks

  func owns(_ task: URLSessionTask) -> Bool {
    runningChunks[task.taskIdentifier] != nil
  }

  func taskDidSend(_ task: URLSessionTask, bytes: Int64) {
    guard runningChunks[task.taskIdentifier] != nil else { return }
    runningChunks[task.taskIdentifier]?.bytesSent = bytes
    host.transferDidProgress(self)
  }

  func taskDidComplete(_ task: URLSessionTask, error: Error?, body: Data?) {
    guard let chunk = runningChunks.removeValue(forKey: task.taskIdentifier) else { return }
    try? FileManager.default.removeItem(at: Self.tempUrl(transferId: row.id, index: chunk.index))

    if let error {
      // Not cancelled by the app: iOS ended its background session, which says nothing about the connection
      let isCancelled = (error as NSError).code == NSURLErrorCancelled
      return retry(chunk.index, isCancelled ? .local(TransferFailure.unknownReason) : .from(error))
    }
    let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
    switch status {
    case 200...299: chunkDidArrive(chunk.index)
    case 401: renewToken(for: chunk)
    case 404: startOver(.from(status: status, body: body))
    case 500...: retry(chunk.index, .from(status: status, body: body))
    default: end(.failed(.from(status: status, body: body)))
    }
  }

  private func chunkDidArrive(_ index: Int) {
    waitingChunks.removeAll { $0 == index }
    doneChunks.insert(index)
    untestedToken = nil
    let previous = confirmedChunks
    while doneChunks.contains(confirmedChunks) {
      confirmedChunks += 1
    }
    if confirmedChunks != previous {
      SqliteProgressWriter.updateUploadedChunks(transferId: row.id, uploadedChunks: confirmedChunks)
    }
    host.transferDidProgress(self)
    continueSending()
  }

  private func continueSending() {
    guard !isHeld else { return }
    if doneChunks.count == params.totalChunks {
      finalize()
    } else {
      fill()
    }
  }

  /// Sends a chunk again after 2 and 5 seconds, then gives up with `failure`.
  private func retry(_ index: Int, _ failure: TransferFailure) {
    let attempt = attempts[index] ?? 0
    guard attempt < TransferHttp.retryDelays.count else { return end(.failed(failure)) }
    attempts[index] = attempt + 1
    delayedChunks += 1
    host.workQueue.asyncAfter(deadline: .now() + TransferHttp.retryDelays[attempt]) { [weak self] in
      guard let self else { return }
      self.delayedChunks -= 1
      self.enqueue(index)
      self.fill()
    }
    host.updateAssertion()
  }

  private func enqueue(_ index: Int) {
    guard !doneChunks.contains(index), !waitingChunks.contains(index),
          !runningChunks.values.contains(where: { $0.index == index }) else { return }
    waitingChunks.insert(index, at: 0)
  }

  private func renewToken(for chunk: RunningChunk) {
    enqueue(chunk.index)
    guard !isRenewing else { return }
    if let token = chunk.token, token == untestedToken {
      return end(.failed(.signedOut))
    }
    isRenewing = true
    host.http.renewToken(rejected: chunk.token) { [weak self] result in
      guard let self, !self.isClosed else { return }
      self.isRenewing = false
      switch result {
      case .success(let token):
        // The stored sign-in may be older than the refused one of an earlier app process
        self.untestedToken = chunk.token == nil ? nil : token
        // The other waiting tasks carry the old sign-in: each would send 5 MB only to be refused
        let outdated = self.runningChunks.values.filter { $0.token != token && $0.task.countOfBytesSent == 0 }
        self.abandonChunks { running in outdated.contains { $0.index == running.index } }
        outdated.map(\.index).sorted(by: >).forEach { self.enqueue($0) }
        self.fill()
      case .failure(let failure):
        self.end(.failed(failure))
      }
    }
    host.updateAssertion()
  }

  private func finalize() {
    guard !isClosed, !isFinalizing, let uploadId else { return }
    isFinalizing = true
    let body: [String: Any] = [
      "uploadId": uploadId,
      "fileName": params.fileName,
      "mimeType": params.mimeType,
      "folderId": params.folderId ?? NSNull(),
      "totalSize": params.fileSize
    ]
    request = host.http.post(
      "/api/v1/files/upload/finalize", body: body, allowsCellular: params.allowsCellular, isRepeatable: false
    ) { [weak self] result in
      guard let self else { return }
      self.request = nil
      switch result {
      case .success(let data):
        let id = [data["_id"], data["id"]].compactMap { $0 as? String }.first { !$0.isEmpty }
        self.end(.complete(cloudFileId: id, localUri: nil))
      case .failure(let failure) where failure.isMissing:
        self.startOver(failure)
      case .failure(let failure):
        if case .server = failure {
          // The server has used up the chunks, so the next attempt has to send all of them
          SqliteProgressWriter.clearUpload(transferId: self.row.id)
        }
        self.end(.failed(failure))
      }
    }
    host.updateAssertion()
  }

  // MARK: - After a relaunch

  /// Collects the chunks an earlier app process sent, without starting anything yet.
  func holdForRelaunch() {
    isHeld = true
  }

  func adopt(_ task: URLSessionTask, info: TransferTaskInfo) -> Bool {
    guard case .chunk(_, let index, uploadId) = info, waitingChunks.contains(index) else { return false }
    waitingChunks.removeAll { $0 == index }
    runningChunks[task.taskIdentifier] = RunningChunk(
      index: index, task: task, token: nil, bytesSent: task.countOfBytesSent
    )
    return true
  }

  /// A chunk of an earlier app process that arrived before its task could be adopted.
  func earlierChunkDidArrive(_ info: TransferTaskInfo) {
    guard case .chunk(_, let index, uploadId) = info, !isFinalizing, !doneChunks.contains(index) else { return }
    abandonChunks { $0.index == index }
    chunkDidArrive(index)
  }

  func resumeAfterRelaunch() {
    isHeld = false
    if uploadId == nil {
      start()
    } else {
      continueSending()
    }
  }
}
