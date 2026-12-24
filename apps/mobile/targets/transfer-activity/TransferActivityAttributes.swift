import ActivityKit
import Foundation

// ⚠️ SHARED-STRUCT TWIN — this file is duplicated byte-for-byte in two targets:
//   1. apps/mobile/modules/background-chunk-transfer/ios/TransferActivityAttributes.swift  (app target)
//   2. apps/mobile/targets/transfer-activity/TransferActivityAttributes.swift              (widget target)
// ActivityKit matches attributes across the app and widget processes structurally, so both must
// compile an identical definition or the widget silently fails to decode updates. @bacons/apple-targets
// doesn't share source, so it's duplicated — any edit here MUST be mirrored in the twin, same commit.
struct TransferActivityAttributes: ActivityAttributes {
  // One card serves all files of a run, because iOS does not let the app create another one in the
  // background. Everything about the current file is therefore part of the state.
  public struct ContentState: Codable, Hashable {
    // The file's id in the queue, for the Stop button (TransferControlIntent).
    var transferId: String
    // The file's name, or the result of the run at its end, e.g. "Uploaded 5 files".
    var fileName: String
    // "upload" | "download".
    var transferType: String
    // 0...100 percent of the current file.
    var progress: Double
    // "active" | "paused" | "uploaded" | "downloaded" | "failed" | "offline" | "signedOut" — drives label and icon.
    var state: String
    // "2 of 5"; shown only if total is more than 1.
    var index: Int
    var total: Int
  }

  var startedAt: Date
}
