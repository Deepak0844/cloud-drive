import ExpoModulesCore

struct TransferConfiguration: Record {
  @Field
  var baseUrl: String = ""
}

public class BackgroundChunkTransferModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BackgroundChunkTransfer")

    Events("onTransferEvent", "onQueueEvent")

    OnCreate {
      TransferEventBus.transferListener = { [weak self] event in self?.sendEvent("onTransferEvent", event) }
      TransferEventBus.queueListener = { [weak self] event in self?.sendEvent("onQueueEvent", event) }
    }

    OnDestroy {
      TransferEventBus.transferListener = nil
      TransferEventBus.queueListener = nil
    }

    Function("configure") { (configuration: TransferConfiguration) in
      TransferQueue.baseUrl = configuration.baseUrl
    }

    Function("isQueuePaused") { () -> Bool in
      TransferQueue.isPaused
    }

    AsyncFunction("getActiveTransferId") { (promise: Promise) in
      BackgroundChunkTransferManager.shared.getActiveTransferId { promise.resolve($0) }
    }

    AsyncFunction("runQueue") { (promise: Promise) in
      BackgroundChunkTransferManager.shared.runQueue { promise.resolve() }
    }

    AsyncFunction("pauseQueue") { (promise: Promise) in
      BackgroundChunkTransferManager.shared.pauseQueue { promise.resolve() }
    }

    AsyncFunction("resumeQueue") { (promise: Promise) in
      BackgroundChunkTransferManager.shared.resumeQueue { promise.resolve() }
    }

    AsyncFunction("pause") { (id: String, promise: Promise) in
      BackgroundChunkTransferManager.shared.pause(id: id) { promise.resolve() }
    }

    AsyncFunction("resume") { (id: String, promise: Promise) in
      BackgroundChunkTransferManager.shared.resume(ids: [id]) { promise.resolve() }
    }

    AsyncFunction("cancel") { (id: String, promise: Promise) in
      BackgroundChunkTransferManager.shared.cancel(id: id) { promise.resolve() }
    }

    AsyncFunction("cancelAll") { (includePhotos: Bool, promise: Promise) in
      BackgroundChunkTransferManager.shared.cancelAll(includePhotos: includePhotos) { promise.resolve() }
    }
  }
}
