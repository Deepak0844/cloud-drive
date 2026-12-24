import Foundation

/// What iOS needs to continue a paused download, in one file per transfer so that it survives a restart of the
/// app. Used only on the engine's queue.
final class TransferResumeData {
  // iOS hands the data over some time after the download was stopped
  private var waiters: [String: [() -> Void]] = [:]

  private let directory: URL = {
    let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    let directory = base.appendingPathComponent("transfer-resume", isDirectory: true)
    try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    return directory
  }()

  func expect(id: String) {
    waiters[id] = waiters[id] ?? []
  }

  /// Ends the wait started by `expect`. Without data the download starts over. Does nothing if the transfer was
  /// cancelled in the meantime.
  func deliver(_ data: Data?, id: String) {
    guard let actions = waiters.removeValue(forKey: id) else { return }
    if let data {
      save(data, id: id)
    }
    actions.forEach { $0() }
  }

  func save(_ data: Data, id: String) {
    try? data.write(to: fileUrl(id), options: .atomic)
  }

  /// Hands over the data and removes it, because it can be used only once.
  func take(id: String, completion: @escaping (Data?) -> Void) {
    if waiters[id] != nil {
      waiters[id]?.append { [weak self] in self?.take(id: id, completion: completion) }
      return
    }
    let data = try? Data(contentsOf: fileUrl(id))
    remove(id: id)
    completion(data.flatMap { Self.isUsable($0) ? $0 : nil })
  }

  func remove(id: String) {
    waiters[id] = nil
    try? FileManager.default.removeItem(at: fileUrl(id))
  }

  /// URLSession crashes on anything but a property list with a dictionary.
  private static func isUsable(_ data: Data) -> Bool {
    (try? PropertyListSerialization.propertyList(from: data, format: nil)) is [String: Any]
  }

  private func fileUrl(_ id: String) -> URL {
    directory.appendingPathComponent("\(id).resume")
  }
}
