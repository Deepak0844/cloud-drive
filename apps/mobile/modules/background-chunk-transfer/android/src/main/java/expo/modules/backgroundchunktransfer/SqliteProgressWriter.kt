package expo.modules.backgroundchunktransfer

import android.content.ContentValues
import android.content.Context

/** Writes the progress and the result of one transfer. Bulk changes are in [TransferQueue]. */
internal object SqliteProgressWriter {
  fun updateProgress(context: Context, transferId: String, progress: Double) =
    update(context, transferId) { put("progress", progress) }

  fun setUploadId(context: Context, transferId: String, uploadId: String, totalChunks: Int) =
    update(context, transferId) {
      put("upload_id", uploadId)
      put("total_chunks", totalChunks)
      put("uploaded_chunks", 0)
    }

  fun clearUpload(context: Context, transferId: String) =
    update(context, transferId) {
      putNull("upload_id")
      putNull("uploaded_chunks")
    }

  fun setUploadedChunks(context: Context, transferId: String, uploadedChunks: Int) =
    update(context, transferId) { put("uploaded_chunks", uploadedChunks) }

  fun setStatus(context: Context, transferId: String, status: String) =
    update(context, transferId) { put("status", status) }

  fun markComplete(context: Context, transferId: String, cloudFileId: String?) =
    update(context, transferId) {
      put("status", TransferStatus.COMPLETE)
      put("progress", 100.0)
      if (cloudFileId != null) put("cloud_file_id", cloudFileId)
      putNull("resume_data")
      putNull("uploaded_chunks")
      putNull("error_message")
    }

  fun markFailed(context: Context, transferId: String, errorMessage: String, retryCount: Int) =
    update(context, transferId) {
      put("status", TransferStatus.FAILED)
      put("error_message", errorMessage)
      put("retry_count", retryCount)
    }

  private fun update(context: Context, transferId: String, fill: ContentValues.() -> Unit) {
    val values = ContentValues().apply(fill)
    values.put("updated_at", TransferDatabase.nowIso())
    TransferDatabase.use(context, 0) { it.update("transfers", values, "id = ?", arrayOf(transferId)) }
  }
}
