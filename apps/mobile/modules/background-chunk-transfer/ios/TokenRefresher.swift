import Foundation

/// Mirrors customBaseQuery.js's silent-refresh contract exactly (see the Android
/// TokenRefresher.kt for the same contract): POST /api/v1/auth/refresh with X-Refresh-Token
/// header, response {data: {accessToken, refreshToken}}, both tokens persisted back to the
/// same Keychain entries JS reads from.
enum TokenRefresher {
  /// Calls `completion` on the delegate queue of `session`.
  static func refresh(
    session: URLSession, baseUrl: String, completion: @escaping (Result<String, TransferFailure>) -> Void
  ) {
    let refreshToken: String
    switch SecureStoreReader.read(key: "refresh_token") {
    case .found(let token): refreshToken = token
    case .missing: return completion(.failure(.signedOut))
    case .locked: return completion(.failure(.locked))
    }
    guard let url = URL(string: "\(baseUrl)/api/v1/auth/refresh") else {
      return completion(.failure(.local(TransferFailure.unknownReason)))
    }

    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("mobile", forHTTPHeaderField: "X-Platform")
    request.setValue(refreshToken, forHTTPHeaderField: "X-Refresh-Token")

    session.dataTask(with: request) { data, response, _ in
      let status = (response as? HTTPURLResponse)?.statusCode
      if status == 401 || status == 403 {
        return completion(.failure(.signedOut))
      }
      guard let status, (200...299).contains(status), let data,
            let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
            let payload = json["data"] as? [String: Any],
            let newAccessToken = payload["accessToken"] as? String,
            let newRefreshToken = payload["refreshToken"] as? String else {
        return completion(.failure(.offline))
      }

      // Meanwhile the user may have signed out, or JavaScript may have stored newer tokens
      switch SecureStoreReader.read(key: "refresh_token") {
      case .missing:
        return completion(.failure(.signedOut))
      case .found(let current) where current != refreshToken:
        guard case .found(let token) = SecureStoreReader.read(key: "access_token") else {
          return completion(.failure(.signedOut))
        }
        return completion(.success(token))
      default:
        SecureStoreWriter.writeValue(key: "access_token", value: newAccessToken)
        SecureStoreWriter.writeValue(key: "refresh_token", value: newRefreshToken)
        completion(.success(newAccessToken))
      }
    }.resume()
  }
}
