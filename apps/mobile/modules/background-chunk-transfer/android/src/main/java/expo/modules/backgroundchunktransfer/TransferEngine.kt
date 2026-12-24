package expo.modules.backgroundchunktransfer

import android.annotation.SuppressLint
import android.content.Context
import android.os.SystemClock
import android.util.Log
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * Runs the queue and changes it, for the service, the notification and JavaScript alike. The service
 * only keeps the process alive while [drain] runs; everything else also works without it.
 *
 * All functions block on the database or suspend, so none may be called on the main thread.
 */
internal class TransferEngine private constructor(private val context: Context) {
  val queue = TransferQueue(context)
  val notifications = TransferNotifications(context)
  private val http = TransferHttp(context)

  // Held while a row is claimed and while its next status is written. So a row is never "active" in the
  // database without being named here, and a row changed by hand is never the running one.
  private val lock = Any()
  private var active: ActiveTransfer? = null

  // Keeps a new service instance waiting until the last file of a destroyed one has really stopped
  private val drainLock = Any()

  /** Written by the service on the main thread. */
  @Volatile
  var isRunning = false

  fun getActiveTransferId(): String? = synchronized(lock) { active?.row?.id }

  // ─── Changes ──────────────────────────────────────────────────────────────

  suspend fun runQueue() {
    val canRun = !queue.isPaused && queue.baseUrl != null && queue.hasQueued()
    if (canRun) withContext(Dispatchers.Main) { BackgroundChunkTransferService.requestRun(context) }
  }

  suspend fun pauseQueue() {
    val stopped = synchronized(lock) {
      queue.isPaused = true
      active?.takeIf { it.stop(TransferStatus.QUEUED) }
    }
    stopped?.ended?.await()
    // Not if it was continued while the file was stopping
    if (queue.isPaused) emitQueueState()
    settleIfIdle()
  }

  suspend fun resumeQueue() {
    if (unpause()) {
      val hasQueued = queue.hasQueued()
      if (!isRunning && !hasQueued) notifications.cancelProgress()
      // Otherwise the new run sends the event
      if (isRunning || !hasQueued) emitQueueState()
    }
    runQueue()
  }

  /** @return whether the queue was paused */
  fun unpause(): Boolean = synchronized(lock) {
    val wasPaused = queue.isPaused
    queue.isPaused = false
    wasPaused
  }

  suspend fun pause(id: String) =
    change(id, TransferStatus.PAUSED, evenWhileFinalizing = false) { queue.pause(id) }

  suspend fun cancel(id: String) =
    change(id, TransferStatus.CANCELLED, evenWhileFinalizing = true) { queue.cancel(id) }

  suspend fun resume(id: String) {
    requeue(listOf(id))
    resumeQueue()
  }

  /** Queues paused or failed files again, without starting a run. */
  fun requeue(ids: List<String>) {
    val rows = ids.mapNotNull { id -> synchronized(lock) { queue.resume(id) } }
    if (rows.isNotEmpty()) notifications.cancelFailed()
    rows.forEach { TransferEventBus.emitTransfer(it, TransferStatus.QUEUED) }
  }

  suspend fun cancelAll(includePhotos: Boolean) {
    val cancelled: List<TransferRow>
    val stopped: ActiveTransfer?
    synchronized(lock) {
      cancelled = queue.cancelAll(includePhotos, exceptId = active?.row?.id)
      stopped = active?.takeIf { includePhotos || !it.row.isPhoto }
      stopped?.stop(TransferStatus.CANCELLED, evenWhileFinalizing = true)
    }
    cancelled.forEach(::deletePartialDownload)
    announce(cancelled, TransferStatus.CANCELLED)
    stopped?.ended?.await()
    settleIfIdle()
  }

  private suspend fun change(id: String, status: String, evenWhileFinalizing: Boolean, update: () -> TransferRow?) {
    var changed: TransferRow? = null
    val stopped = synchronized(lock) {
      val current = active?.takeIf { it.row.id == id }
      if (current == null) changed = update()
      current?.takeIf { it.stop(status, evenWhileFinalizing) }
    }
    stopped?.ended?.await()
    changed?.let {
      if (status == TransferStatus.CANCELLED) deletePartialDownload(it)
      TransferEventBus.emitTransfer(it, status)
      settleIfIdle()
    }
  }

  /**
   * After a change without a run: does what a run would otherwise do at its end. A pause with nothing
   * left to pause would hold up later photo backups unnoticed, so it ends too.
   */
  private fun settleIfIdle() {
    if (isRunning) return
    val next = queue.nextWaiting()
    if (next == null) {
      notifications.cancelProgress()
      if (unpause()) emitQueueState()
    } else if (queue.isPaused) {
      notifications.updatePaused(next)
    }
  }

  // ─── Run ──────────────────────────────────────────────────────────────────

  /** Transfers one file after the other until the queue is empty, paused or cannot go on. */
  fun drain(run: TransferRun) = synchronized(drainLock) {
    run.endReason = null
    val baseUrl = queue.baseUrl
    if (baseUrl == null) {
      Log.w(TAG, "No server address, the queue cannot run")
    } else {
      synchronized(lock) { queue.requeueActive() }
      while (run.endReason == null) {
        val transfer = waitForNext(run) ?: break
        work(transfer, run, baseUrl)
      }
    }

    run.nextRow = queue.nextWaiting()
    run.waitingCount = queue.countWaiting()
    if (run.isHalted && run.nextRow != null) run.endReason = RunEndReason.TIMEOUT
  }

  /** Stops the running file because the service has to end. [TransferRun.isHalted] must be set before. */
  fun haltActive() {
    synchronized(lock) { active?.stop(TransferStatus.QUEUED, evenWhileFinalizing = true) }
  }

  /** The next file. Waits for one if JavaScript is still copying files the user chose. */
  private fun waitForNext(run: TransferRun): ActiveTransfer? {
    val deadline = SystemClock.elapsedRealtime() + PENDING_WAIT_MS
    while (true) {
      claimNext(run)?.let { return it }
      val mayWait = !run.isHalted && !queue.isPaused && SystemClock.elapsedRealtime() < deadline
      if (!mayWait || !queue.hasPendingUploads()) return null
      Thread.sleep(PENDING_POLL_MS)
    }
  }

  private fun claimNext(run: TransferRun): ActiveTransfer? {
    val released: List<TransferRow>
    val transfer = synchronized(lock) {
      if (run.isHalted || queue.isPaused) return null
      val claim = queue.claimNext()
      released = claim.released
      claim.row?.let { ActiveTransfer(it) }.also { active = it }
    }
    announce(released, TransferStatus.PENDING)
    return transfer
  }

  private fun work(transfer: ActiveTransfer, run: TransferRun, baseUrl: String) {
    val row = transfer.row
    try {
      val progress = TransferProgress(context, row) { percent ->
        notifications.showProgress(row, percent, run.positionOf(row, queue.countWaiting(row.isPhoto)))
      }
      finish(transfer, run, TransferWorker(context, http, baseUrl, transfer, progress).run())
      if (transfer.stopStatus != null) http.dropConnections()
    } finally {
      synchronized(lock) { active = null }
      transfer.ended.complete(Unit)
    }
  }

  /** Writes the final status, then tells JavaScript. */
  private fun finish(transfer: ActiveTransfer, run: TransferRun, outcome: TransferOutcome) {
    val row = transfer.row
    val stopStatus: String?
    synchronized(lock) {
      stopStatus = transfer.stopStatus
      when {
        outcome is TransferOutcome.Complete ->
          SqliteProgressWriter.markComplete(context, row.id, outcome.cloudFileId)
        // Stopping a request can look like any failure, so what the user asked for counts
        stopStatus != null -> SqliteProgressWriter.setStatus(context, row.id, stopStatus)
        outcome is TransferOutcome.Failed ->
          SqliteProgressWriter.markFailed(context, row.id, outcome.message, row.retryCount + 1)
        outcome is TransferOutcome.PhotoStorageFull -> queue.releasePhotos()
        else -> SqliteProgressWriter.setStatus(context, row.id, TransferStatus.QUEUED)
      }
      active = null
    }

    when {
      outcome is TransferOutcome.Complete -> {
        run.addResult(row, errorMessage = null)
        TransferEventBus.emitTransfer(
          row,
          TransferStatus.COMPLETE,
          progress = 100.0,
          cloudFileId = outcome.cloudFileId,
          localUri = outcome.localUri
        )
      }
      stopStatus != null -> {
        if (stopStatus == TransferStatus.CANCELLED) deletePartialDownload(row)
        TransferEventBus.emitTransfer(row, stopStatus)
      }
      outcome is TransferOutcome.Failed -> {
        run.addResult(row, outcome.message)
        TransferEventBus.emitTransfer(row, TransferStatus.FAILED, errorMessage = outcome.message)
      }
      outcome is TransferOutcome.PhotoStorageFull -> {
        run.isPhotoStorageFull = true
        TransferEventBus.emitTransfer(row, TransferStatus.PENDING)
        TransferEventBus.emitQueue(STATE_RUNNING, RunEndReason.STORAGE_FULL)
      }
      outcome is TransferOutcome.Requeued -> {
        run.endReason = outcome.reason
        TransferEventBus.emitTransfer(row, TransferStatus.QUEUED)
      }
    }
  }

  // ─── Helpers ──────────────────────────────────────────────────────────────

  /** One event for each file the user chose, and one for all photos together: there may be thousands. */
  private fun announce(rows: List<TransferRow>, status: String) {
    rows.filterNot { it.isPhoto }.forEach { TransferEventBus.emitTransfer(it, status) }
    if (rows.any { it.isPhoto }) emitQueueState()
  }

  private fun emitQueueState() {
    val state = when {
      queue.isPaused -> STATE_PAUSED
      isRunning -> STATE_RUNNING
      else -> STATE_IDLE
    }
    TransferEventBus.emitQueue(state)
  }

  private fun deletePartialDownload(row: TransferRow) {
    if (!row.isUpload && row.dest != null) DownloadParams(row).partFile.delete()
  }

  companion object {
    const val STATE_RUNNING = "running"
    const val STATE_PAUSED = "paused"
    const val STATE_IDLE = "idle"
    private const val PENDING_WAIT_MS = 15_000L
    private const val PENDING_POLL_MS = 500L

    @SuppressLint("StaticFieldLeak") // holds the application context only
    private var instance: TransferEngine? = null

    fun get(context: Context): TransferEngine = synchronized(this) {
      instance ?: TransferEngine(context.applicationContext).also { instance = it }
    }
  }
}
