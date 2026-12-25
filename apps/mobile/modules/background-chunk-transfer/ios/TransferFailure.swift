import Foundation

/// Why a transfer or a request of it ended early.
enum TransferFailure: Error {
  /// No connection, or no answer in time. The file waits in the queue.
  case offline
  /// The server no longer accepts this sign-in. The file waits for the same user to sign in again.
  case signedOut
  /// The sign-in cannot be read before the user unlocks the phone.
  case locked
  case server(status: Int, message: String)
  case local(String)

  static let unknownReason = "Something went wrong"

  /// Text for the user.
  var reason: String {
    switch self {
    case .server(_, let message), .local(let message): return message
    case .offline: return "No connection"
    case .signedOut, .locked: return "Sign in to continue"
    }
  }

  var isMissing: Bool {
    if case .server(404, _) = self { return true }
    return false
  }

  /// Reads the message of the server's JSON body.
  static func from(status: Int, body: Data?) -> TransferFailure {
    let json = body.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
    let message = json?["message"] as? String ?? ""
    return .server(status: status, message: message.isEmpty ? "Server error (\(status))" : message)
  }

  static func from(_ error: Error) -> TransferFailure {
    let connectionErrors: Set<Int> = [
      NSURLErrorTimedOut, NSURLErrorCannotFindHost, NSURLErrorCannotConnectToHost, NSURLErrorNetworkConnectionLost,
      NSURLErrorDNSLookupFailed, NSURLErrorNotConnectedToInternet, NSURLErrorDataNotAllowed,
      NSURLErrorInternationalRoamingOff, NSURLErrorCallIsActive, NSURLErrorSecureConnectionFailed,
      NSURLErrorBackgroundSessionWasDisconnected
    ]
    let error = error as NSError
    let isConnection = error.domain == NSURLErrorDomain && connectionErrors.contains(error.code)
    return isConnection ? .offline : .local(unknownReason)
  }
}
