package expo.modules.backgroundchunktransfer

import android.content.Context
import android.util.Log
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okio.BufferedSink
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

/** There is no session any more. The files wait until the user signs in again. */
internal class SignedOutException : RuntimeException("Signed out")

/** The server answered with an error. [serverMessage] is meant for the user. */
internal class HttpFailure(val code: Int, private val serverMessage: String?) : RuntimeException("HTTP $code") {
  val isStorageFull
    get() = code == 403 && serverMessage?.contains(Regex("quota|storage", RegexOption.IGNORE_CASE)) == true

  val userMessage
    get() = when {
      isStorageFull -> "Your storage is full"
      serverMessage.isNullOrBlank() -> "Server error ($code)"
      else -> serverMessage
    }
}

/** Requests for a transfer: signed in, repeated when the connection is bad, and stoppable. */
internal class TransferHttp(private val context: Context) {
  private val client = OkHttpClient.Builder()
    .connectTimeout(30, TimeUnit.SECONDS)
    .readTimeout(60, TimeUnit.SECONDS)
    .writeTimeout(60, TimeUnit.SECONDS)
    .build()

  // Cannot be stopped, because the answer holds the only copy of the next refresh token
  private val refreshClient = client.newBuilder().callTimeout(30, TimeUnit.SECONDS).build()

  /** Sends JSON and returns the `data` object of the answer. */
  fun postJson(transfer: ActiveTransfer, baseUrl: String, path: String, json: JSONObject): JSONObject {
    val body = json.toString().toRequestBody("application/json".toMediaType())
    return withRetry(transfer) {
      send(transfer, baseUrl, Request.Builder().url("$baseUrl$path").post(body)) { response ->
        JSONObject(response.body?.string().orEmpty()).optJSONObject("data") ?: JSONObject()
      }
    }
  }

  /**
   * @throws HttpFailure for every answer that is not a success
   * @throws SignedOutException if the session is over
   */
  fun <T> send(transfer: ActiveTransfer, baseUrl: String, request: Request.Builder, read: (Response) -> T): T {
    val accessToken = readAccessToken() ?: throw SignedOutException()
    var response = execute(transfer, request, accessToken)
    if (response.code == 401) {
      response.close()
      response = execute(transfer, request, refreshAccessToken(baseUrl))
    }
    return response.use {
      if (it.code == 401) throw SignedOutException()
      if (!it.isSuccessful) throw HttpFailure(it.code, readErrorMessage(it))
      read(it)
    }
  }

  /**
   * Repeats [block] after a lost connection, a timeout or a server error.
   *
   * @param hasProgressed whether the failed attempt still moved the transfer on, so the count starts again
   */
  fun <T> withRetry(transfer: ActiveTransfer, hasProgressed: () -> Boolean = { false }, block: () -> T): T {
    var retries = 0
    while (true) {
      val failure = try {
        return block()
      } catch (ex: IOException) {
        ex
      } catch (ex: HttpFailure) {
        if (ex.code < 500) throw ex
        ex
      }
      transfer.checkStopped()
      if (hasProgressed()) retries = 0
      if (retries == RETRY_DELAYS_MS.size) throw failure
      transfer.sleep(RETRY_DELAYS_MS[retries])
      retries += 1
    }
  }

  /**
   * Cancelling a call mid-write can leave its connection broken in OkHttp's pool; reusing it later can
   * hang until readTimeout. Evict so what follows opens a fresh connection.
   */
  fun dropConnections() = client.connectionPool.evictAll()

  private fun execute(transfer: ActiveTransfer, request: Request.Builder, accessToken: String): Response =
    transfer.execute(
      client.newCall(
        request.header("Authorization", "Bearer $accessToken").header("X-Platform", "mobile").build()
      )
    )

  // A token that cannot be read is no reason to give up a file, so both count as signed out

  private fun readAccessToken(): String? = orSignedOut { SecureStoreReader.readValue(context, "access_token") }

  private fun refreshAccessToken(baseUrl: String): String =
    orSignedOut { TokenRefresher.refresh(context, refreshClient, baseUrl) }

  private fun <T> orSignedOut(block: () -> T): T =
    try {
      block()
    } catch (ex: IOException) {
      throw ex
    } catch (ex: SignedOutException) {
      throw ex
    } catch (ex: Exception) {
      Log.w(TAG, "Session not usable: ${ex.javaClass.simpleName}")
      throw SignedOutException()
    }

  private fun readErrorMessage(response: Response): String? =
    try {
      JSONObject(response.peekBody(MAX_ERROR_BYTES).string()).optString("message").ifEmpty { null }
    } catch (ex: JSONException) {
      null
    }

  private companion object {
    val RETRY_DELAYS_MS = longArrayOf(2_000, 5_000)
    const val MAX_ERROR_BYTES = 64L * 1024
  }
}

/** The first [length] bytes of a buffer. Reports what was handed to the network, not only whole chunks. */
internal class CountingBody(
  private val bytes: ByteArray,
  private val length: Int,
  private val onSent: (Int) -> Unit
) : RequestBody() {
  override fun contentType() = "application/octet-stream".toMediaType()

  override fun contentLength() = length.toLong()

  override fun writeTo(sink: BufferedSink) {
    var sent = 0
    while (sent < length) {
      val count = minOf(WRITE_SIZE, length - sent)
      sink.write(bytes, sent, count)
      sent += count
      onSent(sent)
    }
  }

  private companion object {
    const val WRITE_SIZE = 64 * 1024
  }
}
