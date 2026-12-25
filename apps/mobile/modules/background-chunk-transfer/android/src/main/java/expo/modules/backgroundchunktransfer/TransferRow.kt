package expo.modules.backgroundchunktransfer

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
    /** Same order as in [fromValues]. */
    const val COLUMNS = "id, type, name, url, dest, mime_type, folder_id, progress, upload_id, uploaded_chunks, " +
      "total_chunks, retry_count, requires_wifi, requires_charging"

    fun fromValues(values: List<Any?>) = TransferRow(
      id = values[0] as String,
      type = values[1] as String,
      name = values[2] as String,
      url = values[3] as String?,
      dest = values[4] as String?,
      mimeType = values[5] as String?,
      folderId = values[6] as String?,
      progress = (values[7] as Number?)?.toDouble() ?: 0.0,
      uploadId = values[8] as String?,
      uploadedChunks = (values[9] as Number?)?.toInt(),
      totalChunks = (values[10] as Number?)?.toInt(),
      retryCount = (values[11] as Number?)?.toInt() ?: 0,
      requiresWifi = (values[12] as Number?)?.toInt() == 1,
      requiresCharging = (values[13] as Number?)?.toInt() == 1
    )
  }
}
