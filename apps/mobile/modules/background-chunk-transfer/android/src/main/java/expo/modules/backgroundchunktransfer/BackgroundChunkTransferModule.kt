package expo.modules.backgroundchunktransfer

import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class BackgroundChunkTransferModule : Module() {
  private val engine: TransferEngine
    get() = TransferEngine.get(appContext.reactContext ?: throw Exceptions.ReactContextLost())

  override fun definition() = ModuleDefinition {
    Name("BackgroundChunkTransfer")

    Events(TransferEventBus.TRANSFER_EVENT, TransferEventBus.QUEUE_EVENT)

    OnCreate {
      TransferEventBus.listener = { name, event -> sendEvent(name, event) }
    }

    OnDestroy {
      TransferEventBus.listener = null
    }

    Function("configure") { options: Map<String, String> ->
      engine.queue.baseUrl = options["baseUrl"]
    }

    Function("isQueuePaused") {
      engine.queue.isPaused
    }

    AsyncFunction("getActiveTransferId") Coroutine { ->
      withContext(Dispatchers.IO) { engine.getActiveTransferId() }
    }

    AsyncFunction("runQueue") Coroutine { ->
      withContext(Dispatchers.IO) { engine.runQueue() }
    }

    AsyncFunction("pauseQueue") Coroutine { ->
      withContext(Dispatchers.IO) { engine.pauseQueue() }
    }

    AsyncFunction("resumeQueue") Coroutine { ->
      withContext(Dispatchers.IO) { engine.resumeQueue() }
    }

    AsyncFunction("pause") Coroutine { transferId: String ->
      withContext(Dispatchers.IO) { engine.pause(transferId) }
    }

    AsyncFunction("resume") Coroutine { transferId: String ->
      withContext(Dispatchers.IO) { engine.resume(transferId) }
    }

    AsyncFunction("cancel") Coroutine { transferId: String ->
      withContext(Dispatchers.IO) { engine.cancel(transferId) }
    }

    AsyncFunction("cancelAll") Coroutine { includePhotos: Boolean ->
      withContext(Dispatchers.IO) { engine.cancelAll(includePhotos) }
    }
  }
}
