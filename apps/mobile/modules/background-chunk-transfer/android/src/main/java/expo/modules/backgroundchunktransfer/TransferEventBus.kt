package expo.modules.backgroundchunktransfer

/**
 * In-process pub/sub between [TransferEngine] (has the progress data) and
 * BackgroundChunkTransferModule (can call sendEvent to reach JS). Nobody listens while JS isn't
 * running, so every change is written to SQLite before it is sent here.
 */
internal object TransferEventBus {
  const val TRANSFER_EVENT = "onTransferEvent"
  const val QUEUE_EVENT = "onQueueEvent"

  @Volatile
  var listener: ((name: String, event: Map<String, Any?>) -> Unit)? = null

  fun emitTransfer(
    row: TransferRow,
    status: String,
    progress: Double? = null,
    cloudFileId: String? = null,
    localUri: String? = null,
    errorMessage: String? = null,
    bytesDone: Long? = null,
    bytesTotal: Long? = null
  ) {
    listener?.invoke(
      TRANSFER_EVENT,
      mapOf(
        "transferId" to row.id,
        "type" to row.type,
        "status" to status,
        "progress" to progress,
        "cloudFileId" to cloudFileId,
        "localUri" to localUri,
        "errorMessage" to errorMessage,
        "bytesDone" to bytesDone?.toDouble(),
        "bytesTotal" to bytesTotal?.toDouble()
      )
    )
  }

  fun emitQueue(state: String, reason: String? = null) {
    listener?.invoke(QUEUE_EVENT, mapOf("state" to state, "reason" to reason))
  }
}
