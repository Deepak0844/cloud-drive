import { requireNativeModule } from "expo-modules-core";

// Config
import Config from "@config";

const nativeModule = requireNativeModule("BackgroundChunkTransfer");

// The native queue also runs while JavaScript does not, so it keeps the address itself
nativeModule.configure({ baseUrl: Config.API_SERVICE_URL });

/** Starts the queue unless the user paused it. Safe to call at any time. */
function runQueue() {
  return nativeModule.runQueue();
}

/** Ends a pause of the whole queue and starts it. */
function resumeQueue() {
  return nativeModule.resumeQueue();
}

/** @returns {boolean} true after Pause on the notification or the Live Activity */
function isQueuePaused() {
  return nativeModule.isQueuePaused();
}

/** Pauses one file; the queue goes on with the next one. */
function pause(transferId) {
  return nativeModule.pause(transferId);
}

/** Puts a paused or failed transfer back into the queue. */
function resume(transferId) {
  return nativeModule.resume(transferId);
}

function cancel(transferId) {
  return nativeModule.cancel(transferId);
}

/**
 * Cancels everything that is not finished. Resolves once no request is running any more.
 *
 * @param {{ includePhotos: boolean }} options
 */
function cancelAll({ includePhotos }) {
  return nativeModule.cancelAll(includePhotos);
}

/** @returns {Promise<string|null>} the transfer that is running natively, if any */
function getActiveTransferId() {
  return nativeModule.getActiveTransferId();
}

function _listen(eventName, callback) {
  const subscription = nativeModule.addListener(eventName, callback);
  return () => subscription.remove();
}

/**
 * `status` is the new status of the row in the transfers table. While a file is transferred, events with
 * status "active" report its progress.
 *
 * @param {(event: {transferId: string, type: string, status: string, progress: number|null, cloudFileId: string|null,
 *   localUri: string|null, errorMessage: string|null, bytesDone: number|null, bytesTotal: number|null}) => void} callback
 * @returns {() => void} unsubscribe
 */
function addTransferListener(callback) {
  return _listen("onTransferEvent", callback);
}

/**
 * @param {(event: {state: "running"|"paused"|"idle",
 *   reason: null|"offline"|"signed-out"|"storage-full"|"timeout"}) => void} callback
 * @returns {() => void} unsubscribe
 */
function addQueueListener(callback) {
  return _listen("onQueueEvent", callback);
}

const nativeTransfer = {
  runQueue,
  resumeQueue,
  isQueuePaused,
  pause,
  resume,
  cancel,
  cancelAll,
  getActiveTransferId,
  addTransferListener,
  addQueueListener,
};

export default nativeTransfer;
