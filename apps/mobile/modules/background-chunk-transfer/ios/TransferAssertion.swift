import UIKit

/// Asks iOS for time to finish work after the app went to the background, from its creation until `end()`.
final class TransferAssertion {
  private let lock = NSLock()
  private var taskId = UIBackgroundTaskIdentifier.invalid

  init(_ name: String) {
    let id = UIApplication.shared.beginBackgroundTask(withName: name) { [weak self] in self?.end() }
    lock.withLock { taskId = id }
  }

  deinit {
    end()
  }

  /// False once iOS has taken the time back.
  var isValid: Bool {
    lock.withLock { taskId != .invalid }
  }

  func end() {
    let id = lock.withLock { () -> UIBackgroundTaskIdentifier in
      defer { taskId = .invalid }
      return taskId
    }
    if id != .invalid {
      UIApplication.shared.endBackgroundTask(id)
    }
  }
}
