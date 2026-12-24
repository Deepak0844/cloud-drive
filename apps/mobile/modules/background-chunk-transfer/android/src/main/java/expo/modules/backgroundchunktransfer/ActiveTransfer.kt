package expo.modules.backgroundchunktransfer

import kotlinx.coroutines.CompletableDeferred
import okhttp3.Call
import okhttp3.Response
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** The worker found out that pause or cancel was requested. */
internal class StoppedException : RuntimeException("Transfer stopped")

/**
 * The transfer that is running, and the only way to stop it. Whoever stops it only leaves the wanted
 * status here; the worker writes it when it has really stopped, so the two never overwrite each other.
 */
internal class ActiveTransfer(val row: TransferRow) {
  /** Completes when the network call has ended and the new status is in the database. */
  val ended = CompletableDeferred<Unit>()

  @Volatile
  var stopStatus: String? = null
    private set

  private val stopSignal = CountDownLatch(1)

  @Volatile
  private var call: Call? = null

  // Cancelling a finalize request on the phone does not undo it on the server, so a pause is ignored
  // while it runs (mirrors iOS). Cancel is a terminal discard and still works.
  private var isFinalizing = false

  /** @return false if the request was ignored, because the file is being finalized */
  @Synchronized
  fun stop(status: String, evenWhileFinalizing: Boolean = false): Boolean {
    if (isFinalizing && !evenWhileFinalizing) return false
    if (stopStatus != TransferStatus.CANCELLED) stopStatus = status
    stopSignal.countDown()
    // OkHttp's blocking execute() cannot be interrupted by cancelling a coroutine
    call?.cancel()
    return true
  }

  fun checkStopped() {
    if (stopSignal.count == 0L) throw StoppedException()
  }

  fun sleep(millis: Long) {
    if (stopSignal.await(millis, TimeUnit.MILLISECONDS)) throw StoppedException()
  }

  fun execute(newCall: Call): Response {
    // In this order a stop() at the same moment is noticed either by itself or by the check
    call = newCall
    checkStopped()
    return newCall.execute()
  }

  fun <T> finalizing(block: () -> T): T {
    synchronized(this) {
      checkStopped()
      isFinalizing = true
    }
    try {
      return block()
    } finally {
      synchronized(this) { isFinalizing = false }
    }
  }
}
