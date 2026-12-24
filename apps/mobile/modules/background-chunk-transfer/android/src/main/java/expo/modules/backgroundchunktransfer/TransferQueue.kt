package expo.modules.backgroundchunktransfer

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.BatteryManager
import androidx.core.content.edit

/** The `transfers` table seen as a queue, and the two settings native code needs without JavaScript. */
internal class TransferQueue(private val context: Context) {
  private val preferences = context.getSharedPreferences("background_chunk_transfer", Context.MODE_PRIVATE)

  var baseUrl: String?
    get() = preferences.getString("base_url", null)
    set(value) = preferences.edit { putString("base_url", value?.trimEnd('/')) }

  /** Written at once: the process may be ended right after the user pressed Pause. */
  var isPaused: Boolean
    get() = preferences.getBoolean("is_paused", false)
    set(value) {
      if (value != isPaused) preferences.edit(commit = true) { putBoolean("is_paused", value) }
    }

  /** [row] is null if nothing can run. [released] went back to pending, because Wi-Fi or a charger is missing. */
  class Claim(val row: TransferRow?, val released: List<TransferRow>)

  /** Takes the next row. Files the user chose, and downloads, go before photo backup. */
  fun claimNext(): Claim {
    val released = mutableListOf<TransferRow>()
    val row = TransferDatabase.use(context, null) { db ->
      var next = first(db, IS_QUEUED)
      while (next != null) {
        val missingRule = missingRule(next)
        if (missingRule != null) {
          released += changeAll(db, "$IS_QUEUED AND $missingRule = 1", TransferStatus.PENDING)
        } else if (claim(db, next)) {
          break
        }
        next = first(db, IS_QUEUED)
      }
      next
    }
    return Claim(row, released)
  }

  fun hasQueued(): Boolean = count(IS_QUEUED) > 0

  /** Files the user chose that JavaScript is still copying. */
  fun hasPendingUploads(): Boolean = count("status = 'pending' AND type = 'upload' AND NOT $IS_PHOTO") > 0

  fun countWaiting(): Int = count(IS_WAITING)

  fun countWaiting(photos: Boolean): Int = count("$IS_WAITING AND ($IS_PHOTO) = ${if (photos) 1 else 0}")

  /** The row that would run next, queued ones first. */
  fun nextWaiting(): TransferRow? =
    TransferDatabase.use(context, null) { db -> first(db, IS_QUEUED) ?: first(db, IS_WAITING) }

  /** Rows left behind when the app was killed. Only call it while nothing is being transferred. */
  fun requeueActive() {
    TransferDatabase.use(context, emptyList()) { changeAll(it, "status = 'active'", TransferStatus.QUEUED) }
  }

  /** Puts the photo being sent and all queued ones back, because the cloud storage is full. */
  fun releasePhotos() {
    TransferDatabase.use(context, emptyList()) {
      changeAll(it, "$IS_PHOTO AND status IN ('queued', 'active')", TransferStatus.PENDING)
    }
  }

  /** @return the changed rows */
  fun cancelAll(includePhotos: Boolean, exceptId: String?): List<TransferRow> {
    val photoRule = if (includePhotos) "" else "AND NOT $IS_PHOTO"
    return TransferDatabase.use(context, emptyList()) {
      changeAll(
        it,
        "status IN ('pending', 'queued', 'active', 'paused', 'failed') AND id != ? $photoRule",
        TransferStatus.CANCELLED,
        exceptId.orEmpty()
      )
    }
  }

  fun pause(id: String): TransferRow? = changeOne(id, "'pending', 'queued', 'active'", TransferStatus.PAUSED)

  fun cancel(id: String): TransferRow? =
    changeOne(id, "'pending', 'queued', 'active', 'paused', 'failed'", TransferStatus.CANCELLED)

  fun resume(id: String): TransferRow? = changeOne(id, "'paused', 'failed'", TransferStatus.QUEUED)

  /** @return the row, or null if it was in none of the [from] states */
  private fun changeOne(id: String, from: String, to: String): TransferRow? =
    TransferDatabase.use(context, emptyList()) { changeAll(it, "id = ? AND status IN ($from)", to, id) }.firstOrNull()

  private fun changeAll(db: SQLiteDatabase, where: String, status: String, vararg args: String): List<TransferRow> {
    db.beginTransaction()
    try {
      val rows = select(db, where, args)
      if (rows.isNotEmpty()) {
        val values = ContentValues().apply {
          put("status", status)
          if (status == TransferStatus.QUEUED) putNull("error_message")
          put("updated_at", TransferDatabase.nowIso())
        }
        db.update("transfers", values, where, args)
      }
      db.setTransactionSuccessful()
      return rows
    } finally {
      db.endTransaction()
    }
  }

  private fun claim(db: SQLiteDatabase, row: TransferRow): Boolean {
    val values = ContentValues().apply {
      put("status", TransferStatus.ACTIVE)
      putNull("error_message")
      put("updated_at", TransferDatabase.nowIso())
    }
    return db.update("transfers", values, "id = ? AND $IS_QUEUED", arrayOf(row.id)) == 1
  }

  private fun first(db: SQLiteDatabase, where: String): TransferRow? =
    select(db, "$where ORDER BY $IS_PHOTO, created_at LIMIT 1", emptyArray()).firstOrNull()

  private fun select(db: SQLiteDatabase, where: String, args: Array<out String>): List<TransferRow> =
    db.rawQuery("SELECT ${TransferRow.COLUMNS} FROM transfers WHERE $where", args).use { cursor ->
      generateSequence { if (cursor.moveToNext()) TransferRow.fromCursor(cursor) else null }.toList()
    }

  private fun count(where: String): Int =
    TransferDatabase.use(context, 0) { db ->
      db.rawQuery("SELECT COUNT(*) FROM transfers WHERE $where", null).use { if (it.moveToFirst()) it.getInt(0) else 0 }
    }

  /** The column of the first rule of this row that is not met. */
  private fun missingRule(row: TransferRow): String? = when {
    row.requiresWifi && !isOnWifi() -> "requires_wifi"
    row.requiresCharging && !isCharging() -> "requires_charging"
    else -> null
  }

  private fun isOnWifi(): Boolean {
    val manager = context.getSystemService(ConnectivityManager::class.java)
    return manager.getNetworkCapabilities(manager.activeNetwork)
      ?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
  }

  private fun isCharging(): Boolean = context.getSystemService(BatteryManager::class.java).isCharging

  private companion object {
    const val IS_PHOTO = "id LIKE 'photo-%'"
    const val IS_QUEUED = "status = 'queued'"
    const val IS_WAITING = "status IN ('queued', 'pending')"
  }
}
