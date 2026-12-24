import { configureStore } from "@reduxjs/toolkit";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MotionGlobalConfig } from "framer-motion";
import React from "react";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import UploadManager from "@components/files/UploadManager";
import { UploadProvider, useUploadDetails } from "@contexts/UploadContext";
import api from "@services/api/api";

import { startApiServer } from "./apiServer";

function AddUploadButton() {
  const { addUpload } = useUploadDetails();
  return <button onClick={() => addUpload(new File(["hello"], "hello.txt"), null)}>Add</button>;
}

MotionGlobalConfig.skipAnimations = true;

const settle = () => new Promise((resolve) => setTimeout(resolve, 200));

describe("UploadManager", () => {
  let server;
  let finishUpload;

  beforeEach(async () => {
    const uploadFinished = new Promise((resolve) => {
      finishUpload = resolve;
    });
    server = await startApiServer(async ({ path }) => {
      if (path.endsWith("/files/upload")) await uploadFinished;
      return { data: {} };
    });
  });

  afterEach(async () => {
    finishUpload();
    cleanup();
    await server.close();
  });

  const uploadRequests = () => server.requests.filter((r) => r.startsWith("POST") && r.endsWith("/files/upload"));

  it("test_UploadManager_minimizedAndReopened_doesNotRestartUpload", async () => {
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
    await expect.poll(uploadRequests).toHaveLength(1);

    const header = screen.getByText("1 Upload");
    fireEvent.click(header);
    await settle();
    fireEvent.click(header);
    await settle();

    expect(uploadRequests()).toHaveLength(1);
    expect(screen.getByText("hello.txt")).toBeTruthy();
  });
});
