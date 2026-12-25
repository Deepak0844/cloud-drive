package expo.modules.backgroundchunktransfer

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.annotation.RequiresApi
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Keeps the process alive while the queue runs. The fields below belong to the main thread: start
 * requests arrive there, and the decision to stop is made there without suspending, so a file added
 * just as a run ends is either seen by that run or starts a new one.
 */
class BackgroundChunkTransferService : Service() {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
  private val engine by lazy { TransferEngine.get(this) }

  private var run: TransferRun? = null
  private var isRunRequested = false
  private val preparations = mutableListOf<() -> Unit>()
  private var runningActions = 0
  private var lastStartId = 0

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    instance = this
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    lastStartId = startId
    when (intent?.action) {
      ACTION_PAUSE_QUEUE -> {
        runAction { engine.pauseQueue() }
        return START_NOT_STICKY
      }
      ACTION_CANCEL -> {
        val transferId = intent.getStringExtra(EXTRA_ID)
        runAction {
          if (transferId != null) engine.cancel(transferId)
          // Stop on the paused notification: nothing else would remove it
          if (!engine.isRunning) engine.notifications.cancelProgress()
        }
        return START_NOT_STICKY
      }
    }

    // Everything else came through startForegroundService, which ends the app if startForeground does
    // not follow within seconds, also while a run is active
    if (!enterForeground()) {
      stopIfIdle()
      return START_NOT_STICKY
    }
    when (intent?.action) {
      ACTION_RESUME_QUEUE -> preparations += { engine.unpause() }
      ACTION_RETRY -> {
        val ids = intent.getStringArrayExtra(EXTRA_IDS).orEmpty().toList()
        preparations += {
          engine.requeue(ids)
          engine.unpause()
        }
      }
    }
    startRun()
    // If the process is killed, Android starts the service again and the queue goes on without JS
    return START_REDELIVER_INTENT
  }

  /** Android 15 and later allow such a service 6 hours a day, and end the app if it does not stop now. */
  @RequiresApi(Build.VERSION_CODES.VANILLA_ICE_CREAM)
  override fun onTimeout(startId: Int, fgsType: Int) {
    isRunRequested = false
    halt()
    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    if (run == null) stopIfIdle()
  }

  override fun onDestroy() {
    // Still running only if Android destroyed the service by itself
    halt()
    engine.isRunning = false
    instance = null
    scope.cancel()
    super.onDestroy()
  }

  private fun enterForeground(): Boolean =
    try {
      ServiceCompat.startForeground(
        this,
        TransferNotifications.PROGRESS_ID,
        engine.notifications.current(),
        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
      )
      true
    } catch (ex: IllegalStateException) {
      // ForegroundServiceStartNotAllowedException: restarted in the background, or the daily time is used up
      Log.w(TAG, "Foreground service refused, files stay queued", ex)
      false
    }

  private fun startRun() {
    isRunRequested = true
    if (run != null) return
    val newRun = TransferRun()
    run = newRun
    engine.isRunning = true
    scope.launch {
      while (isRunRequested) {
        isRunRequested = false
        newRun.isHalted = false
        val prepare = preparations.toList()
        preparations.clear()
        withContext(Dispatchers.IO) {
          prepare.forEach { it() }
          if (!engine.queue.isPaused) TransferEventBus.emitQueue(TransferEngine.STATE_RUNNING)
          engine.drain(newRun)
        }
      }
      // No suspending from here on, see the comment at the top
      endRun(newRun)
    }
  }

  private fun endRun(endedRun: TransferRun) {
    run = null
    engine.isRunning = false
    val notifications = engine.notifications
    notifications.forgetProgress()

    val nextRow = endedRun.nextRow
    val endReason = endedRun.endReason
    // With nothing left to pause, a pause would hold up later photo backups unnoticed
    if (nextRow == null) engine.queue.isPaused = false
    val isPaused = engine.queue.isPaused
    val isWaiting = endReason == RunEndReason.OFFLINE || endReason == RunEndReason.TIMEOUT
    if (nextRow != null && (isPaused || isWaiting)) {
      // Detached, because the notification has to outlive the service
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_DETACH)
      if (isPaused) {
        notifications.showPaused(nextRow)
      } else {
        notifications.showWaiting(endReason.orEmpty(), endedRun.waitingCount)
      }
    } else {
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
    }
    notifications.showResults(endedRun)
    if (!isPaused) TransferEventBus.emitQueue(TransferEngine.STATE_IDLE, endReason)
    stopIfIdle()
  }

  private fun halt() {
    val current = run ?: return
    current.isHalted = true
    // Not in scope, which onDestroy cancels
    CoroutineScope(Dispatchers.IO).launch { engine.haltActive() }
  }

  /** Runs a button of the notification that needs no foreground service. */
  private fun runAction(action: suspend () -> Unit) {
    runningActions += 1
    scope.launch {
      withContext(Dispatchers.IO) { action() }
      runningActions -= 1
      stopIfIdle()
    }
  }

  /** Does nothing if another start is on its way: its id is newer than [lastStartId]. */
  private fun stopIfIdle() {
    if (run == null && runningActions == 0) stopSelfResult(lastStartId)
  }

  companion object {
    const val ACTION_RUN_QUEUE = "expo.modules.backgroundchunktransfer.action.RUN_QUEUE"
    const val ACTION_PAUSE_QUEUE = "expo.modules.backgroundchunktransfer.action.PAUSE_QUEUE"
    const val ACTION_RESUME_QUEUE = "expo.modules.backgroundchunktransfer.action.RESUME_QUEUE"
    const val ACTION_CANCEL = "expo.modules.backgroundchunktransfer.action.CANCEL"
    const val ACTION_RETRY = "expo.modules.backgroundchunktransfer.action.RETRY"
    const val EXTRA_ID = "transferId"
    const val EXTRA_IDS = "transferIds"

    private var instance: BackgroundChunkTransferService? = null

    /**
     * Main thread only. An active run is told directly, because Android may refuse a start while the
     * app is in the background.
     */
    fun requestRun(context: Context) {
      val service = instance
      if (service?.run?.isHalted == false) {
        service.isRunRequested = true
        return
      }
      val intent = Intent(context, BackgroundChunkTransferService::class.java).setAction(ACTION_RUN_QUEUE)
      try {
        ContextCompat.startForegroundService(context, intent)
      } catch (ex: IllegalStateException) {
        Log.w(TAG, "Service start refused in the background, files stay queued", ex)
      }
    }
  }
}
