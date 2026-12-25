import Foundation
import UserNotifications

/// Local notifications of the transfer engine: progress and Pause/Resume/Stop while there is no Live
/// Activity, and what came out of a run.
final class TransferNotifications: NSObject {
  enum Action {
    case pauseQueue
    case resumeQueue
    case stop(id: String)
    case retry(ids: [String])
  }

  private enum Identifier {
    static let progress = "expo.modules.backgroundchunktransfer.progress"
    static let result = "expo.modules.backgroundchunktransfer.result"
    static let failure = "expo.modules.backgroundchunktransfer.failure"
    static let notice = "expo.modules.backgroundchunktransfer.notice"
  }

  private enum Category {
    static let active = "TRANSFER_ACTIVE"
    static let paused = "TRANSFER_PAUSED"
    static let failed = "TRANSFER_FAILED"
  }

  private enum ActionId {
    static let pause = "PAUSE_ACTION"
    static let resume = "RESUME_ACTION"
    static let stop = "STOP_ACTION"
    static let retry = "RETRY_ACTION"
  }

  private let onAction: (Action) -> Void
  private var lastProgress = ""
  // Counts up so that a delayed notification is dropped if something newer has replaced or removed it
  private var progressVersion = 0
  private let queue: DispatchQueue

  init(queue: DispatchQueue, onAction: @escaping (Action) -> Void) {
    self.queue = queue
    self.onAction = onAction
    super.init()
    registerCategories()
    // expo-notifications takes over as the delegate later and passes every call on to this one
    UNUserNotificationCenter.current().delegate = self
  }

  private func registerCategories() {
    let pause = UNNotificationAction(identifier: ActionId.pause, title: "Pause", options: [])
    let resume = UNNotificationAction(identifier: ActionId.resume, title: "Resume", options: [])
    let stop = UNNotificationAction(identifier: ActionId.stop, title: "Stop", options: [.destructive])
    let retry = UNNotificationAction(identifier: ActionId.retry, title: "Retry", options: [])
    let categories = [(Category.active, [pause, stop]), (Category.paused, [resume, stop]), (Category.failed, [retry])]
    UNUserNotificationCenter.current().setNotificationCategories(
      Set(categories.map { UNNotificationCategory(identifier: $0, actions: $1, intentIdentifiers: [], options: []) })
    )
  }

  // MARK: - Progress, used only while there is no Live Activity

  func showProgress(_ state: TransferActivityAttributes.ContentState) {
    let title = "\(state.transferType == "download" ? "Downloading" : "Uploading") \(state.fileName)"
    let percent = "\(Int(state.progress))%"
    let body = state.total > 1 ? "\(percent), \(state.index) of \(state.total)" : percent
    guard title + body != lastProgress else { return }
    lastProgress = title + body
    progressVersion += 1
    post(Identifier.progress, title: title, body: body, category: Category.active, userInfo: ["ids": [state.transferId]])
  }

  /// Replacing the notification whose Pause button the user just tapped, while iOS still handles that tap, can
  /// silently drop the new one. A short delay avoids that.
  func showPaused(_ state: TransferActivityAttributes.ContentState) {
    clearProgress()
    let version = progressVersion
    queue.asyncAfter(deadline: .now() + 0.3) { [weak self] in
      guard let self, self.progressVersion == version else { return }
      self.post(
        Identifier.progress, title: "Paused: \(state.fileName)", category: Category.paused,
        userInfo: ["ids": [state.transferId]]
      )
    }
  }

  func clearProgress() {
    lastProgress = ""
    progressVersion += 1
    remove(Identifier.progress)
  }

  // MARK: - Results

  func showResult(_ text: String) {
    post(Identifier.result, title: text)
  }

  func showFailures(_ stats: TransferRunStats) {
    guard let title = stats.failureTitle else { return }
    let failures = stats.failures
    let body = failures.count == 1 ? failures[0].reason : failures.map(\.name).joined(separator: ", ")
    post(Identifier.failure, title: title, body: body, category: Category.failed, userInfo: ["ids": failures.map(\.id)])
  }

  func showOffline() {
    post(Identifier.notice, title: "Waiting for a connection", body: "Open the app when you are online to continue")
  }

  func clearOffline() {
    remove(Identifier.notice)
  }

  func showStorageFull() {
    post(Identifier.result + ".storage", title: "Photo backup paused", body: "Your cloud storage is full")
  }

  // MARK: - Helpers

  /// iOS keeps an already delivered notification when a new one has the same identifier, so the old one has
  /// to be removed first.
  private func post(
    _ identifier: String, title: String, body: String = "", category: String = "", userInfo: [String: Any] = [:]
  ) {
    let content = UNMutableNotificationContent()
    content.title = title
    content.body = body
    content.categoryIdentifier = category
    content.userInfo = userInfo
    remove(identifier)
    UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: identifier, content: content, trigger: nil))
  }

  private func remove(_ identifier: String) {
    let center = UNUserNotificationCenter.current()
    center.removeDeliveredNotifications(withIdentifiers: [identifier])
    center.removePendingNotificationRequests(withIdentifiers: [identifier])
  }
}

// MARK: - UNUserNotificationCenterDelegate

extension TransferNotifications: UNUserNotificationCenterDelegate {
  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    let ids = response.notification.request.content.userInfo["ids"] as? [String] ?? []
    switch response.actionIdentifier {
    case ActionId.pause: onAction(.pauseQueue)
    case ActionId.resume: onAction(.resumeQueue)
    case ActionId.stop: ids.first.map { onAction(.stop(id: $0)) }
    case ActionId.retry: onAction(.retry(ids: ids))
    default: break
    }
    completionHandler()
  }

  /// Lets notifications show in the foreground too (otherwise suppressed by default). Progress gets only the
  /// list entry, not a banner, so every percent change doesn't interrupt the user.
  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    let isProgress = notification.request.content.categoryIdentifier == Category.active
    completionHandler(isProgress ? [.list] : [.banner, .list])
  }
}
