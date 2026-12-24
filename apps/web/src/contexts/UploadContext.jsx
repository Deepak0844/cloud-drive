import PropTypes from "prop-types";
import React, { createContext, useContext, useState, useCallback } from "react";
import { useDispatch } from "react-redux";

// Constants
import { HttpStatus, UPLOAD_CHUNK_SIZE } from "@shared-constants/constants";
import { DEFAULT_CHUNK_SIZE } from "@constants/uiConstants";

// Services
import { useInitChunkedUploadMutation, fileApi } from "@services/api/fileApi";

// Hooks
import { useInterruptedUploads } from "@hooks/files/useInterruptedUploads";

// Utils
import UploadSessionStore from "@utils/uploadSessionStore";

const UploadContext = createContext(null);

/** Finds an interrupted upload of the same file that the server still holds. Returns null if there is none. */
async function findSession({ folderId, fingerprint }, dispatch) {
  const saved = UploadSessionStore.loadUploadSession(fingerprint);
  if (!saved) return null;

  try {
    const { uploadId, totalChunks, uploadedChunks, fileId } = await dispatch(
      fileApi.endpoints.getChunkUploadStatus.initiate(saved.uploadId, { forceRefetch: true })
    ).unwrap();
    // The upload finished but its reply was lost: with nothing left to send, finalize returns that file
    if (fileId && saved.folderId === folderId) {
      return { ...saved, __resume: true, uploadedChunks: [...Array(saved.totalChunks).keys()] };
    }
    if (totalChunks === saved.totalChunks) {
      return { __resume: true, uploadId, totalChunks, uploadedChunks };
    }
  } catch (ex) {
    // After a lost connection the parts are still there, so only "not found" ends the session
    if (ex.status !== HttpStatus.NOT_FOUND) throw ex;
  }
  UploadSessionStore.clearUploadSession(fingerprint);
  return null;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useUploadDetails() {
  const context = useContext(UploadContext);
  if (!context) {
    throw new Error("useUploadDetails must be used within an UploadProvider");
  }
  return context;
}

export function UploadProvider({ children }) {
  const [uploads, setUploads] = useState([]);
  const dispatch = useDispatch();
  const [initChunkedUpload] = useInitChunkedUploadMutation();
  const { interruptedUploads, forgetInterruptedUpload } = useInterruptedUploads();

  const addUpload = useCallback(
    (file, folderId) => {
      const id = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
      const isLarge = file.size > (UPLOAD_CHUNK_SIZE || DEFAULT_CHUNK_SIZE);
      const fingerprint = isLarge ? UploadSessionStore.getFileFingerprint(file) : null;
      const target = { folderId: folderId || null, fingerprint };

      async function startSession() {
        const totalChunks = Math.ceil(file.size / (UPLOAD_CHUNK_SIZE || DEFAULT_CHUNK_SIZE));
        const body = { fileName: file.name, fileSize: file.size, totalChunks, folderId: target.folderId };
        const data = await initChunkedUpload(body).unwrap();
        if (data?.uploadId) {
          UploadSessionStore.saveUploadSession(fingerprint, {
            uploadId: data.uploadId,
            totalChunks: data.totalChunks,
            fileName: file.name,
            fileSize: file.size,
            folderId: target.folderId,
          });
        }
        return data;
      }

      // Called for each attempt, so "Retry" works after a lost connection
      const openSession = async () => (await findSession(target, dispatch)) ?? startSession();

      if (isLarge) forgetInterruptedUpload(fingerprint); // it continues now
      setUploads((prev) => [...prev, { id, file, folderId, openSession, fingerprint }]);
    },
    [dispatch, forgetInterruptedUpload, initChunkedUpload]
  );

  const removeUpload = useCallback((id) => {
    setUploads((prev) => prev.filter((u) => u.id !== id));
  }, []);

  const discardInterruptedUpload = useCallback(
    (fingerprint) => {
      UploadSessionStore.clearUploadSession(fingerprint);
      forgetInterruptedUpload(fingerprint);
    },
    [forgetInterruptedUpload]
  );

  return (
    <UploadContext.Provider value={{ uploads, addUpload, removeUpload, interruptedUploads, discardInterruptedUpload }}>
      {children}
    </UploadContext.Provider>
  );
}

UploadProvider.propTypes = {
  children: PropTypes.node.isRequired,
};
