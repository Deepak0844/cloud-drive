import Foundation

/// The short requests around a transfer: start an upload, finish it, renew the sign-in. They run in an
/// ordinary session, because the answer of a background session may only arrive the next time iOS wakes the
/// app. Every method is called on `queue`, and every completion runs on it.
final class TransferHttp {
  /// A request that can be stopped. Its completion does not run after that.
  final class Call {
    fileprivate let path: String
    fileprivate let body: [String: Any]
    fileprivate let allowsCellular: Bool
    fileprivate let isRepeatable: Bool
    fileprivate let completion: (Result<[String: Any], TransferFailure>) -> Void
    fileprivate var task: URLSessionTask?
    fileprivate var isCancelled = false

    fileprivate init(
      path: String,
      body: [String: Any],
      allowsCellular: Bool,
      isRepeatable: Bool,
      completion: @escaping (Result<[String: Any], TransferFailure>) -> Void
    ) {
      self.path = path
      self.body = body
      self.allowsCellular = allowsCellular
      self.isRepeatable = isRepeatable
      self.completion = completion
    }

    func cancel() {
      isCancelled = true
      task?.cancel()
    }
  }

  /// The sign-in to use instead of a refused one.
  struct Renewal {
    let token: String
    // False if JavaScript had stored it, perhaps long ago: it may have expired as well, so a 401 is no final answer
    let isNew: Bool
  }

  static let retryDelays: [TimeInterval] = [2, 5]

  /// Called when a cancelled request or a renewal has ended.
  var onSettled: (() -> Void)?

  private let queue: DispatchQueue
  private let session: URLSession
  // Kept in memory, because the keychain cannot be read while the phone is locked
  private var accessToken: String?
  private var runningCalls: [ObjectIdentifier: Call] = [:]
  private var refreshWaiters: [(Result<Renewal, TransferFailure>) -> Void] = []

  init(queue: DispatchQueue) {
    self.queue = queue
    let config = URLSessionConfiguration.ephemeral
    // Combining a large file on the server takes longer than most requests
    config.timeoutIntervalForRequest = 60
    config.httpShouldSetCookies = false
    let delegateQueue = OperationQueue()
    delegateQueue.maxConcurrentOperationCount = 1
    delegateQueue.underlyingQueue = queue
    self.session = URLSession(configuration: config, delegate: nil, delegateQueue: delegateQueue)
  }

  /// False while a cancelled request or a renewal is still on its way.
  var isSettled: Bool {
    refreshWaiters.isEmpty && !runningCalls.values.contains { $0.isCancelled }
  }

  // MARK: - Sign-in

  func token() -> Result<String, TransferFailure> {
    if let accessToken { return .success(accessToken) }
    switch SecureStoreReader.read(key: "access_token") {
    case .found(let token):
      accessToken = token
      return .success(token)
    case .missing: return .failure(.signedOut)
    case .locked: return .failure(.locked)
    }
  }

  /// Another user may have signed in since the last run.
  func reloadToken() {
    switch SecureStoreReader.read(key: "access_token") {
    case .found(let token): accessToken = token
    case .missing: accessToken = nil
    case .locked: break
    }
  }

  func forgetToken() {
    accessToken = nil
  }

  /// Gets a token to use instead of `rejected`, which the server answered with 401.
  func renewToken(rejected: String?, completion: @escaping (Result<Renewal, TransferFailure>) -> Void) {
    // JavaScript renews the sign-in as well
    if case .found(let stored) = SecureStoreReader.read(key: "access_token"), stored != rejected {
      accessToken = stored
      return completion(.success(Renewal(token: stored, isNew: false)))
    }
    refreshWaiters.append(completion)
    if refreshWaiters.count == 1 {
      refresh(attempt: 0)
    }
  }

  private func refresh(attempt: Int) {
    guard let baseUrl = TransferQueue.baseUrl else {
      return endRefresh(.failure(.local(TransferFailure.unknownReason)))
    }
    TokenRefresher.refresh(session: session, baseUrl: baseUrl) { [weak self] result in
      guard let self else { return }
      if case .failure(.offline) = result, attempt < Self.retryDelays.count {
        self.queue.asyncAfter(deadline: .now() + Self.retryDelays[attempt]) { self.refresh(attempt: attempt + 1) }
        return
      }
      self.endRefresh(result)
    }
  }

  private func endRefresh(_ result: Result<String, TransferFailure>) {
    accessToken = try? result.get()
    let waiters = refreshWaiters
    refreshWaiters = []
    let renewal = result.map { Renewal(token: $0, isNew: true) }
    waiters.forEach { $0(renewal) }
    onSettled?()
  }

  // MARK: - Requests

  /// Sends JSON and returns the `data` part of the answer. Gets one new sign-in at most, and tries again after 2
  /// and 5 seconds without a connection or if the server fails.
  ///
  /// - Parameter isRepeatable: false if an answer 500 means that sending the same again cannot work.
  func post(
    _ path: String,
    body: [String: Any],
    allowsCellular: Bool,
    isRepeatable: Bool = true,
    completion: @escaping (Result<[String: Any], TransferFailure>) -> Void
  ) -> Call {
    let call = Call(
      path: path, body: body, allowsCellular: allowsCellular, isRepeatable: isRepeatable, completion: completion
    )
    // Never before the caller has stored the call
    queue.async { self.send(call, attempt: 0, hasRenewed: false) }
    return call
  }

  private func send(_ call: Call, attempt: Int, hasRenewed: Bool) {
    guard !call.isCancelled else { return }
    let token: String
    switch self.token() {
    case .success(let value): token = value
    case .failure(let failure): return call.completion(.failure(failure))
    }
    guard let baseUrl = TransferQueue.baseUrl, let url = URL(string: baseUrl + call.path),
          let body = try? JSONSerialization.data(withJSONObject: call.body) else {
      return call.completion(.failure(.local(TransferFailure.unknownReason)))
    }

    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.allowsCellularAccess = call.allowsCellular
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = body

    let task = session.dataTask(with: request) { [weak self] data, response, _ in
      guard let self else { return }
      self.runningCalls[ObjectIdentifier(call)] = nil
      if call.isCancelled {
        self.onSettled?()
        return
      }
      self.handle(
        call, token: token, attempt: attempt, hasRenewed: hasRenewed,
        status: (response as? HTTPURLResponse)?.statusCode, data: data
      )
    }
    call.task = task
    runningCalls[ObjectIdentifier(call)] = call
    task.resume()
  }

  private func handle(_ call: Call, token: String, attempt: Int, hasRenewed: Bool, status: Int?, data: Data?) {
    guard let status else {
      return retry(call, attempt: attempt, hasRenewed: hasRenewed, failure: .offline)
    }
    switch status {
    case 200...299:
      let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
      call.completion(.success(json?["data"] as? [String: Any] ?? [:]))
    case 401 where hasRenewed:
      call.completion(.failure(.signedOut))
    case 401:
      renewToken(rejected: token) { [weak self] result in
        guard !call.isCancelled else { return }
        switch result {
        case .success(let renewal): self?.send(call, attempt: attempt, hasRenewed: renewal.isNew)
        case .failure(let failure): call.completion(.failure(failure))
        }
      }
    case 500 where !call.isRepeatable:
      call.completion(.failure(.from(status: status, body: data)))
    case 500...:
      retry(call, attempt: attempt, hasRenewed: hasRenewed, failure: .from(status: status, body: data))
    default:
      call.completion(.failure(.from(status: status, body: data)))
    }
  }

  private func retry(_ call: Call, attempt: Int, hasRenewed: Bool, failure: TransferFailure) {
    guard attempt < Self.retryDelays.count else {
      return call.completion(.failure(failure))
    }
    queue.asyncAfter(deadline: .now() + Self.retryDelays[attempt]) { [weak self] in
      self?.send(call, attempt: attempt + 1, hasRenewed: hasRenewed)
    }
  }
}
