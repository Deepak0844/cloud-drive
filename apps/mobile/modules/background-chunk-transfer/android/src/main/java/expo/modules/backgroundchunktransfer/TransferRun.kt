package expo.modules.backgroundchunktransfer

/** Why a run ended with files left. The values are the `reason` of onQueueEvent. */
internal object RunEndReason {
  const val OFFLINE = "offline"
  const val SIGNED_OUT = "signed-out"
  const val STORAGE_FULL = "storage-full"
  const val TIMEOUT = "timeout"
}

internal class TransferResult(val row: TransferRow, val errorMessage: String?)

/** "2 of 5" */
internal class TransferPosition(val index: Int, val total: Int)

/** From the start of the service until the queue is empty, paused or cannot go on. */
internal class TransferRun {
  /** Set on the main thread when Android ends the service. No further row is taken then. */
  @Volatile
  var isHalted = false

  var isPhotoStorageFull = false

  // Set at the end, for the notices
  var endReason: String? = null
  var nextRow: TransferRow? = null
  var waitingCount = 0

  // By id, so a file that failed and then worked counts once
  private val resultsById = LinkedHashMap<String, TransferResult>()
  val results get() = resultsById.values.toList()

  fun addResult(row: TransferRow, errorMessage: String?) {
    resultsById[row.id] = TransferResult(row, errorMessage)
  }

  /** @param waiting number of rows of the same kind that come after this one */
  fun positionOf(row: TransferRow, waiting: Int): TransferPosition {
    val finished = resultsById.values.count { it.row.isPhoto == row.isPhoto && it.row.id != row.id }
    return TransferPosition(index = finished + 1, total = finished + 1 + waiting)
  }
}
