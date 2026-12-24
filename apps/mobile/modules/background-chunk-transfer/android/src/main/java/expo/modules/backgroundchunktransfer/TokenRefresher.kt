package expo.modules.backgroundchunktransfer

import android.content.Context
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException

/**
 * Mirrors authSession.js's silent-refresh contract exactly: POST /api/v1/auth/refresh with
 * X-Refresh-Token header, response {data: {accessToken, refreshToken}}, both tokens persisted
 * back to the same SecureStore entries JS reads from.
 */
internal object TokenRefresher {
  /**
   * @throws SignedOutException if there is no session, or the server turned it down
   * @throws IOException if the server could not answer, which says nothing about the session
   */
  fun refresh(context: Context, httpClient: OkHttpClient, baseUrl: String): String {
    val refreshToken = SecureStoreReader.readValue(context, "refresh_token") ?: throw SignedOutException()

    val request = Request.Builder()
      .url("$baseUrl/api/v1/auth/refresh")
      .addHeader("X-Platform", "mobile")
      .addHeader("X-Refresh-Token", refreshToken)
      .post("".toRequestBody(null))
      .build()

    httpClient.newCall(request).execute().use { response ->
      if (response.code == 401 || response.code == 403) {
        throw SignedOutException()
      }
      if (!response.isSuccessful) {
        throw IOException("Token refresh failed: HTTP ${response.code}")
      }
      val data = try {
        JSONObject(response.body?.string().orEmpty()).getJSONObject("data")
      } catch (ex: JSONException) {
        throw IOException("Token refresh failed: unreadable answer")
      }
      val newAccessToken = data.optString("accessToken")
      val newRefreshToken = data.optString("refreshToken")
      if (newAccessToken.isEmpty() || newRefreshToken.isEmpty()) {
        throw IOException("Token refresh failed: answer without tokens")
      }

      SecureStoreWriter.writeValue(context, "access_token", newAccessToken)
      SecureStoreWriter.writeValue(context, "refresh_token", newRefreshToken)

      return newAccessToken
    }
  }
}
