import { useCallback, useEffect, useState } from "react";
import { Alert } from "react-native";
import * as Sharing from "expo-sharing";

// Db
import transfersRepository from "@db/repositories/transfersRepository";

// Lib
import backgroundTransfer from "@lib/backgroundTransfer";
import nativeTransfer from "@lib/nativeTransfer";
import { getLocalUri } from "@lib/localFiles";
import { openFile } from "@lib/openFile";

// Hooks
import { useAppStateActive } from "@hooks/useAppStateActive";

/**
 * Downloads one file and hands the copy on the phone to the gallery, the share sheet or another app. A file that is
 * already on the phone is not downloaded again.
 *
 * @param {object} file
 * @returns {{
 *   localUri: string|null,
 *   activeRow: object|null,  the unfinished download in the transfers table
 *   busyAction: null|"download"|"share"|"open",
 *   download: () => Promise<void>,
 *   share: () => Promise<void>,
 *   open: () => Promise<void>,
 *   pause: () => void,
 *   resume: () => void,
 *   stop: () => void,
 * }}
 */
export function useFileDownload(file) {
  const [activeRow, setActiveRow] = useState(null);
  const [busyAction, setBusyAction] = useState(null);

  // Native emits an event on every change of a transfer, on both platforms
  const refreshActiveRow = useCallback(async () => {
    const rows = await transfersRepository.getByStatus(["active", "queued", "paused"]);
    setActiveRow(rows.find((row) => row.fileId === file.id && row.type === "download") ?? null);
  }, [file.id]);

  useEffect(() => {
    refreshActiveRow();
    return nativeTransfer.addTransferListener(refreshActiveRow);
  }, [refreshActiveRow]);

  // Events are missed while the app is in the background
  useAppStateActive(refreshActiveRow);

  async function runWithCopy(action, failureTitle, onCopyReady) {
    setBusyAction(action);
    try {
      const uri = getLocalUri(file.id) ?? (await backgroundTransfer.download(file.id, file.downloadUrl, file.name));
      if (uri) await onCopyReady(uri); // null: the user paused or stopped the download
    } catch (ex) {
      if (ex.message === "MEDIA_LIBRARY_PERMISSION_DENIED") {
        Alert.alert(
          "Permission required",
          "Go to Settings → Privacy → Photos and grant access to save downloads to your Gallery."
        );
      } else {
        Alert.alert(failureTitle, ex.message);
      }
    } finally {
      setBusyAction(null);
    }
  }

  const download = () =>
    runWithCopy("download", "Download failed", (uri) => backgroundTransfer.saveToGallery(uri, file.mimeType));
  const share = () => runWithCopy("share", "Share failed", (uri) => Sharing.shareAsync(uri));
  const open = () => runWithCopy("open", "Could not open the file", (uri) => openFile(uri, file.mimeType, file.name));

  function resume() {
    // An action above that still waits continues by itself
    if (busyAction) nativeTransfer.resume(activeRow.id);
    else download();
  }

  return {
    localUri: getLocalUri(file.id),
    activeRow,
    busyAction,
    download,
    share,
    open,
    pause: () => nativeTransfer.pause(activeRow.id),
    resume,
    stop: () => nativeTransfer.cancel(activeRow.id),
  };
}
