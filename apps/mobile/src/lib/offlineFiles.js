// Db
import itemsRepository from "@db/repositories/itemsRepository";
import transfersRepository from "@db/repositories/transfersRepository";

// Lib
import { getLocalUri } from "@lib/localFiles";
import nativeTransfer from "@lib/nativeTransfer";

async function _handleTransferEvent({ transferId, type, status }) {
  if (type !== "download" || !["complete", "cancelled"].includes(status)) return;
  const [row] = await transfersRepository.getById(transferId);
  if (!row) return;
  if (status === "complete") await itemsRepository.keepWanted(row.fileId);
  else await itemsRepository.dropWanted(row.fileId);
}

/** Marks files whose download finished while JavaScript was not running. */
async function keepFinished() {
  const wanted = await itemsRepository.getWantedFiles();
  await Promise.all(wanted.filter(getLocalUri).map(({ id }) => itemsRepository.keepWanted(id)));
}

nativeTransfer.addTransferListener((event) => {
  _handleTransferEvent(event).catch(() => {}); // keepFinished repeats what failed here
});

const offlineFiles = { keepFinished };

export default offlineFiles;
