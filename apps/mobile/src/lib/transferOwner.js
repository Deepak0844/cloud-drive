import * as SecureStore from "expo-secure-store";

// Db
import itemsRepository from "@db/repositories/itemsRepository";
import transfersRepository from "@db/repositories/transfersRepository";
import photoBackupsRepository from "@db/repositories/photoBackupsRepository";

// Lib
import { deleteAllLocalFiles } from "@lib/localFiles";
import nativeTransfer from "@lib/nativeTransfer";
import pendingUploads from "@lib/pendingUploads";

const OWNER_KEY = "transfer_queue_owner";

async function _deleteQueueAndFiles() {
  await nativeTransfer.cancelAll({ includePhotos: true });
  // Photos that finished while JavaScript was not running are known only from their transfers
  await photoBackupsRepository.reconcileWithTransfers();
  await transfersRepository.clearAll();
  await pendingUploads.removeAll();
  await itemsRepository.clearAll();
  deleteAllLocalFiles();
}

/**
 * Call before the tokens of a user are stored: files another user left on this phone must never be uploaded to this
 * account or be shown to this user. The same user keeps them, for example after an expired session.
 *
 * @param {string} userId
 * @param {{ isSigningIn: boolean }} options false for a user who is already signed in: data without a stored owner,
 *   from before the app stored one, is then theirs
 * @returns {Promise<boolean>} true if the phone was emptied for a new user
 */
export async function claimPhoneData(userId, { isSigningIn }) {
  const owner = await SecureStore.getItemAsync(OWNER_KEY);
  if (owner === userId) return false;
  const isNewUser = Boolean(owner) || isSigningIn;
  if (isNewUser) {
    await _deleteQueueAndFiles();
    await photoBackupsRepository.clearAll();
  }
  await SecureStore.setItemAsync(OWNER_KEY, userId);
  return isNewUser;
}

/**
 * Call on sign-out. The owner and the list of backed-up photos stay: without them, the same user's next sign-in would
 * upload every photo again.
 */
export async function releasePhoneData() {
  await _deleteQueueAndFiles();
}
