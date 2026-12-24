import { useCallback, useEffect, useRef, useState } from "react";
import { useDispatch } from "react-redux";

// Services
import { fileApi } from "@services/api/fileApi";

// Utils
import UploadSessionStore from "@utils/uploadSessionStore";

/** Adds how much the server holds. Returns null if there is nothing left to continue. */
async function addProgress(session, dispatch) {
  try {
    const { totalChunks, uploadedChunks, fileId } = await dispatch(
      fileApi.endpoints.getChunkUploadStatus.initiate(session.uploadId, { forceRefetch: true, subscribe: false })
    ).unwrap();
    if (fileId || totalChunks !== session.totalChunks) return null;
    return { ...session, progress: Math.floor((uploadedChunks.length / totalChunks) * 100) };
  } catch {
    return null; // dropped by the server, or started by another account in this browser
  }
}

/**
 * Finds large uploads that were cut off when the page was refreshed or closed. The browser no longer has
 * access to their files, so the user has to choose each file again to continue.
 *
 * @returns {{ interruptedUploads: object[], forgetInterruptedUpload: (fingerprint: string) => void }}
 */
export function useInterruptedUploads() {
  const [interruptedUploads, setInterruptedUploads] = useState([]);
  const forgottenRef = useRef(new Set()); // also covers files that are added before the list is complete
  const dispatch = useDispatch();

  useEffect(() => {
    let isMounted = true;
    async function find() {
      const sessions = await UploadSessionStore.listInterruptedSessions();
      const found = await Promise.all(sessions.map((session) => addProgress(session, dispatch)));
      if (!isMounted) return;
      setInterruptedUploads(found.filter((session) => session && !forgottenRef.current.has(session.fingerprint)));
    }
    find();
    return () => {
      isMounted = false;
    };
  }, [dispatch]);

  const forgetInterruptedUpload = useCallback((fingerprint) => {
    forgottenRef.current.add(fingerprint);
    setInterruptedUploads((prev) => prev.filter((session) => session.fingerprint !== fingerprint));
  }, []);

  return { interruptedUploads, forgetInterruptedUpload };
}
