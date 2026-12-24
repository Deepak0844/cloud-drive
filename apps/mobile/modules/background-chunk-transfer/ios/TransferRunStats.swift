import Foundation

/// What a run has done so far, for "2 of 5" and the notice at its end. Stored, because iOS may end the app in
/// the middle of a run and start it again for the next event.
struct TransferRunStats: Codable {
  struct Failure: Codable {
    let id: String
    let name: String
    let isUpload: Bool
    let reason: String
  }

  private static let key = "expo.modules.backgroundchunktransfer.run"

  private var uploads = 0
  private var downloads = 0
  private var photos = 0
  private var failedPhotos = 0
  private var lastName = ""
  private(set) var failures: [Failure] = []

  static func load() -> TransferRunStats {
    UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode(TransferRunStats.self, from: $0) }
      ?? TransferRunStats()
  }

  static func clear() {
    UserDefaults.standard.removeObject(forKey: key)
  }

  func finishedCount(photos isPhoto: Bool) -> Int {
    isPhoto ? photos + failedPhotos : uploads + downloads + failures.count
  }

  mutating func addComplete(_ row: TransferRow) {
    if row.isPhoto {
      photos += 1
    } else {
      uploads += row.isUpload ? 1 : 0
      downloads += row.isUpload ? 0 : 1
      lastName = row.name
    }
    save()
  }

  mutating func addFailure(_ row: TransferRow, reason: String) {
    if row.isPhoto {
      failedPhotos += 1
    } else {
      failures.append(Failure(id: row.id, name: row.name, isUpload: row.isUpload, reason: reason))
    }
    save()
  }

  /// Files that were cancelled afterwards need no notice.
  mutating func removeFailures() {
    failures = []
    save()
  }

  /// For example "Uploaded 3 files, downloaded 1 file", or nil if nothing was completed.
  var result: String? {
    if photos == 0, uploads + downloads == 1 {
      return "\(uploads == 1 ? "Uploaded" : "Downloaded") \(lastName)"
    }
    let parts = [
      uploads > 0 ? "uploaded \(Self.count(uploads, "file"))" : nil,
      downloads > 0 ? "downloaded \(Self.count(downloads, "file"))" : nil,
      photos > 0 ? "backed up \(Self.count(photos, "photo"))" : nil
    ].compactMap { $0 }
    guard !parts.isEmpty else { return nil }
    let text = parts.joined(separator: ", ")
    return text.prefix(1).uppercased() + text.dropFirst()
  }

  /// Title of the notice about files that failed, or nil if none did.
  var failureTitle: String? {
    guard let first = failures.first else { return nil }
    guard failures.count == 1 else { return "Could not transfer \(failures.count) files" }
    return "Could not \(first.isUpload ? "upload" : "download") \(first.name)"
  }

  private static func count(_ number: Int, _ noun: String) -> String {
    "\(number) \(noun)\(number == 1 ? "" : "s")"
  }

  private func save() {
    UserDefaults.standard.set(try? JSONEncoder().encode(self), forKey: Self.key)
  }
}
