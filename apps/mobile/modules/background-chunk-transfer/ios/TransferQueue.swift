import Foundation

/// One row of the `transfers` table.
struct TransferRow {
  let id: String
  let isUpload: Bool
  let status: String
  let name: String
  let url: String?
  let dest: String?
  let mimeType: String?
  let folderId: String?
  let progress: Double
  let uploadId: String?
  let uploadedChunks: Int?
  let totalChunks: Int?
  let requiresWifi: Bool
  let requiresCharging: Bool

  var type: String { isUpload ? "upload" : "download" }
  var isPhoto: Bool { id.hasPrefix("photo-") }

  init?(_ columns: [String: Any]) {
    guard let id = columns["id"] as? String,
          let type = columns["type"] as? String,
          let status = columns["status"] as? String,
          let name = columns["name"] as? String else {
      return nil
    }
    self.id = id
    self.isUpload = type == "upload"
    self.status = status
    self.name = name
    self.url = columns["url"] as? String
    self.dest = columns["dest"] as? String
    self.mimeType = columns["mime_type"] as? String
    self.folderId = columns["folder_id"] as? String
    // SQLite may return a whole number for a REAL column written by JavaScript
    self.progress = columns["progress"] as? Double ?? Double(columns["progress"] as? Int ?? 0)
    self.uploadId = columns["upload_id"] as? String
    self.uploadedChunks = columns["uploaded_chunks"] as? Int
    self.totalChunks = columns["total_chunks"] as? Int
    self.requiresWifi = columns["requires_wifi"] as? Int == 1
    self.requiresCharging = columns["requires_charging"] as? Int == 1
  }
}

/// The `transfers` table as a queue, the same as TransferQueue.kt on Android: JavaScript adds `queued` rows,
/// native code takes them one after another.
enum TransferQueue {
  enum Rule: String {
    case wifi = "requires_wifi"
    case charging = "requires_charging"
  }

  private static let pausedKey = "expo.modules.backgroundchunktransfer.paused"
  private static let baseUrlKey = "expo.modules.backgroundchunktransfer.baseUrl"

  /// Set by Pause on the card or notification. Survives a restart of the app.
  static var isPaused: Bool {
    get { UserDefaults.standard.bool(forKey: pausedKey) }
    set { UserDefaults.standard.set(newValue, forKey: pausedKey) }
  }

  static var baseUrl: String? {
    get { UserDefaults.standard.string(forKey: baseUrlKey) }
    set { UserDefaults.standard.set(newValue, forKey: baseUrlKey) }
  }

  // MARK: - Reading

  static func row(id: String) -> TransferRow? {
    rows("SELECT * FROM transfers WHERE id = ?", [id]).first
  }

  /// Files the user chose, and downloads, go before photo backup.
  static func next() -> TransferRow? {
    rows("SELECT * FROM transfers WHERE status = 'queued' ORDER BY id LIKE 'photo-%', created_at LIMIT 1").first
  }

  /// Whether a file could be sent now that is not bound to a rule.
  static func hasUnrestrictedRow() -> Bool {
    exists("status = 'queued' AND COALESCE(requires_wifi, 0) = 0 AND COALESCE(requires_charging, 0) = 0")
  }

  /// Uploads that JavaScript is still copying.
  static func hasPendingUploads() -> Bool {
    exists("status = 'pending' AND type = 'upload' AND id NOT LIKE 'photo-%'")
  }

  static func hasActiveRow() -> Bool {
    exists("status = 'active'")
  }

  static func hasUnfinishedRows() -> Bool {
    exists("status IN ('pending', 'queued', 'active')")
  }

  static func waitingCount(photos: Bool) -> Int {
    let sql = "SELECT COUNT(*) AS n FROM transfers WHERE status IN ('queued', 'pending') AND (id LIKE 'photo-%') = ?"
    return SqliteProgressWriter.run(sql, [photos ? 1 : 0])?.rows.first?["n"] as? Int ?? 0
  }

  // MARK: - Changing

  /// Returns false if the row is no longer queued, and nil if the table cannot be written.
  static func claim(id: String) -> Bool? {
    let sql = """
      UPDATE transfers SET status = 'active', error_message = NULL, updated_at = ? WHERE id = ? AND status = 'queued'
      """
    return SqliteProgressWriter.run(sql, [SqliteProgressWriter.nowIso(), id]).map { $0.changes == 1 }
  }

  /// Rows an earlier app process was working on when it ended.
  static func requeueActive() {
    _ = change("status = 'queued'", where: "status = 'active'")
  }

  /// Hands every queued row with this rule back to JavaScript, which queues it again once the rule is met.
  static func hold(_ rule: Rule) -> [TransferRow] {
    change("status = 'pending'", where: "status = 'queued' AND \(rule.rawValue) = 1")
  }

  static func holdPhotos() {
    _ = change("status = 'pending'", where: "status = 'queued' AND id LIKE 'photo-%'")
  }

  static func pause(id: String) -> TransferRow? {
    change("status = 'paused'", where: "id = ? AND status IN ('pending', 'queued', 'active')", [id]).first
  }

  static func resume(id: String) -> TransferRow? {
    change("status = 'queued', error_message = NULL", where: "id = ? AND status IN ('paused', 'failed')", [id]).first
  }

  static func cancel(id: String) -> TransferRow? {
    change("status = 'cancelled'", where: "id = ? AND status NOT IN ('complete', 'cancelled')", [id]).first
  }

  static func cancelAll(includePhotos: Bool) -> [TransferRow] {
    change(
      "status = 'cancelled'",
      where: "status IN ('pending', 'queued', 'active', 'paused', 'failed') AND (? = 1 OR id NOT LIKE 'photo-%')",
      [includePhotos ? 1 : 0]
    )
  }

  // MARK: - Helpers

  /// Returns the changed rows as they are after the change.
  private static func change(_ assignment: String, where condition: String, _ values: [Any?] = []) -> [TransferRow] {
    rows(
      "UPDATE transfers SET \(assignment), updated_at = ? WHERE \(condition) RETURNING *",
      [SqliteProgressWriter.nowIso()] + values
    )
  }

  private static func rows(_ sql: String, _ values: [Any?] = []) -> [TransferRow] {
    (SqliteProgressWriter.run(sql, values)?.rows ?? []).compactMap { TransferRow($0) }
  }

  private static func exists(_ condition: String) -> Bool {
    SqliteProgressWriter.run("SELECT 1 FROM transfers WHERE \(condition) LIMIT 1")?.rows.isEmpty == false
  }
}
