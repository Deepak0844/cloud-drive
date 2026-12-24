package expo.modules.backgroundchunktransfer

import android.content.Context
import android.database.SQLException
import android.database.sqlite.SQLiteDatabase
import android.util.Log
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Opens the same app.db that expo-sqlite/Drizzle manages on the JS side, so the queue works while JS
 * isn't running. app.db is in rollback-journal mode (not WAL), so every use has a busy timeout and
 * stays short to minimize lock contention.
 */
internal object TransferDatabase {
  private const val DB_NAME = "app.db"
  private const val BUSY_TIMEOUT_MS = 5000

  /**
   * Returns [fallback] if the database refuses. That is expected on the first start after an update,
   * when the JS migration has not added the new columns yet.
   */
  fun <T> use(context: Context, fallback: T, block: (SQLiteDatabase) -> T): T =
    try {
      open(context).use(block)
    } catch (ex: SQLException) {
      Log.w(TAG, "Transfer database not usable", ex)
      fallback
    }

  fun nowIso(): String {
    val fmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
    fmt.timeZone = TimeZone.getTimeZone("UTC")
    return fmt.format(Date())
  }

  private fun open(context: Context): SQLiteDatabase {
    // expo-sqlite stores databases under files/SQLite, not the default databases/ dir
    // (confirmed on-device: /data/data/<pkg>/files/SQLite/app.db).
    val dbPath = File(context.filesDir, "SQLite/$DB_NAME")
    val db = SQLiteDatabase.openDatabase(dbPath.path, null, SQLiteDatabase.OPEN_READWRITE)
    // PRAGMA busy_timeout returns a result row; Android's execSQL() rejects any statement that does.
    db.rawQuery("PRAGMA busy_timeout = $BUSY_TIMEOUT_MS", null).use { it.moveToFirst() }
    return db
  }
}
