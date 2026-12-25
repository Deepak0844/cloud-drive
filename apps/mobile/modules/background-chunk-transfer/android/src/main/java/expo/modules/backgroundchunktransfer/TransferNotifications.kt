package expo.modules.backgroundchunktransfer

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat

/** The notifications about transfers: silent, low importance, updated in place. */
internal class TransferNotifications(private val context: Context) {
  private val manager = context.getSystemService(NotificationManager::class.java)

  // Shown again when the service is started during a run
  @Volatile
  private var lastProgress: Notification? = null

  // ─── Progress and paused, the notification of the service ─────────────────

  /** What the service shows from its first moment on. */
  fun current(): Notification = lastProgress ?: builder(isUpload = true)
    .setContentTitle("Preparing files")
    .setOngoing(true)
    .setProgress(0, 0, true)
    .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
    .build()

  fun showProgress(row: TransferRow, percent: Int, position: TransferPosition) {
    val builder = builder(row.isUpload)
      .setContentTitle("${if (row.isUpload) "Uploading" else "Downloading"} ${row.name}")
      .setOngoing(true)
      .setCategory(NotificationCompat.CATEGORY_PROGRESS)
      .setProgress(100, percent, false)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .addAction(0, "Pause", signal(BackgroundChunkTransferService.ACTION_PAUSE_QUEUE))
      .addAction(0, "Stop", stopAction(row))
    if (position.total > 1) builder.setContentText("${position.index} of ${position.total}")
    if (!row.isPhoto) {
      // Android 16 shows it as a Live Update in the status bar; older versions ignore both
      builder.setRequestPromotedOngoing(true).setShortCriticalText("$percent%")
    }
    // Android 16 folds two notifications of an app into one line, which would hide the progress and the buttons
    if (lastProgress == null) manager.cancel(FINISHED_ID)
    val notification = builder.build()
    lastProgress = notification
    manager.notify(PROGRESS_ID, notification)
  }

  /** The run is over, so its progress must not come back with the next one. */
  fun forgetProgress() {
    lastProgress = null
  }

  fun showPaused(row: TransferRow) {
    val notification = builder(row.isUpload)
      .setContentTitle("Paused: ${row.name}")
      .setProgress(100, row.progress.toInt(), false)
      .addAction(0, "Resume", start(BackgroundChunkTransferService.ACTION_RESUME_QUEUE))
      .addAction(0, "Stop", stopAction(row))
      .build()
    manager.notify(PROGRESS_ID, notification)
  }

  /** Changes the paused notification to another file, unless the user has removed it. */
  fun updatePaused(row: TransferRow) {
    if (manager.activeNotifications.any { it.id == PROGRESS_ID }) showPaused(row)
  }

  /** The run ended with files left, for a reason that is not the fault of one file. */
  fun showWaiting(reason: String, waitingCount: Int) {
    val isOffline = reason == RunEndReason.OFFLINE
    val files = if (waitingCount == 1) "1 file is waiting" else "$waitingCount files are waiting"
    val notification = builder(isUpload = true)
      .setContentTitle(if (isOffline) "Waiting for a connection" else "Open the app to continue")
      .setContentText(files)
      .setAutoCancel(true)
      .build()
    manager.notify(PROGRESS_ID, notification)
  }

  fun cancelProgress() = manager.cancel(PROGRESS_ID)

  // ─── Results, with their own ids so that ending the service cannot remove them ──

  fun showResults(run: TransferRun) {
    val (failed, finished) = run.results.partition { it.errorMessage != null }
    showFinished(finished.map { it.row })

    val failedFiles = failed.filterNot { it.row.isPhoto }
    if (failedFiles.isNotEmpty()) {
      showFailed(failedFiles)
    } else if (run.isPhotoStorageFull) {
      val notification = builder(isUpload = true)
        .setContentTitle("Photo backup paused")
        .setContentText("Your cloud storage is full")
        .setAutoCancel(true)
        .build()
      manager.notify(FAILED_ID, notification)
    }
  }

  fun cancelFailed() = manager.cancel(FAILED_ID)

  private fun showFinished(rows: List<TransferRow>) {
    if (rows.isEmpty()) return
    val photos = rows.count { it.isPhoto }
    val lines = listOfNotNull(
      describeFiles(rows.filterNot { it.isPhoto }),
      if (photos > 0) "Backed up ${count(photos, "photo")}" else null
    )
    val notification = builder(isUpload = rows.any { it.isUpload })
      .setContentTitle(lines.first())
      .setContentText(lines.getOrNull(1))
      .setAutoCancel(true)
      .build()
    manager.notify(FINISHED_ID, notification)
  }

  private fun describeFiles(rows: List<TransferRow>): String? {
    val (uploads, downloads) = rows.partition { it.isUpload }
    return when {
      rows.isEmpty() -> null
      rows.size == 1 -> "${if (uploads.isEmpty()) "Downloaded" else "Uploaded"} ${rows.first().name}"
      downloads.isEmpty() -> "Uploaded ${count(uploads.size, "file")}"
      uploads.isEmpty() -> "Downloaded ${count(downloads.size, "file")}"
      else -> "Uploaded ${count(uploads.size, "file")}, downloaded ${count(downloads.size, "file")}"
    }
  }

  private fun showFailed(results: List<TransferResult>) {
    val first = results.first()
    val title: String
    val text: String
    if (results.size == 1) {
      title = "Could not ${if (first.row.isUpload) "upload" else "download"} ${first.row.name}"
      text = first.errorMessage.orEmpty()
    } else {
      title = "Could not transfer ${results.size} files"
      text = results.joinToString(", ") { it.row.name }
    }
    val retry = start(BackgroundChunkTransferService.ACTION_RETRY) {
      putExtra(BackgroundChunkTransferService.EXTRA_IDS, results.map { it.row.id }.toTypedArray())
    }
    val notification = builder(first.row.isUpload)
      .setContentTitle(title)
      .setContentText(text)
      .setStyle(NotificationCompat.BigTextStyle().bigText(text))
      .setAutoCancel(true)
      .addAction(0, "Retry", retry)
      .build()
    manager.notify(FAILED_ID, notification)
  }

  private fun count(number: Int, noun: String) = if (number == 1) "1 $noun" else "$number ${noun}s"

  // ─── Building blocks ──────────────────────────────────────────────────────

  private fun builder(isUpload: Boolean): NotificationCompat.Builder {
    ensureChannel()
    return NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(if (isUpload) R.drawable.ic_transfer_upload else R.drawable.ic_transfer_download)
      .setContentIntent(openApp())
      .setOnlyAlertOnce(true)
  }

  private fun ensureChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val channel = NotificationChannel(CHANNEL_ID, "Transfers", NotificationManager.IMPORTANCE_LOW).apply {
        setSound(null, null)
        enableVibration(false)
      }
      manager.createNotificationChannel(channel)
    }
  }

  private fun openApp(): PendingIntent? =
    context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
      PendingIntent.getActivity(context, 0, it, PENDING_INTENT_FLAGS)
    }

  private fun stopAction(row: TransferRow) = signal(BackgroundChunkTransferService.ACTION_CANCEL, row.id)

  /** An action that only changes the queue. */
  private fun signal(action: String, transferId: String? = null): PendingIntent {
    val intent = serviceIntent(action).putExtra(BackgroundChunkTransferService.EXTRA_ID, transferId)
    // One per file: a tap that comes too late must not stop the next one
    return PendingIntent.getService(context, (action + transferId).hashCode(), intent, PENDING_INTENT_FLAGS)
  }

  /** An action that starts a run. A tap on a notification may do that from the background. */
  private fun start(action: String, fill: Intent.() -> Unit = {}): PendingIntent {
    val intent = serviceIntent(action).apply(fill)
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      PendingIntent.getForegroundService(context, action.hashCode(), intent, PENDING_INTENT_FLAGS)
    } else {
      PendingIntent.getService(context, action.hashCode(), intent, PENDING_INTENT_FLAGS)
    }
  }

  private fun serviceIntent(action: String) =
    Intent(context, BackgroundChunkTransferService::class.java).setAction(action)

  companion object {
    const val PROGRESS_ID = 4201
    private const val FINISHED_ID = 4202
    private const val FAILED_ID = 4203
    private const val CHANNEL_ID = "transfer_progress"
    private const val PENDING_INTENT_FLAGS = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
  }
}
