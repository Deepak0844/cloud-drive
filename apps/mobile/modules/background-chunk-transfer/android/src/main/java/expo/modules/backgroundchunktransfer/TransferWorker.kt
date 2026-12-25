package expo.modules.backgroundchunktransfer

import android.content.Context
import android.util.Log
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import okhttp3.Response
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile

internal const val TAG = "BackgroundChunkTransfer"
internal const val UNKNOWN_ERROR = "Something went wrong"

/** This file cannot be transferred. [userMessage] says why, in words for the user. */
internal class TransferFailure(val userMessage: String, cause: Throwable? = null) : RuntimeException(userMessage, cause)

internal sealed class TransferOutcome {
  class Complete(val cloudFileId: String? = null, val localUri: String? = null) : TransferOutcome()
  class Failed(val message: String) : TransferOutcome()

  /** The file goes back to the queue and the run ends. */
  class Requeued(val reason: String) : TransferOutcome()

  /** A photo did not fit into the cloud storage, so no other photo will. */
  object PhotoStorageFull : TransferOutcome()

  /** Paused or cancelled, see [ActiveTransfer.stopStatus]. */
  object Stopped : TransferOutcome()
}

/** Transfers one file. Blocking; writes progress, but leaves the final status to [TransferEngine]. */
internal class TransferWorker(
  private val context: Context,
  private val http: TransferHttp,
  private val baseUrl: String,
  private val transfer: ActiveTransfer,
  private val progress: TransferProgress
) {
  private val row = transfer.row

  fun run(): TransferOutcome =
    try {
      if (row.isUpload) upload() else download()
    } catch (ex: StoppedException) {
      TransferOutcome.Stopped
    } catch (ex: SignedOutException) {
      TransferOutcome.Requeued(RunEndReason.SIGNED_OUT)
    } catch (ex: HttpFailure) {
      Log.w(TAG, "Transfer ${row.id} was refused: HTTP ${ex.code}")
      if (ex.code == 403 && row.isPhoto) TransferOutcome.PhotoStorageFull else TransferOutcome.Failed(ex.userMessage)
    } catch (ex: TransferFailure) {
      Log.w(TAG, "Transfer ${row.id} failed", ex)
      TransferOutcome.Failed(ex.userMessage)
    } catch (ex: IOException) {
      Log.w(TAG, "No connection for transfer ${row.id}", ex)
      TransferOutcome.Requeued(RunEndReason.OFFLINE)
    } catch (ex: Exception) {
      Log.e(TAG, "Transfer ${row.id} failed", ex)
      TransferOutcome.Failed(UNKNOWN_ERROR)
    }

  // ─── Upload ───────────────────────────────────────────────────────────────

  private fun upload(): TransferOutcome {
    val params = UploadParams(row)
    if (!params.file.exists()) throw TransferFailure("The file is no longer on this phone")
    if (params.size == 0L) throw TransferFailure("The file is empty")

    var uploadId = params.uploadId
    var startChunk = params.startChunk
    var hasStartedOver = false
    progress.start(startChunk.toLong() * UploadParams.CHUNK_SIZE, params.size)

    while (true) {
      val currentId = uploadId ?: initUpload(params)
      try {
        sendChunks(params, currentId, startChunk)
        return TransferOutcome.Complete(cloudFileId = finalizeUpload(params, currentId))
      } catch (ex: HttpFailure) {
        if (ex.code != 404) throw ex
        // The server dropped the upload
        SqliteProgressWriter.clearUpload(context, row.id)
        if (hasStartedOver) throw ex
        hasStartedOver = true
        uploadId = null
        startChunk = 0
        progress.report(0, params.size)
      }
    }
  }

  private fun initUpload(params: UploadParams): String {
    val json = JSONObject()
      .put("fileName", params.fileName)
      .put("mimeType", params.mimeType)
      .put("fileSize", params.size)
      .put("totalChunks", params.totalChunks)
      .put("folderId", params.folderId ?: JSONObject.NULL)
    val uploadId = http.postJson(transfer, baseUrl, "$UPLOAD_PATH/init", json).getString("uploadId")
    SqliteProgressWriter.setUploadId(context, row.id, uploadId, params.totalChunks)
    return uploadId
  }

  private fun sendChunks(params: UploadParams, uploadId: String, startChunk: Int) {
    openSource(params.file).use { source ->
      val buffer = ByteArray(minOf(UploadParams.CHUNK_SIZE.toLong(), params.size).toInt())
      for (chunkIndex in startChunk until params.totalChunks) {
        transfer.checkStopped()
        val offset = chunkIndex.toLong() * UploadParams.CHUNK_SIZE
        val length = minOf(buffer.size.toLong(), params.size - offset).toInt()
        readChunk(source, offset, buffer, length)

        val url = "$baseUrl$UPLOAD_PATH/chunk".toHttpUrl().newBuilder()
          .addQueryParameter("uploadId", uploadId)
          .addQueryParameter("chunkIndex", chunkIndex.toString())
          .build()
        val body = CountingBody(buffer, length) { sent -> progress.report(offset + sent, params.size) }
        http.withRetry(transfer) { http.send(transfer, baseUrl, Request.Builder().url(url).post(body)) {} }
        SqliteProgressWriter.setUploadedChunks(context, row.id, chunkIndex + 1)
      }
    }
  }

  private fun finalizeUpload(params: UploadParams, uploadId: String): String? = transfer.finalizing {
    val json = JSONObject()
      .put("uploadId", uploadId)
      .put("fileName", params.fileName)
      .put("folderId", params.folderId ?: JSONObject.NULL)
      .put("mimeType", params.mimeType)
      .put("totalSize", params.size)
    try {
      val data = http.postJson(transfer, baseUrl, "$UPLOAD_PATH/finalize", json)
      data.optString("_id").ifEmpty { data.optString("id") }.ifEmpty { null }
    } catch (ex: HttpFailure) {
      // The server has consumed the chunks, so another try has to send everything again
      SqliteProgressWriter.clearUpload(context, row.id)
      throw ex
    }
  }

  // An unreadable file is an IOException too, but must not look like a lost connection

  private fun openSource(file: File): RandomAccessFile =
    try {
      RandomAccessFile(file, "r")
    } catch (ex: IOException) {
      throw TransferFailure("The file is no longer on this phone", ex)
    }

  private fun readChunk(source: RandomAccessFile, offset: Long, buffer: ByteArray, length: Int) {
    try {
      source.seek(offset)
      source.readFully(buffer, 0, length)
    } catch (ex: IOException) {
      throw TransferFailure(UNKNOWN_ERROR, ex)
    }
  }

  // ─── Download ─────────────────────────────────────────────────────────────

  private fun download(): TransferOutcome {
    val params = DownloadParams(row)
    val part = params.partFile
    part.parentFile?.mkdirs()
    progress.start(part.length(), null)

    var lengthBefore = 0L
    var hasStartedOver = false
    http.withRetry(transfer, hasProgressed = { part.length() > lengthBefore }) {
      lengthBefore = part.length()
      try {
        fetch(params)
      } catch (ex: HttpFailure) {
        if (ex.code != RANGE_NOT_SATISFIABLE || hasStartedOver) throw ex
        hasStartedOver = true
        part.delete()
        fetch(params)
      }
    }

    // renameTo replaces an existing file
    if (!part.renameTo(params.destFile)) throw TransferFailure(UNKNOWN_ERROR)
    return TransferOutcome.Complete(localUri = params.destUri)
  }

  private fun fetch(params: DownloadParams) {
    // Asks for the last byte again: with nothing left to ask for, the server cannot answer properly.
    // That happens if the app was ended between the last byte and the renaming.
    val resumeAt = (params.partFile.length() - 1).coerceAtLeast(0)
    val request = Request.Builder()
      .url(params.url ?: throw TransferFailure(UNKNOWN_ERROR))
      // Otherwise OkHttp asks for gzip, which hides the length
      .header("Accept-Encoding", "identity")
    if (resumeAt > 0) request.header("Range", "bytes=$resumeAt-")

    http.send(transfer, baseUrl, request) { response -> save(response, params.partFile, resumeAt) }
  }

  private fun save(response: Response, part: File, resumeAt: Long) {
    val body = response.body ?: throw IOException("Empty answer")
    // Without 206 the server ignored the range and sends the whole file
    val startAt = if (response.code == PARTIAL_CONTENT) resumeAt else 0L
    val length = body.contentLength()
    val total = when {
      response.code == PARTIAL_CONTENT -> response.header("Content-Range")?.substringAfterLast('/')?.toLongOrNull()
      length >= 0 -> length
      else -> null
    }
    // The file on the server is now shorter than what was downloaded
    if (startAt > 0 && total != null && startAt >= total) throw HttpFailure(RANGE_NOT_SATISFIABLE, null)

    val input = body.byteStream()
    val buffer = ByteArray(BUFFER_SIZE)
    var done = startAt
    openPart(part, startAt).use { output ->
      while (true) {
        val read = input.read(buffer)
        if (read == -1) break
        writePart(output, buffer, read, part)
        done += read
        if (total != null) progress.report(done, total)
      }
    }
    if (total != null && done != total) throw IOException("Got $done of $total bytes")
  }

  // A full disk is an IOException too, but must not look like a lost connection

  private fun openPart(part: File, startAt: Long): RandomAccessFile =
    try {
      RandomAccessFile(part, "rw").apply {
        setLength(startAt)
        seek(startAt)
      }
    } catch (ex: IOException) {
      throw storageFailure(part, ex)
    }

  private fun writePart(output: RandomAccessFile, buffer: ByteArray, length: Int, part: File) {
    try {
      output.write(buffer, 0, length)
    } catch (ex: IOException) {
      throw storageFailure(part, ex)
    }
  }

  private fun storageFailure(part: File, cause: IOException): TransferFailure {
    val isFull = (part.parentFile?.usableSpace ?: 0L) < MIN_FREE_BYTES
    return TransferFailure(if (isFull) "There is not enough space on this phone" else UNKNOWN_ERROR, cause)
  }

  private companion object {
    const val UPLOAD_PATH = "/api/v1/files/upload"
    const val PARTIAL_CONTENT = 206
    const val RANGE_NOT_SATISFIABLE = 416
    const val BUFFER_SIZE = 64 * 1024
    const val MIN_FREE_BYTES = 1024L * 1024
  }
}
