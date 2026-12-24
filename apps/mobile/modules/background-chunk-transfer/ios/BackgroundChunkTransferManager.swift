import Foundation
import UIKit

/// Works through the `transfers` table one file at a time, like BackgroundChunkTransferService.kt. The files
/// travel in a background URLSession, whose tasks keep running after the app is suspended or ended by iOS.
///
/// All state is used only on `workQueue`: the public methods hop onto it, and it backs the queue of the
/// session's delegate. Nothing blocks it to wait for the network.
public final class BackgroundChunkTransferManager: NSObject {
  public static let shared = BackgroundChunkTransferManager()
  public static let sessionIdentifier = "expo.modules.backgroundchunktransfer.session"

  /// Why the queue stands still although it is neither empty nor paused.
  private enum Obstacle {
    case offline, locked
  }

  private static let pollInterval: TimeInterval = 0.5
  private static let pollDuration: TimeInterval = 5
  private static let progressInterval: TimeInterval = 0.33
  private static let reconnectDelays: ClosedRange<TimeInterval> = 30...300
  // How long results of an earlier app process may take to arrive after the last one
  private static let relaunchGrace: TimeInterval = 1
  private static let settleTimeout: TimeInterval = 10

  let workQueue: DispatchQueue
  let http: TransferHttp
  let resumeData = TransferResumeData()
  private let conditions: TransferConditions
  private let activity: TransferActivityController
  private var notifications: TransferNotifications!

  private(set) lazy var session: URLSession = {
    let config = URLSessionConfiguration.background(withIdentifier: Self.sessionIdentifier)
    config.isDiscretionary = false
    config.sessionSendsLaunchEvents = true
    config.httpShouldSetCookies = false
    let delegateQueue = OperationQueue()
    delegateQueue.maxConcurrentOperationCount = 1
    delegateQueue.underlyingQueue = workQueue
    return URLSession(configuration: config, delegate: self, delegateQueue: delegateQueue)
  }()

  // MARK: Run

  private var isRunning = false
  private var current: ActiveTransfer?
  private var stats = TransferRunStats.load()
  private var lastState: TransferActivityAttributes.ContentState?
  private var hasStartedActivity = false
  private var hasStorageNotice = false
  private var pollDeadline: Date?
  private var lastPercent: Int?
  private var lastProgressAt = Date.distantPast
  private var assertion: TransferAssertion?

  private var obstacle: Obstacle?
  private var hasOfflineNotice = false
  private var reconnectDelay = reconnectDelays.lowerBound
  private var reconnectTimer: DispatchWorkItem?

  // MARK: Tasks

  // Everything else that reports to the session was started by an earlier app process
  private var createdTaskIds: Set<Int> = []
  private var abandonedTaskIds: Set<Int> = []
  private var responseBuffers: [Int: Data] = [:]
  private var settledWaiters: [() -> Void] = []

  // MARK: Relaunch

  private var isRestored = false
  private var restoredWaiters: [() -> Void] = []
  private var relaunchTimer: DispatchWorkItem?
  private var backgroundCompletionHandler: (() -> Void)?
  private var hasFinishedBackgroundEvents = false

  private override init() {
    workQueue = DispatchQueue(label: "expo.modules.backgroundchunktransfer.work")
    http = TransferHttp(queue: workQueue)
    conditions = TransferConditions(queue: workQueue)
    activity = TransferActivityController(queue: workQueue)
    super.init()
    // This runs at every launch, forced by the AppDelegate plugin: also when iOS starts the app in the
    // background to deliver results of the session or the tap on a button of a notification
    notifications = TransferNotifications(queue: workQueue) { [weak self] in self?.handle($0) }
    workQueue.async { [self] in
      http.onSettled = { [weak self] in self?.notifySettled() }
      conditions.onConnectionChange = { [weak self] in self?.connectionDidChange() }
      conditions.onBecomeActive = { [weak self] in self?.didBecomeActive() }
      conditions.onUnlock = { [weak self] in self?.didUnlock() }
      session.getAllTasks { [weak self] tasks in
        self?.workQueue.async { self?.restore(tasks) }
      }
    }
  }

  /// Called from AppDelegate's handleEventsForBackgroundURLSession hook so the system completion
  /// handler runs once all relaunch-driven delegate callbacks have drained.
  public func setBackgroundCompletionHandler(_ handler: @escaping () -> Void) {
    workQueue.async { [self] in
      if hasFinishedBackgroundEvents {
        hasFinishedBackgroundEvents = false
        DispatchQueue.main.async(execute: handler)
      } else {
        backgroundCompletionHandler = handler
      }
    }
  }

  // MARK: - Public API

  func runQueue(completion: @escaping () -> Void = {}) {
    perform(completion) { [self] in startRun() }
  }

  func pauseQueue(completion: @escaping () -> Void = {}) {
    perform(completion) { [self] in pauseRun() }
  }

  func resumeQueue(completion: @escaping () -> Void = {}) {
    perform(completion) { [self] in
      TransferQueue.isPaused = false
      startRun()
    }
  }

  func pause(id: String, completion: @escaping () -> Void = {}) {
    perform(completion) { [self] in
      let progress = stopCurrent(id: id, keepsPartialFile: true)
      let row = TransferQueue.pause(id: id)
      if let row {
        TransferEventBus.emitTransfer(row, status: "paused", progress: progress ?? row.progress)
      }
      rowDidLeaveQueue(id: id, wasCurrent: progress != nil)
    }
  }

  func resume(ids: [String], completion: @escaping () -> Void = {}) {
    perform(completion) { [self] in
      for row in ids.compactMap(TransferQueue.resume(id:)) {
        TransferEventBus.emitTransfer(row, status: "queued", progress: row.progress)
      }
      TransferQueue.isPaused = false
      startRun()
    }
  }

  func cancel(id: String, completion: @escaping () -> Void = {}) {
    perform(completion) { [self] in
      let wasCurrent = stopCurrent(id: id, keepsPartialFile: false) != nil
      if let row = TransferQueue.cancel(id: id) {
        removeLeftovers(of: row)
        TransferEventBus.emitTransfer(row, status: "cancelled")
      }
      rowDidLeaveQueue(id: id, wasCurrent: wasCurrent)
    }
  }

  /// Completes once no request of a stopped transfer is under way any more.
  func cancelAll(includePhotos: Bool, completion: @escaping () -> Void) {
    let assertion = TransferAssertion("transfer-cancel")
    whenRestored { [self] in
      if let current, includePhotos || !current.row.isPhoto {
        stopCurrent(id: current.row.id, keepsPartialFile: false)
      }
      for row in TransferQueue.cancelAll(includePhotos: includePhotos) {
        removeLeftovers(of: row)
        if !row.isPhoto {
          TransferEventBus.emitTransfer(row, status: "cancelled")
        }
      }
      TransferQueue.isPaused = false
      stats.removeFailures()
      if includePhotos {
        clearObstacle()
      }
      whenSettled { [self] in
        if includePhotos {
          http.forgetToken()
        }
        if isRunning {
          runNext()
        } else {
          startRun()
          if !isRunning {
            TransferEventBus.emitQueue(.idle)
          }
        }
        completion()
        endAfterChanges(assertion)
      }
    }
  }

  /// Answers only after the tasks of an earlier app process are known, and never between a change of a row's
  /// status and the change of `current`: JavaScript takes an `active` row that is not named here for lost.
  func getActiveTransferId(completion: @escaping (String?) -> Void) {
    whenRestored { [self] in completion(current?.row.id) }
  }

  private func handle(_ action: TransferNotifications.Action) {
    switch action {
    case .pauseQueue: pauseQueue()
    case .resumeQueue: resumeQueue()
    case .stop(let id): cancel(id: id)
    case .retry(let ids): resume(ids: ids)
    }
  }

  private func perform(_ completion: @escaping () -> Void, _ work: @escaping () -> Void) {
    let assertion = TransferAssertion("transfer-call")
    whenRestored { [self] in
      work()
      completion()
      endAfterChanges(assertion)
    }
  }

  private func whenRestored(_ work: @escaping () -> Void) {
    workQueue.async { [self] in
      if isRestored {
        work()
      } else {
        restoredWaiters.append(work)
      }
    }
  }

  // MARK: - Run

  private func startRun() {
    guard !isRunning else {
      if current == nil {
        runNext()
      } else {
        yieldToUnrestrictedRow()
      }
      return
    }
    guard !TransferQueue.isPaused, TransferQueue.baseUrl != nil else { return }
    TransferQueue.requeueActive()
    guard TransferQueue.next() != nil else { return hideIfEmpty() }

    beginRun()
    runNext()
  }

  private func beginRun() {
    isRunning = true
    hasStartedActivity = false
    hasStorageNotice = false
    lastState = nil
    stats = .load()
    clearObstacle()
    http.reloadToken()
    TransferEventBus.emitQueue(.running)
  }

  /// Starts the next file. Does nothing while one is being transferred, so an extra call is harmless.
  private func runNext() {
    guard isRunning, current == nil else { return }
    updateAssertion()

    while let row = TransferQueue.next() {
      if row.requiresWifi, !conditions.allowsWifiOnly {
        guard hold(.wifi) else { break }
        continue
      }
      if row.requiresCharging, !conditions.allowsChargingOnly {
        guard hold(.charging) else { break }
        continue
      }
      guard let isClaimed = TransferQueue.claim(id: row.id) else { break }
      if isClaimed {
        pollDeadline = nil
        return begin(row)
      }
    }
    waitForPendingUploads()
  }

  private func begin(_ row: TransferRow) {
    relaunchTimer?.cancel()
    relaunchTimer = nil
    do {
      let transfer = try makeTransfer(row)
      current = transfer
      publishProgress(of: transfer)
      transfer.start()
      updateAssertion()
    } catch {
      let failure = error as? TransferFailure ?? .local(TransferFailure.unknownReason)
      rowDidFail(row, reason: failure.reason)
      scheduleNext()
    }
  }

  private func makeTransfer(_ row: TransferRow) throws -> ActiveTransfer {
    row.isUpload ? try UploadTransfer(row: row, host: self) : try DownloadTransfer(row: row, host: self)
  }

  /// Not a direct call: a long row of files that fail at once would nest deeper with each one.
  private func scheduleNext() {
    updateAssertion()
    workQueue.async { [self] in runNext() }
  }

  /// Returns false if no row changed, so that the caller does not try the same row forever.
  private func hold(_ rule: TransferQueue.Rule) -> Bool {
    let rows = TransferQueue.hold(rule)
    for row in rows where !row.isPhoto {
      TransferEventBus.emitTransfer(row, status: "pending", progress: row.progress)
    }
    if rows.contains(where: \.isPhoto) {
      TransferEventBus.emitQueue(.running)
    }
    return !rows.isEmpty
  }

  /// JavaScript may still be copying files the user chose. Waits for them, so that they are part of this run.
  private func waitForPendingUploads() {
    let deadline = pollDeadline ?? Date() + Self.pollDuration
    guard Date() < deadline, TransferQueue.hasPendingUploads() else { return endRun() }
    pollDeadline = deadline
    workQueue.asyncAfter(deadline: .now() + Self.pollInterval) { [self] in runNext() }
  }

  /// A photo that waits for Wi-Fi must not hold up a file the user chose.
  private func yieldToUnrestrictedRow() {
    guard let current, current.row.requiresWifi, !conditions.allowsWifiOnly,
          TransferQueue.hasUnrestrictedRow() else { return }
    interruptCurrent()
    runNext()
  }

  private func endRun(_ reason: TransferEventBus.QueueReason? = nil) {
    isRunning = false
    pollDeadline = nil
    activity.end(finalState(reason))
    notifications.clearProgress()
    if !conditions.isForeground, let result = stats.result {
      notifications.showResult(result)
    }
    notifications.showFailures(stats)
    if reason == .offline, !hasOfflineNotice {
      hasOfflineNotice = true
      notifications.showOffline()
    }
    stats = TransferRunStats()
    TransferRunStats.clear()
    TransferEventBus.emitQueue(.idle, reason: reason)
    releaseAssertion()
  }

  /// Keeps the numbers of the run: Resume continues with "3 of 5".
  private func pauseRun() {
    TransferQueue.isPaused = true
    clearObstacle()
    if isRunning {
      if let row = interruptCurrent() {
        showPaused(row)
      } else {
        hideProgress()
      }
      isRunning = false
      pollDeadline = nil
      releaseAssertion()
    } else if activity.shownTransferId != nil {
      // A card that an earlier app process has left behind
      TransferQueue.requeueActive()
      if let next = TransferQueue.next() {
        showPaused(next)
      } else {
        hideProgress()
      }
    }
    TransferEventBus.emitQueue(.paused)
  }

  /// Stops the current file and puts it back into the queue. It continues later where it stopped.
  @discardableResult
  private func interruptCurrent() -> TransferRow? {
    guard let row = current?.row, let progress = stopCurrent(id: row.id, keepsPartialFile: true, clears: false) else {
      return nil
    }
    SqliteProgressWriter.requeue(transferId: row.id)
    current = nil
    TransferEventBus.emitTransfer(row, status: "queued", progress: progress)
    return row
  }

  // MARK: - Changes to single rows

  /// Stops the transfer if it is the current one, and returns the percent it had reached.
  @discardableResult
  private func stopCurrent(id: String, keepsPartialFile: Bool, clears: Bool = true) -> Double? {
    guard let current, current.row.id == id else { return nil }
    let progress = current.progress ?? current.row.progress
    current.stop(keepsPartialFile: keepsPartialFile)
    if clears {
      self.current = nil
    }
    return progress
  }

  private func rowDidLeaveQueue(id: String, wasCurrent: Bool) {
    if wasCurrent {
      return runNext()
    }
    guard !isRunning else { return }
    guard TransferQueue.hasUnfinishedRows() else {
      let wasPaused = TransferQueue.isPaused
      hideIfEmpty()
      if wasPaused {
        TransferEventBus.emitQueue(.idle)
      }
      return
    }
    // Stop on the paused card: it goes on to the file that is next
    guard TransferQueue.isPaused, (activity.shownTransferId ?? id) == id else { return }
    if let next = TransferQueue.next() {
      showPaused(next)
    } else {
      hideProgress()
    }
  }

  private func removeLeftovers(of row: TransferRow) {
    guard !row.isUpload else { return }
    resumeData.remove(id: row.id)
    DownloadParams.removePart(of: row)
  }

  private func rowDidFail(_ row: TransferRow, reason: String) {
    NSLog("[BackgroundChunkTransfer] #rowDidFail :: \(row.type) failed - \(row.id) - \(reason)")
    SqliteProgressWriter.markFailed(transferId: row.id, reason: reason)
    current = nil
    stats.addFailure(row, reason: reason)
    TransferEventBus.emitTransfer(row, status: "failed", errorMessage: reason)
  }

  // MARK: - Progress

  private func publishProgress(of transfer: ActiveTransfer) {
    let progress = transfer.progress ?? (transfer.bytesDone == 0 ? transfer.row.progress : nil)
    lastPercent = progress.map { Int($0) }
    lastProgressAt = Date()
    if let progress {
      SqliteProgressWriter.updateProgress(transferId: transfer.row.id, progress: progress)
    }
    TransferEventBus.emitTransfer(
      transfer.row, status: "active", progress: progress, bytesDone: transfer.bytesDone,
      bytesTotal: transfer.bytesTotal
    )

    let state = contentState(transfer.row, state: "active", progress: progress ?? 0)
    lastState = state
    if !hasStartedActivity {
      hasStartedActivity = true
      activity.start(state)
    }
    showProgress(state)
  }

  /// The Live Activity is the only place that shows progress while it exists.
  private func showProgress(_ state: TransferActivityAttributes.ContentState) {
    if activity.update(state) {
      notifications.clearProgress()
    } else {
      notifications.showProgress(state)
    }
  }

  private func showPaused(_ row: TransferRow) {
    let progress = TransferQueue.row(id: row.id)?.progress ?? row.progress
    let state = contentState(row, state: "paused", progress: progress, isWaiting: true)
    if activity.update(state) {
      notifications.clearProgress()
    } else {
      notifications.showPaused(state)
    }
  }

  private func hideProgress() {
    activity.end(nil)
    notifications.clearProgress()
  }

  /// Removes what an earlier app process or a paused queue has left on the screen.
  private func hideIfEmpty() {
    guard !isRunning, !TransferQueue.hasUnfinishedRows() else { return }
    TransferQueue.isPaused = false
    stats = TransferRunStats()
    TransferRunStats.clear()
    hideProgress()
  }

  /// - Parameter isWaiting: true if the row is still counted among those in the queue.
  private func contentState(
    _ row: TransferRow, state: String, progress: Double, isWaiting: Bool = false
  ) -> TransferActivityAttributes.ContentState {
    let index = stats.finishedCount(photos: row.isPhoto) + 1
    let waiting = TransferQueue.waitingCount(photos: row.isPhoto) - (isWaiting ? 1 : 0)
    return TransferActivityAttributes.ContentState(
      transferId: row.id, fileName: row.name, transferType: row.type, progress: progress, state: state,
      index: index, total: index + max(0, waiting)
    )
  }

  private func finalState(_ reason: TransferEventBus.QueueReason?) -> TransferActivityAttributes.ContentState? {
    guard var state = lastState else { return nil }
    if reason == .offline || reason == .signedOut {
      state.state = reason == .offline ? "offline" : "signedOut"
      return state
    }
    state.total = 1
    if let result = stats.result {
      state.fileName = result
      state.state = state.transferType == "download" ? "downloaded" : "uploaded"
      state.progress = 100
      return state
    }
    if let title = stats.failureTitle {
      state.fileName = title
      state.state = "failed"
      return state
    }
    return nil
  }

  // MARK: - Waiting for the phone

  private func wait(for obstacle: Obstacle) {
    self.obstacle = obstacle
    guard obstacle == .offline else { return }
    // Also without a change of the connection, because the server may be what cannot be reached
    retryRun(after: reconnectDelay)
    reconnectDelay = min(reconnectDelay * 2, Self.reconnectDelays.upperBound)
  }

  private func retryRun(after delay: TimeInterval) {
    reconnectTimer?.cancel()
    let timer = DispatchWorkItem { [weak self] in
      guard let self, self.obstacle != nil else { return }
      self.startRun()
    }
    reconnectTimer = timer
    workQueue.asyncAfter(deadline: .now() + delay, execute: timer)
  }

  private func clearObstacle() {
    obstacle = nil
    reconnectTimer?.cancel()
    reconnectTimer = nil
  }

  private func connectionDidChange() {
    guard isRestored else { return }
    if isRunning {
      yieldToUnrestrictedRow()
    } else if obstacle == .offline, conditions.isOnline {
      retryRun(after: 1)
    }
  }

  private func didBecomeActive() {
    notifications.clearOffline()
    if isRunning, let lastState {
      activity.startIfMissing(lastState)
      if activity.update(lastState) {
        notifications.clearProgress()
      }
    } else if isRestored, obstacle != nil {
      startRun()
    }
  }

  private func didUnlock() {
    if obstacle == .locked {
      startRun()
    }
  }

  // MARK: - Relaunch

  /// Takes over the tasks an earlier app process has left running.
  private func restore(_ tasks: [URLSessionTask]) {
    for task in tasks {
      if let current, current.owns(task) { continue }
      if let info = TransferTaskInfo(task), rebuild(info), current?.adopt(task, info: info) == true { continue }
      willAbandon(task)
      task.cancel()
    }
    if current == nil, TransferQueue.hasActiveRow() {
      // Its tasks may have ended while the app was not running, and still have to report that
      workQueue.asyncAfter(deadline: .now() + Self.relaunchGrace) { [self] in finishRestoring() }
    } else {
      finishRestoring()
    }
  }

  private func finishRestoring() {
    isRestored = true
    UploadTransfer.removeTempFiles(except: current?.row.id)
    let waiters = restoredWaiters
    restoredWaiters = []
    waiters.forEach { $0() }
  }

  /// Makes the row of an earlier app process's task the current transfer again. Returns false if the row is
  /// not active any more, or another one is.
  private func rebuild(_ info: TransferTaskInfo) -> Bool {
    if let current { return current.row.id == info.transferId }
    guard !isRunning, !TransferQueue.isPaused, let row = TransferQueue.row(id: info.transferId),
          row.status == "active", let transfer = try? makeTransfer(row) else { return false }
    (transfer as? UploadTransfer)?.holdForRelaunch()
    beginRun()
    current = transfer
    publishProgress(of: transfer)
    continueAfterGrace(transfer)
    updateAssertion()
    return true
  }

  /// Starts missing chunks only once no more results of the earlier process arrive, or they would be sent twice.
  private func continueAfterGrace(_ transfer: ActiveTransfer) {
    relaunchTimer?.cancel()
    let timer = DispatchWorkItem { [weak self] in
      guard let self, self.current === transfer else { return }
      guard self.isRestored else { return self.continueAfterGrace(transfer) }
      self.relaunchTimer = nil
      transfer.resumeAfterRelaunch()
      self.updateAssertion()
    }
    relaunchTimer = timer
    workQueue.asyncAfter(deadline: .now() + Self.relaunchGrace, execute: timer)
  }

  private func earlierTaskDidComplete(_ task: URLSessionTask, info: TransferTaskInfo, error: Error?) {
    if case .download = info, error == nil { return }
    guard rebuild(info), let current else { return }
    if relaunchTimer != nil {
      continueAfterGrace(current)
    }
    if let upload = current as? UploadTransfer {
      let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
      if error == nil, (200...299).contains(status) {
        upload.earlierChunkDidArrive(info)
      }
    } else if let data = (error as NSError?)?.userInfo[NSURLSessionDownloadTaskResumeData] as? Data {
      resumeData.save(data, id: info.transferId)
    }
  }

  // MARK: - Background time

  private func releaseAssertion() {
    let assertion = assertion
    self.assertion = nil
    endAfterChanges(assertion)
  }

  /// The card and the notifications are handed to iOS asynchronously.
  private func endAfterChanges(_ assertion: TransferAssertion?) {
    guard let assertion else { return }
    activity.afterChanges { [self] in
      workQueue.asyncAfter(deadline: .now() + 1) { assertion.end() }
    }
  }

  // MARK: - Stopped tasks

  private func whenSettled(_ action: @escaping () -> Void) {
    var isDone = false
    let runOnce = {
      guard !isDone else { return }
      isDone = true
      action()
    }
    settledWaiters.append(runOnce)
    notifySettled()
    // iOS reports every task that was cancelled; this only makes sure that signing out can never hang
    workQueue.asyncAfter(deadline: .now() + Self.settleTimeout, execute: runOnce)
  }

  private func notifySettled() {
    guard abandonedTaskIds.isEmpty, http.isSettled else { return }
    let waiters = settledWaiters
    settledWaiters = []
    waiters.forEach { $0() }
  }
}

// MARK: - TransferHost

extension BackgroundChunkTransferManager: TransferHost {
  func didCreate(_ task: URLSessionTask) {
    createdTaskIds.insert(task.taskIdentifier)
  }

  func willAbandon(_ task: URLSessionTask) {
    abandonedTaskIds.insert(task.taskIdentifier)
  }

  func transferDidProgress(_ transfer: ActiveTransfer) {
    guard transfer === current, Date().timeIntervalSince(lastProgressAt) >= Self.progressInterval else { return }
    if let progress = transfer.progress, Int(progress) == lastPercent { return }
    if hasOfflineNotice {
      hasOfflineNotice = false
      notifications.clearOffline()
    }
    reconnectDelay = Self.reconnectDelays.lowerBound
    publishProgress(of: transfer)
  }

  func transferDidEnd(_ transfer: ActiveTransfer, _ outcome: TransferOutcome) {
    guard transfer === current else { return }
    let row = transfer.row
    switch outcome {
    case .complete(let cloudFileId, let localUri):
      SqliteProgressWriter.markComplete(transferId: row.id, cloudFileId: cloudFileId)
      current = nil
      resumeData.remove(id: row.id)
      stats.addComplete(row)
      TransferEventBus.emitTransfer(
        row, status: "complete", progress: 100, bytesDone: transfer.bytesTotal, bytesTotal: transfer.bytesTotal,
        cloudFileId: cloudFileId, localUri: localUri
      )
      scheduleNext()
    case .failed(.offline):
      interruptCurrent()
      endRun(.offline)
      wait(for: .offline)
    case .failed(.locked):
      interruptCurrent()
      endRun()
      wait(for: .locked)
    case .failed(.signedOut):
      interruptCurrent()
      endRun(.signedOut)
    case .failed(.server(403, _)) where row.isPhoto:
      storageIsFull(row)
    case .failed(let failure):
      rowDidFail(row, reason: Self.reason(for: failure, row: row))
      scheduleNext()
    }
  }

  func updateAssertion() {
    guard isRunning, current?.needsRuntime ?? true else {
      assertion?.end()
      assertion = nil
      return
    }
    if assertion?.isValid != true {
      assertion = TransferAssertion("transfer-queue")
    }
  }

  private func storageIsFull(_ row: TransferRow) {
    SqliteProgressWriter.requeue(transferId: row.id)
    TransferQueue.holdPhotos()
    current = nil
    if !hasStorageNotice {
      hasStorageNotice = true
      notifications.showStorageFull()
    }
    TransferEventBus.emitQueue(.running, reason: .storageFull)
    scheduleNext()
  }

  private static func reason(for failure: TransferFailure, row: TransferRow) -> String {
    if row.isUpload, case .server(403, let message) = failure,
       message.range(of: "quota|storage", options: [.regularExpression, .caseInsensitive]) != nil {
      return "Your storage is full"
    }
    return failure.reason
  }
}

// MARK: - URLSession delegate

extension BackgroundChunkTransferManager: URLSessionDataDelegate, URLSessionDownloadDelegate {
  // Upload tasks are data tasks under the hood: this is the server's answer to a chunk
  public func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    responseBuffers[dataTask.taskIdentifier, default: Data()].append(data)
  }

  public func urlSession(
    _ session: URLSession,
    task: URLSessionTask,
    didSendBodyData bytesSent: Int64,
    totalBytesSent: Int64,
    totalBytesExpectedToSend: Int64
  ) {
    (current as? UploadTransfer)?.taskDidSend(task, bytes: totalBytesSent)
  }

  public func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    let body = responseBuffers.removeValue(forKey: task.taskIdentifier)
    if abandonedTaskIds.remove(task.taskIdentifier) != nil {
      notifySettled()
    } else if let current, current.owns(task) {
      current.taskDidComplete(task, error: error, body: body)
    } else if !createdTaskIds.contains(task.taskIdentifier), let info = TransferTaskInfo(task) {
      earlierTaskDidComplete(task, info: info, error: error)
    }
  }

  public func urlSession(
    _ session: URLSession,
    downloadTask: URLSessionDownloadTask,
    didWriteData bytesWritten: Int64,
    totalBytesWritten: Int64,
    totalBytesExpectedToWrite: Int64
  ) {
    (current as? DownloadTransfer)?.taskDidWrite(
      downloadTask, bytesDone: totalBytesWritten, bytesTotal: totalBytesExpectedToWrite
    )
  }

  public func urlSession(
    _ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL
  ) {
    let isEarlier = !createdTaskIds.contains(downloadTask.taskIdentifier)
      && !abandonedTaskIds.contains(downloadTask.taskIdentifier)
    if isEarlier, let info = TransferTaskInfo(downloadTask), rebuild(info), current?.owns(downloadTask) == false {
      _ = current?.adopt(downloadTask, info: info)
    }
    (current as? DownloadTransfer)?.taskDidFinish(downloadTask, location: location)
  }

  public func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
    guard let handler = backgroundCompletionHandler else {
      hasFinishedBackgroundEvents = true
      return
    }
    backgroundCompletionHandler = nil
    DispatchQueue.main.async(execute: handler)
  }
}
