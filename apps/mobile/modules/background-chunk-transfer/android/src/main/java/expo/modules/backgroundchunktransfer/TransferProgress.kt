package expo.modules.backgroundchunktransfer

import android.content.Context
import android.os.SystemClock

/** Passes the progress of one transfer on: to the database, the notification and JavaScript. */
internal class TransferProgress(
  private val context: Context,
  private val row: TransferRow,
  private val showNotification: (percent: Int) -> Unit
) {
  private var lastPercent = -1
  private var lastTime = 0L

  /** Shows the file at once, before the server has answered. */
  fun start(bytesDone: Long, bytesTotal: Long?) {
    if (bytesTotal != null) {
      report(bytesDone, bytesTotal)
      return
    }
    showNotification(row.progress.toInt())
    TransferEventBus.emitTransfer(row, TransferStatus.ACTIVE, row.progress, bytesDone = bytesDone)
  }

  fun report(bytesDone: Long, bytesTotal: Long) {
    if (bytesTotal <= 0) return
    val progress = (bytesDone * 100.0 / bytesTotal).coerceIn(0.0, 100.0)
    val percent = progress.toInt()
    if (percent == lastPercent) return

    val now = SystemClock.elapsedRealtime()
    val isFirst = lastPercent == -1
    val isLast = bytesDone >= bytesTotal
    if (!isFirst && !isLast && now - lastTime < MIN_INTERVAL_MS) return

    lastPercent = percent
    lastTime = now
    SqliteProgressWriter.updateProgress(context, row.id, progress)
    showNotification(percent)
    TransferEventBus.emitTransfer(
      row,
      TransferStatus.ACTIVE,
      progress,
      bytesDone = bytesDone,
      bytesTotal = bytesTotal
    )
  }

  private companion object {
    // About three a second. Android drops notification updates above five a second
    const val MIN_INTERVAL_MS = 350L
  }
}
