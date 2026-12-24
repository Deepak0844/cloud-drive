import Network
import UIKit

/// The state of the phone that decides whether a transfer may run. Values are read and changed only on `queue`.
final class TransferConditions {
  private(set) var isOnline = false
  private(set) var isForeground = false
  // nil until iOS has reported a connection
  private var isCellular: Bool?
  private var isUnplugged = false

  var onConnectionChange: (() -> Void)?
  var onBecomeActive: (() -> Void)?
  var onUnlock: (() -> Void)?

  private let queue: DispatchQueue
  private let monitor = NWPathMonitor()

  init(queue: DispatchQueue) {
    self.queue = queue
    monitor.pathUpdateHandler = { [weak self] path in
      guard let self else { return }
      self.isOnline = path.status == .satisfied
      self.isCellular = path.usesInterfaceType(.cellular)
      self.onConnectionChange?()
    }
    monitor.start(queue: queue)
    DispatchQueue.main.async { self.observeDevice() }
  }

  /// Without any connection the rule counts as met: the background session waits for Wi-Fi by itself, also
  /// while JavaScript, which would have to queue the row again, does not run.
  var allowsWifiOnly: Bool {
    !(isOnline && isCellular == true)
  }

  var allowsChargingOnly: Bool {
    !isUnplugged
  }

  @MainActor
  private func observeDevice() {
    UIDevice.current.isBatteryMonitoringEnabled = true
    updateBattery()
    let isForeground = UIApplication.shared.applicationState != .background
    queue.async { self.isForeground = isForeground }

    observe(UIDevice.batteryStateDidChangeNotification) { [weak self] in
      MainActor.assumeIsolated { self?.updateBattery() }
    }
    observe(UIApplication.didEnterBackgroundNotification) { [weak self] in
      self?.queue.async { self?.isForeground = false }
    }
    observe(UIApplication.didBecomeActiveNotification) { [weak self] in
      self?.queue.async {
        self?.isForeground = true
        self?.onBecomeActive?()
      }
    }
    observe(UIApplication.protectedDataDidBecomeAvailableNotification) { [weak self] in
      self?.queue.async { self?.onUnlock?() }
    }
  }

  private func observe(_ name: Notification.Name, _ action: @escaping () -> Void) {
    NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in action() }
  }

  @MainActor
  private func updateBattery() {
    let isUnplugged = UIDevice.current.batteryState == .unplugged
    queue.async { self.isUnplugged = isUnplugged }
  }
}
