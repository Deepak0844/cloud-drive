import Foundation

/// Fetches one file with a single request that iOS carries on while the app is suspended.
final class DownloadTransfer: ActiveTransfer {
  let row: TransferRow
  private let params: DownloadParams
  private unowned let host: TransferHost

  private var task: URLSessionDownloadTask?
  // nil if an earlier app process started the task
  private var token: String?
  private(set) var bytesDone: Int64 = 0
  private(set) var bytesTotal: Int64?
  private var attempt = 0
  private var isClosed = false
  private var isResumed = false
  private var hasRenewed = false

  init(row: TransferRow, host: TransferHost) throws {
    self.row = row
    self.host = host
    self.params = try DownloadParams(row: row)
  }

  var progress: Double? {
    guard let bytesTotal, bytesTotal > 0 else { return nil }
    return min(100, Double(bytesDone) * 100 / Double(bytesTotal))
  }

  var needsRuntime: Bool { task == nil }

  // MARK: - Start and stop

  func start() {
    host.resumeData.take(id: row.id) { [weak self] data in
      guard let self, !self.isClosed else { return }
      if let data {
        self.isResumed = true
        self.run(self.host.session.downloadTask(withResumeData: data))
      } else {
        self.request()
      }
    }
  }

  private func request() {
    isResumed = false
    bytesDone = 0
    switch host.http.token() {
    case .failure(let failure): end(.failed(failure))
    case .success(let token):
      self.token = token
      var request = URLRequest(url: params.url)
      request.allowsCellularAccess = params.allowsCellular
      request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
      run(host.session.downloadTask(with: request))
    }
  }

  private func run(_ task: URLSessionDownloadTask) {
    task.taskDescription = TransferTaskInfo.download(transferId: row.id).description
    self.task = task
    host.didCreate(task)
    task.resume()
    host.updateAssertion()
  }

  func stop(keepsPartialFile: Bool) {
    isClosed = true
    guard let task else { return }
    self.task = nil
    host.willAbandon(task)
    guard keepsPartialFile else { return task.cancel() }

    let host = host
    let id = row.id
    host.resumeData.expect(id: id)
    task.cancel { data in
      host.workQueue.async { host.resumeData.deliver(data, id: id) }
    }
  }

  private func end(_ outcome: TransferOutcome) {
    guard !isClosed else { return }
    isClosed = true
    task = nil
    host.transferDidEnd(self, outcome)
  }

  // MARK: - Results

  func owns(_ task: URLSessionTask) -> Bool {
    self.task?.taskIdentifier == task.taskIdentifier
  }

  func taskDidWrite(_ task: URLSessionTask, bytesDone: Int64, bytesTotal: Int64) {
    guard owns(task) else { return }
    // The renewed sign-in was accepted, so a later 401 means that it has expired as well. The body of a refused
    // request is reported here too and must not count: the renewal would repeat without end.
    if let status = (task.response as? HTTPURLResponse)?.statusCode, 200...299 ~= status {
      hasRenewed = false
    }
    self.bytesDone = bytesDone
    self.bytesTotal = bytesTotal > 0 ? bytesTotal : nil
    host.transferDidProgress(self)
  }

  /// iOS deletes the file at `location` as soon as this returns.
  func taskDidFinish(_ task: URLSessionTask, location: URL) {
    guard owns(task) else { return }
    self.task = nil
    let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
    switch status {
    case 200...299: save(location)
    case 401: renewToken()
    default: handle(.from(status: status, body: Self.readMessage(location)))
    }
  }

  func taskDidComplete(_ task: URLSessionTask, error: Error?, body: Data?) {
    // Without an error, taskDidFinish has already dealt with it
    guard owns(task), let error else { return }
    self.task = nil
    let data = (error as NSError).userInfo[NSURLSessionDownloadTaskResumeData] as? Data
    if let data {
      host.resumeData.save(data, id: row.id)
    }
    let isCancelled = (error as NSError).code == NSURLErrorCancelled
    if data == nil, isResumed {
      request()
    } else {
      retry(isCancelled ? .local(TransferFailure.unknownReason) : .from(error))
    }
  }

  private func handle(_ failure: TransferFailure) {
    if isResumed {
      // The server or the file no longer matches the saved part
      request()
    } else if case .server(500..., _) = failure {
      retry(failure)
    } else {
      end(.failed(failure))
    }
  }

  private func retry(_ failure: TransferFailure) {
    guard attempt < TransferHttp.retryDelays.count else { return end(.failed(failure)) }
    let delay = TransferHttp.retryDelays[attempt]
    attempt += 1
    host.workQueue.asyncAfter(deadline: .now() + delay) { [weak self] in
      guard let self, !self.isClosed else { return }
      self.start()
    }
    host.updateAssertion()
  }

  /// A saved part always carries the sign-in it was started with, so this has to start over.
  private func renewToken() {
    guard !hasRenewed else { return end(.failed(.signedOut)) }
    // Without a known token the first answer is the stored one, which may have expired as well
    hasRenewed = token != nil
    host.http.renewToken(rejected: token) { [weak self] result in
      guard let self, !self.isClosed else { return }
      switch result {
      case .success: self.request()
      case .failure(let failure): self.end(.failed(failure))
      }
    }
    host.updateAssertion()
  }

  private func save(_ location: URL) {
    let files = FileManager.default
    do {
      try files.createDirectory(at: params.destUrl.deletingLastPathComponent(), withIntermediateDirectories: true)
      try? files.removeItem(at: params.partUrl)
      try files.moveItem(at: location, to: params.partUrl)
      try? files.removeItem(at: params.destUrl)
      try files.moveItem(at: params.partUrl, to: params.destUrl)
    } catch {
      NSLog("[BackgroundChunkTransfer] #save :: cannot move the downloaded file - \(error.localizedDescription)")
      return end(.failed(.local("The file could not be saved on this phone")))
    }
    end(.complete(cloudFileId: nil, localUri: params.localUri))
  }

  /// The body of an error answer arrives as a file as well.
  private static func readMessage(_ location: URL) -> Data? {
    guard let handle = try? FileHandle(forReadingFrom: location) else { return nil }
    defer { try? handle.close() }
    return try? handle.read(upToCount: 64 * 1024)
  }

  // MARK: - After a relaunch

  func adopt(_ task: URLSessionTask, info: TransferTaskInfo) -> Bool {
    guard case .download = info, self.task == nil, let task = task as? URLSessionDownloadTask else { return false }
    self.task = task
    bytesDone = task.countOfBytesReceived
    bytesTotal = task.countOfBytesExpectedToReceive > 0 ? task.countOfBytesExpectedToReceive : nil
    return true
  }

  func resumeAfterRelaunch() {
    if task == nil {
      start()
    }
  }
}
