package expo.modules.backgroundchunktransfer

import android.net.Uri
import java.io.File

/** What the server needs to know about an upload. */
internal class UploadParams(row: TransferRow) {
  val file = localFile(row.dest)
  val fileName = row.name
  val mimeType = row.mimeType
  val folderId = row.folderId
  val size = file.length()
  val totalChunks = ((size + CHUNK_SIZE - 1) / CHUNK_SIZE).toInt()

  // A file that was edited since has other chunks than the ones the server holds
  private val canContinue = row.uploadId != null && row.totalChunks == totalChunks
  val uploadId = if (canContinue) row.uploadId else null

  /** The last chunk is always sent again, so there is something to send before finalize. */
  val startChunk = if (canContinue) (row.uploadedChunks ?: 0).coerceIn(0, (totalChunks - 1).coerceAtLeast(0)) else 0

  companion object {
    const val CHUNK_SIZE = 5 * 1024 * 1024
  }
}

/** Rows hold a file:// URI, in which characters may be encoded, or a plain path. */
internal fun localFile(address: String?): File {
  val path = if (address?.startsWith("file:") == true) Uri.parse(address).path else address
  return File(path ?: throw TransferFailure("The file is no longer on this phone"))
}
