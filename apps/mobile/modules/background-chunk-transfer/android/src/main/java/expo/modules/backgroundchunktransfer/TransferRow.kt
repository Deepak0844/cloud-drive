package expo.modules.backgroundchunktransfer

import android.database.Cursor

/** The values of the `status` column. */
internal object TransferStatus {
  const val PENDING = "pending"
  const val QUEUED = "queued"
  const val ACTIVE = "active"
  const val PAUSED = "paused"
  const val COMPLETE = "complete"
  const val FAILED = "failed"
  const val CANCELLED = "cancelled"
}

/** One row of the `transfers` table. */
internal data class TransferRow(
  val id: String,
  val type: String,
  val name: String,
  val url: String?,
  val dest: String?,
  val mimeType: String?,
  val folderId: String?,
  val progress: Double,
  val uploadId: String?,
  val uploadedChunks: Int?,
  val totalChunks: Int?,
  val retryCount: Int,
  val requiresWifi: Boolean,
  val requiresCharging: Boolean
) {
  val isUpload get() = type == "upload"
  val isPhoto get() = id.startsWith("photo-")

  companion object {
    /** Same order as in [fromCursor]. */
    const val COLUMNS = "id, type, name, url, dest, mime_type, folder_id, progress, upload_id, uploaded_chunks, " +
      "total_chunks, retry_count, requires_wifi, requires_charging"

    fun fromCursor(cursor: Cursor) = TransferRow(
      id = cursor.getString(0),
      type = cursor.getString(1),
      name = cursor.getString(2),
      url = cursor.getString(3),
      dest = cursor.getString(4),
      mimeType = cursor.getString(5),
      folderId = cursor.getString(6),
      progress = cursor.getDouble(7),
      uploadId = cursor.getString(8),
      uploadedChunks = if (cursor.isNull(9)) null else cursor.getInt(9),
      totalChunks = if (cursor.isNull(10)) null else cursor.getInt(10),
      retryCount = cursor.getInt(11),
      requiresWifi = cursor.getInt(12) == 1,
      requiresCharging = cursor.getInt(13) == 1
    )
  }
}
