import ExpoSQLite
import Foundation

/// Writes directly to the `transfers` table in the same app.db that expo-sqlite/Drizzle manages on
/// the JS side, so progress and status survive while JS isn't running — mirrors
/// SqliteProgressWriter.kt on Android (same table, columns, semantics).
///
/// Uses the SQLite copy inside expo-sqlite (`exsqlite3_…`), the one JavaScript uses. The system's libsqlite3 is a
/// second copy, and two copies in one process do not see each other's file locks: writes get lost and the file can
/// be damaged (https://www.sqlite.org/howtocorrupt.html, section 2.2.1).
///
/// A statement that fails is logged and has no effect. That is expected on the first start after an update,
/// when native code can run before JavaScript has added the new columns.
enum SqliteProgressWriter {
  private static let busyTimeoutMs: Int32 = 5000

  // SQLITE_TRANSIENT tells SQLite to copy the string immediately — the Swift String's buffer isn't
  // guaranteed to outlive the statement otherwise.
  private static let SQLITE_TRANSIENT = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

  private static let isoFormatter: DateFormatter = {
    let formatter = DateFormatter()
    formatter.dateFormat = "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'"
    formatter.timeZone = TimeZone(identifier: "UTC")
    formatter.locale = Locale(identifier: "en_US_POSIX")
    return formatter
  }()

  static func nowIso() -> String {
    isoFormatter.string(from: Date())
  }

  // MARK: - Statements

  /// Runs one statement. Returns its rows by column name and the number of rows it changed, or nil if it failed.
  static func run(_ sql: String, _ values: [Any?] = []) -> (rows: [[String: Any]], changes: Int)? {
    guard let documentsDir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first else {
      return nil
    }
    var db: OpaquePointer?
    let openResult = exsqlite3_open_v2(
      documentsDir.appendingPathComponent("SQLite/app.db").path, &db, SQLITE_OPEN_READWRITE, nil
    )
    // sqlite3 hands out a connection even when opening fails
    defer { exsqlite3_close(db) }
    guard openResult == SQLITE_OK, let db else {
      NSLog("[BackgroundChunkTransfer] #SqliteProgressWriter :: cannot open database - \(openResult)")
      return nil
    }
    exsqlite3_busy_timeout(db, busyTimeoutMs)

    var statement: OpaquePointer?
    guard exsqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK, let statement else {
      NSLog("[BackgroundChunkTransfer] #SqliteProgressWriter :: prepare failed - \(String(cString: exsqlite3_errmsg(db)))")
      return nil
    }
    defer { exsqlite3_finalize(statement) }
    for (offset, value) in values.enumerated() {
      bind(statement, Int32(offset + 1), value)
    }

    var rows: [[String: Any]] = []
    var result = exsqlite3_step(statement)
    while result == SQLITE_ROW {
      rows.append(readRow(statement))
      result = exsqlite3_step(statement)
    }
    guard result == SQLITE_DONE else {
      NSLog("[BackgroundChunkTransfer] #SqliteProgressWriter :: step failed - \(String(cString: exsqlite3_errmsg(db)))")
      return nil
    }
    return (rows, Int(exsqlite3_changes(db)))
  }

  private static func bind(_ statement: OpaquePointer, _ index: Int32, _ value: Any?) {
    switch value {
    case let text as String: exsqlite3_bind_text(statement, index, text, -1, SQLITE_TRANSIENT)
    case let number as Int: exsqlite3_bind_int64(statement, index, Int64(number))
    case let number as Double: exsqlite3_bind_double(statement, index, number)
    default: exsqlite3_bind_null(statement, index)
    }
  }

  private static func readRow(_ statement: OpaquePointer) -> [String: Any] {
    var row: [String: Any] = [:]
    for column in 0..<exsqlite3_column_count(statement) {
      let name = String(cString: exsqlite3_column_name(statement, column))
      switch exsqlite3_column_type(statement, column) {
      case SQLITE_INTEGER: row[name] = Int(exsqlite3_column_int64(statement, column))
      case SQLITE_FLOAT: row[name] = exsqlite3_column_double(statement, column)
      case SQLITE_TEXT: row[name] = String(cString: exsqlite3_column_text(statement, column))
      default: break
      }
    }
    return row
  }

  // MARK: - Changes to one row

  static func updateProgress(transferId: String, progress: Double) {
    _ = run(
      "UPDATE transfers SET progress = ?, updated_at = ? WHERE id = ? AND status = 'active'",
      [progress, nowIso(), transferId]
    )
  }

  static func updateUploadedChunks(transferId: String, uploadedChunks: Int) {
    _ = run(
      "UPDATE transfers SET uploaded_chunks = ?, updated_at = ? WHERE id = ?", [uploadedChunks, nowIso(), transferId]
    )
  }

  static func setUploadId(transferId: String, uploadId: String, totalChunks: Int) {
    _ = run(
      "UPDATE transfers SET upload_id = ?, total_chunks = ?, uploaded_chunks = 0, updated_at = ? WHERE id = ?",
      [uploadId, totalChunks, nowIso(), transferId]
    )
  }

  /// The next attempt starts at the first byte with a new upload id.
  static func clearUpload(transferId: String) {
    _ = run(
      "UPDATE transfers SET upload_id = NULL, uploaded_chunks = NULL, updated_at = ? WHERE id = ?",
      [nowIso(), transferId]
    )
  }

  static func markComplete(transferId: String, cloudFileId: String?) {
    _ = run(
      """
      UPDATE transfers SET status = 'complete', progress = 100, resume_data = NULL, uploaded_chunks = NULL,
        error_message = NULL, cloud_file_id = ?, updated_at = ? WHERE id = ?
      """,
      [cloudFileId, nowIso(), transferId]
    )
  }

  static func markFailed(transferId: String, reason: String) {
    _ = run(
      """
      UPDATE transfers SET status = 'failed', error_message = ?, retry_count = COALESCE(retry_count, 0) + 1,
        updated_at = ? WHERE id = ?
      """,
      [reason, nowIso(), transferId]
    )
  }

  /// Keeps progress, upload id and confirmed chunks, so the transfer continues where it stopped.
  static func requeue(transferId: String) {
    _ = run(
      "UPDATE transfers SET status = 'queued', updated_at = ? WHERE id = ? AND status != 'complete'",
      [nowIso(), transferId]
    )
  }
}
