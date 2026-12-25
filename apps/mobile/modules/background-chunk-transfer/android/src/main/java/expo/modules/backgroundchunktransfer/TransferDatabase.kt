package expo.modules.backgroundchunktransfer

import android.content.Context
import android.database.SQLException
import android.util.Log
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Opens the same app.db that expo-sqlite/Drizzle manages on the JS side, so the queue works while JS
 * isn't running. It has to be opened with the same SQLite library, see [ExpoSqliteConnection].
 * app.db is in rollback-journal mode (not WAL), so every use has a busy timeout and stays short to
 * minimize lock contention.
 */
internal object TransferDatabase {
  private const val DB_NAME = "app.db"
  private const val BUSY_TIMEOUT_MS = 5000

  /**
   * Returns [fallback] if the database refuses. That is expected on the first start after an update,
   * when the JS migration has not added the new columns yet.
   */
  fun <T> use(context: Context, fallback: T, block: (ExpoSqliteConnection) -> T): T =
    try {
      open(context).use(block)
    } catch (ex: SQLException) {
      Log.w(TAG, "Transfer database not usable", ex)
      fallback
    }

  /** @return how many rows were changed. `updated_at` is always set. */
  fun update(db: ExpoSqliteConnection, values: Map<String, Any?>, where: String, args: List<String>): Int {
    val changes = values + ("updated_at" to nowIso())
    val columns = changes.keys.joinToString { "$it = ?" }
    return db.update("UPDATE transfers SET $columns WHERE $where", changes.values + args)
  }

  /** Nobody else can write until [block] is done. */
  fun <T> transaction(db: ExpoSqliteConnection, block: () -> T): T {
    db.update("BEGIN IMMEDIATE", emptyList<Any>())
    var isDone = false
    try {
      val result = block()
      db.update("COMMIT", emptyList<Any>())
      isDone = true
      return result
    } finally {
      if (!isDone) db.update("ROLLBACK", emptyList<Any>())
    }
  }

  private fun nowIso(): String {
    val fmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
    fmt.timeZone = TimeZone.getTimeZone("UTC")
    return fmt.format(Date())
  }

  private fun open(context: Context): ExpoSqliteConnection {
    // expo-sqlite stores databases under files/SQLite, not the default databases/ dir
    // (confirmed on-device: /data/data/<pkg>/files/SQLite/app.db).
    val dbPath = File(context.filesDir, "SQLite/$DB_NAME")
    // Opening would create an empty file. That is left to expo-sqlite
    if (!dbPath.exists()) throw SQLException("#open :: database does not exist yet - $dbPath")
    return ExpoSqliteConnection(dbPath.path, BUSY_TIMEOUT_MS)
  }
}
