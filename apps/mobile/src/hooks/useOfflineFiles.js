import { useCallback } from "react";
import { useDispatch } from "react-redux";
import { useLiveQuery } from "drizzle-orm/expo-sqlite";

// Db
import itemsRepository from "@db/repositories/itemsRepository";

// Lib
import backgroundTransfer from "@lib/backgroundTransfer";
import { deleteLocalFile, getLocalUri } from "@lib/localFiles";

// Store
import { ErrorActions } from "@redux-slices/errorSlice";

/** @returns {boolean} true while the user keeps this file on the phone */
export function useIsOffline(fileId) {
  const { data } = useLiveQuery(itemsRepository.getMarkedFile(fileId), [fileId]);
  return data.length > 0;
}

export function useOfflineFiles() {
  const dispatch = useDispatch();

  const getMarkedFiles = useCallback(() => itemsRepository.getMarkedFiles(), []);

  const markOffline = useCallback(
    async (file) => {
      try {
        const uri = getLocalUri(file.id) ?? (await backgroundTransfer.download(file.id, file.downloadUrl, file.name));
        if (uri) await itemsRepository.markOffline(file); // null: the user paused or stopped the download
      } catch {
        dispatch(ErrorActions.setError({ errorInfo: { message: `Failed to save "${file.name}" for offline use` } }));
      }
    },
    [dispatch]
  );

  const removeOffline = useCallback(
    async (id) => {
      try {
        deleteLocalFile(id);
        await itemsRepository.unmarkOffline(id);
      } catch {
        dispatch(ErrorActions.setError({ errorInfo: { message: "Failed to remove offline file" } }));
      }
    },
    [dispatch]
  );

  return { getMarkedFiles, markOffline, removeOffline };
}
