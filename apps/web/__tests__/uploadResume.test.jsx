import { configureStore } from "@reduxjs/toolkit";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MotionGlobalConfig } from "framer-motion";
import React from "react";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { UPLOAD_CHUNK_SIZE } from "@shared-constants/constants";
import UploadManager from "@components/files/UploadManager";
import { UploadProvider, useUploadDetails } from "@contexts/UploadContext";
import api from "@services/api/api";
import UploadSessionStore from "@utils/uploadSessionStore";

import { startApiServer } from "./apiServer";

MotionGlobalConfig.skipAnimations = true;

const FILE = new File([new Uint8Array(UPLOAD_CHUNK_SIZE + 1)], "big.bin", { lastModified: 1 });
const FINGERPRINT = UploadSessionStore.getFileFingerprint(FILE);

function AddUploadButton() {
  const { addUpload } = useUploadDetails();
  return <button onClick={() => addUpload(FILE, null)}>Add</button>;
}

describe("Resuming an upload that the server already finished", () => {
  let server;

  beforeEach(async () => {
    server = await startApiServer(({ path }) => {
      if (path.endsWith("/status")) {
        return { data: { uploadId: "old", totalChunks: null, uploadedChunks: [], fileId: "f1" } };
      }
      return { data: { uploadId: "new", totalChunks: 2 } };
    });
  });

  afterEach(async () => {
    cleanup();
    localStorage.clear();
    await server.close();
  });

  const requestsTo = (name) => server.requests.filter((r) => r.includes(`/upload/${name}`));

  async function addFileSavedFor(folderId) {
    UploadSessionStore.saveUploadSession(FINGERPRINT, { uploadId: "old", totalChunks: 2, folderId });
    const store = configureStore({
      reducer: { [api.reducerPath]: api.reducer },
      middleware: (getDefault) => getDefault({ serializableCheck: false }).concat(api.middleware),
    });
    render(
      <Provider store={store}>
        <UploadProvider>
          <AddUploadButton />
          <UploadManager />
        </UploadProvider>
      </Provider>
    );
    fireEvent.click(screen.getByText("Add"));
    await expect.poll(() => requestsTo("finalize"), { timeout: 5000 }).toHaveLength(1);
  }

  it("test_addUpload_finishedUpload_sendsNothingAgain", async () => {
    await addFileSavedFor(null);

    expect(requestsTo("init")).toHaveLength(0);
    expect(requestsTo("chunk")).toHaveLength(0);
  });

  it("test_addUpload_finishedUploadInOtherFolder_startsNewUpload", async () => {
    await addFileSavedFor("other-folder");

    expect(requestsTo("init")).toHaveLength(1);
    expect(requestsTo("chunk")).toHaveLength(2);
  });
});
