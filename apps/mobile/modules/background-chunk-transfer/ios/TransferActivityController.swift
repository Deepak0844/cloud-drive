import ActivityKit
import Foundation

/// Thin ActivityKit wrapper: at most one Live Activity, which stays for a whole run and shows one file after
/// the other. If there is none (switched off, dismissed, or the run started in the background), `update`
/// returns false and the caller shows a notification instead. Used only on the engine's queue.
final class TransferActivityController {
  typealias ContentState = TransferActivityAttributes.ContentState

  private static let finalStateSeconds: TimeInterval = 4

  private let queue: DispatchQueue
  private var activity: Activity<TransferActivityAttributes>?
  private var wasDismissed = false
  // ActivityKit calls are async; chained, so that an old percent never arrives after a newer one
  private var lastCall: Task<Void, Never>?

  init(queue: DispatchQueue) {
    self.queue = queue
  }

  /// Id of the file on the card, also if an earlier app process created it.
  var shownTransferId: String? {
    adoptExisting()
    return current?.content.state.transferId
  }

  /// Shows the card for a new run. Takes over the card of an earlier app process if there is one.
  func start(_ state: ContentState) {
    wasDismissed = false
    adoptExisting()
    if !update(state) {
      request(state)
    }
  }

  /// Tries again for a run that could not get a card in the background. A card the user removed stays away.
  func startIfMissing(_ state: ContentState) {
    if !update(state), !wasDismissed {
      request(state)
    }
  }

  /// Returns false if there is no card.
  func update(_ state: ContentState) -> Bool {
    guard let activity = current else { return false }
    call { await activity.update(ActivityContent(state: state, staleDate: nil)) }
    return true
  }

  /// Leaves the final state on the screen for a moment. Without one the card disappears at once.
  func end(_ state: ContentState?) {
    adoptExisting()
    guard let activity = current else { return }
    self.activity = nil
    call {
      if let state {
        await activity.end(
          ActivityContent(state: state, staleDate: nil), dismissalPolicy: .after(.now + Self.finalStateSeconds)
        )
      } else {
        await activity.end(nil, dismissalPolicy: .immediate)
      }
    }
  }

  /// Runs `action` on the queue once iOS has received all changes made so far.
  func afterChanges(_ action: @escaping () -> Void) {
    let queue = queue
    call { queue.async(execute: action) }
  }

  // MARK: - Helpers

  private var current: Activity<TransferActivityAttributes>? {
    guard let activity else { return nil }
    if Self.isShown(activity) { return activity }
    wasDismissed = wasDismissed || activity.activityState == .dismissed
    self.activity = nil
    return nil
  }

  private static func isShown(_ activity: Activity<TransferActivityAttributes>) -> Bool {
    activity.activityState == .active || activity.activityState == .stale
  }

  private func adoptExisting() {
    guard current == nil else { return }
    let shown = Activity<TransferActivityAttributes>.activities.filter(Self.isShown)
    activity = shown.first
    for other in shown.dropFirst() {
      call { await other.end(nil, dismissalPolicy: .immediate) }
    }
  }

  private func request(_ state: ContentState) {
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
    do {
      activity = try Activity.request(
        attributes: TransferActivityAttributes(startedAt: Date()),
        content: ActivityContent(state: state, staleDate: nil),
        pushType: nil
      )
    } catch {
      NSLog("[TransferActivityController] #request :: no Live Activity - \(error.localizedDescription)")
    }
  }

  private func call(_ action: @escaping () async -> Void) {
    let previous = lastCall
    lastCall = Task {
      await previous?.value
      await action()
    }
  }
}
