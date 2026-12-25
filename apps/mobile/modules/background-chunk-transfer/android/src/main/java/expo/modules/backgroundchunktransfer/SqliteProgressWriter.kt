package expo.modules.backgroundchunktransfer

import android.content.Context

/** Writes the progress and the result of one transfer. Bulk changes are in [TransferQueue]. */
internal object SqliteProgressWriter {
  fun updateProgress(context: Context, transferId: String, progress: Double) =
    update(context, transferId, mapOf("progress" to progress))

  fun setUploadId(context: Context, transferId: String, uploadId: String, totalChunks: Int) =
    update(
      context,
      transferId,
      mapOf("upload_id" to uploadId, "total_chunks" to totalChunks, "uploaded_chunks" to 0)
    )

  fun clearUpload(context: Context, transferId: String) =
    update(context, transferId, mapOf("upload_id" to null, "uploaded_chunks" to null))

  fun setUploadedChunks(context: Context, transferId: String, uploadedChunks: Int) =
    update(context, transferId, mapOf("uploaded_chunks" to uploadedChunks))

  fun setStatus(context: Context, transferId: String, status: String) =
    update(context, transferId, mapOf("status" to status))

  fun markComplete(context: Context, transferId: String, cloudFileId: String?) {
    val result = mapOf(
      "status" to TransferStatus.COMPLETE,
      "progress" to 100.0,
      "resume_data" to null,
      "uploaded_chunks" to null,
      "error_message" to null
    )
    val fileId = if (cloudFileId != null) mapOf("cloud_file_id" to cloudFileId) else emptyMap()
    update(context, transferId, result + fileId)
  }

  fun markFailed(context: Context, transferId: String, errorMessage: String, retryCount: Int) =
    update(
      context,
      transferId,
      mapOf("status" to TransferStatus.FAILED, "error_message" to errorMessage, "retry_count" to retryCount)
    )

  private fun update(context: Context, transferId: String, values: Map<String, Any?>) {
    TransferDatabase.use(context, 0) { TransferDatabase.update(it, values, "id = ?", listOf(transferId)) }
  }
}
