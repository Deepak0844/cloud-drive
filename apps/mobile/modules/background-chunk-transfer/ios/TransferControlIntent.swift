import AppIntents

/// Live Activity button intent (iOS 17+). A `LiveActivityIntent`'s `perform()` runs in the APP's
/// process, so this app-target copy calls the transfer engine directly. The widget target compiles a
/// STUB copy (targets/transfer-activity/) just to provide the type for `Button(intent:)`; the system
/// always executes THIS implementation. Type name, `@Parameter` set, and `init`s MUST match the stub.
///
/// Pause and Resume act on the whole queue, Stop on the file that is shown.
@available(iOS 17.0, *)
struct TransferControlIntent: LiveActivityIntent {
  static var title: LocalizedStringResource = "Transfer control"

  @Parameter(title: "Transfer ID") var transferId: String
  @Parameter(title: "Action") var action: String

  init() {}

  init(transferId: String, action: String) {
    self.transferId = transferId
    self.action = action
  }

  func perform() async throws -> some IntentResult {
    let manager = BackgroundChunkTransferManager.shared
    // iOS may suspend the app as soon as this returns
    await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
      switch action {
      case "pause": manager.pauseQueue { continuation.resume() }
      case "resume": manager.resumeQueue { continuation.resume() }
      case "stop": manager.cancel(id: transferId) { continuation.resume() }
      default: continuation.resume()
      }
    }
    return .result()
  }
}
