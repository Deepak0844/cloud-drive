import * as SecureStore from "expo-secure-store";

// Db
import transfersRepository from "@db/repositories/transfersRepository";
import photoBackupsRepository from "@db/repositories/photoBackupsRepository";

// Lib
import nativeTransfer from "@lib/nativeTransfer";
import pendingUploads from "@lib/pendingUploads";

const OWNER_KEY = "transfer_queue_owner";

async function _emptyQueue() {
  await nativeTransfer.cancelAll({ includePhotos: true });
  await transfersRepository.clearAll();
  // Without its list, the photo backup of the next user starts from the beginning
  await photoBackupsRepository.clearAll();
  await pendingUploads.removeAll();
}

/**
 * Call before the tokens of a user are stored: files another user left in the queue must never be uploaded to this
 * account. The same user keeps them, for example after an expired session.
 *
 * @param {string} userId
 */
export async function claimQueue(userId) {
  const owner = await SecureStore.getItemAsync(OWNER_KEY);
  if (owner === userId) return;
  if (owner) await _emptyQueue();
  await SecureStore.setItemAsync(OWNER_KEY, userId);
}

/** Call on sign-out. */
export async function releaseQueue() {
  await _emptyQueue();
  await SecureStore.deleteItemAsync(OWNER_KEY);
}
