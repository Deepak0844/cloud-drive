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

const FILE = new File([new Uint8Array(2 * UPLOAD_CHUNK_SIZE + 1)], "holiday.mp4", { lastModified: 1 });
const FINGERPRINT = UploadSessionStore.getFileFingerprint(FILE);
const REMINDER = "Interrupted, 66% uploaded";

MotionGlobalConfig.skipAnimations = true;

function AddUploadButton() {
  const { addUpload } = useUploadDetails();
  return <button onClick={() => addUpload(FILE, "folder1")}>Add</button>;
}

/** Stands for the browser's lock manager, which the test environment lacks: a lock is held until its callback ends. */
function createLocks() {
  const held = new Set();
  return {
    query: async () => ({ held: [...held] }),
    request: async (name, _options, callback) => {
      const lock = { name };
      held.add(lock);
      await callback(lock);
      held.delete(lock);
    },
  };
}

const isLeavingQuestioned = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
const lockReleased = () => expect.poll(() => UploadSessionStore.listInterruptedSessions()).toHaveLength(1);
const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

describe("Interrupted uploads", () => {
  let server;
  let received;
  let isStuck;
  let isOffline;
  let statusReady;

  beforeEach(async () => {
    Object.defineProperty(navigator, "locks", { configurable: true, value: createLocks() });
    received = new Set();
    isStuck = true;
    isOffline = false;
    statusReady = Promise.resolve();
    server = await startApiServer(async ({ path, params }) => {
      if (isOffline) {
        server.closeConnections();
        return new Promise(() => {});
      }
      if (path.endsWith("/init")) return { data: { uploadId: "u1", totalChunks: 3 } };
      if (path.endsWith("/status")) {
        await statusReady;
        return received.size > 0 ? { data: { uploadId: "u1", totalChunks: 3, uploadedChunks: [...received] } } : null;
      }
      if (path.endsWith("/chunk")) {
        const index = Number(params.get("chunkIndex"));
        if (index === 2 && isStuck) await new Promise(() => {}); // the page is refreshed while this one is sent
        received.add(index);
      }
      return { data: {} };
    });
  });

  afterEach(async () => {
    cleanup();
    localStorage.clear();
    delete navigator.locks;
    server.closeConnections();
    await server.close();
  });

  const requestsTo = (name) => server.requests.filter((r) => r.includes(`/upload/${name}`));

  function openPage() {
    const store = configureStore({
      reducer: { [api.reducerPath]: api.reducer },
      middleware: (getDefault) => getDefault({ serializableCheck: false }).concat(api.middleware),
    });
    return render(
      <Provider store={store}>
        <UploadProvider>
          <AddUploadButton />
          <UploadManager />
        </UploadProvider>
      </Provider>
    );
  }

  function saveInterruptedUpload() {
    [0, 1].forEach((index) => received.add(index));
    UploadSessionStore.saveUploadSession(FINGERPRINT, {
      uploadId: "u1",
      totalChunks: 3,
      fileName: FILE.name,
      folderId: "folder1",
    });
  }

  const chooseFile = (file) =>
    fireEvent.change(screen.getByLabelText("Choose holiday.mp4"), { target: { files: [file] } });

  it("test_refreshDuringUpload_sameFileChosen_sendsOnlyTheMissingPart", async () => {
    const page = openPage();
    fireEvent.click(screen.getByText("Add"));
    await expect.poll(() => received.size, { timeout: 5000 }).toBe(2);
    expect(isLeavingQuestioned()).toBe(true);
    expect(await UploadSessionStore.listInterruptedSessions()).toEqual([]); // it is running
    page.unmount();
    await settle();
    expect(await UploadSessionStore.listInterruptedSessions()).toEqual([]); // it still runs in the background
    server.closeConnections(); // a real refresh also ends its requests
    await lockReleased();
    isStuck = false;
    server.requests.length = 0;

    openPage();
    await screen.findByText(REMINDER);
    expect(screen.getByText("1 Unfinished Upload")).toBeTruthy();
    chooseFile(FILE);

    await expect.poll(() => requestsTo("finalize"), { timeout: 5000 }).toHaveLength(1);
    expect(requestsTo("init")).toHaveLength(0);
    expect(requestsTo("chunk").map((r) => new URLSearchParams(r.split("?")[1]).get("chunkIndex"))).toEqual(["2"]);
    await expect.poll(() => screen.queryByText("holiday.mp4"), { timeout: 5000 }).toBeNull();
    expect(isLeavingQuestioned()).toBe(false);
    expect(UploadSessionStore.loadUploadSession(FINGERPRINT)).toBeNull();
  }, 20000);

  it("test_interruptedUpload_connectionLostWhileContinuing_retryContinues", async () => {
    saveInterruptedUpload();
    isStuck = false;
    openPage();
    await screen.findByText(REMINDER);

    isOffline = true;
    chooseFile(FILE);
    await expect.poll(() => document.querySelector(".lucide-rotate-cw"), { timeout: 5000 }).toBeTruthy();
    const retry = document.querySelector(".lucide-rotate-cw").closest("button");
    isOffline = false;
    fireEvent.click(retry);

    await expect.poll(() => requestsTo("finalize"), { timeout: 5000 }).toHaveLength(1);
    expect(requestsTo("init")).toHaveLength(0);
    expect(requestsTo("chunk")).toHaveLength(1);
  }, 20000);

  it("test_interruptedUpload_finishedInOtherTab_isNotSentAgain", async () => {
    saveInterruptedUpload();
    openPage();
    await screen.findByText(REMINDER);

    UploadSessionStore.clearUploadSession(FINGERPRINT);
    chooseFile(FILE);
    await settle();

    expect(screen.queryByText(REMINDER)).toBeNull();
    expect(server.requests.filter((request) => request.startsWith("POST"))).toEqual([]);
  });

  it("test_addUpload_beforeListIsComplete_isNotListedAsInterrupted", async () => {
    saveInterruptedUpload();
    let answerStatus;
    statusReady = new Promise((resolve) => (answerStatus = resolve));
    openPage();
    await expect.poll(() => requestsTo("status").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByText("Add"));
    answerStatus();
    await expect.poll(() => requestsTo("chunk"), { timeout: 5000 }).toHaveLength(1); // the upload continues
    await settle();

    expect(screen.queryByText(/^Interrupted/)).toBeNull();
  });

  it("test_interruptedUpload_otherFileChosen_isRefused", async () => {
    saveInterruptedUpload();
    openPage();
    await screen.findByText(REMINDER);

    chooseFile(new File([new Uint8Array(FILE.size)], "holiday.mp4", { lastModified: 2 }));
    await settle();

    expect(screen.getByText(REMINDER)).toBeTruthy();
    expect(server.requests.filter((request) => request.startsWith("POST"))).toEqual([]);
  });

  it("test_interruptedUpload_discarded_isForgotten", async () => {
    saveInterruptedUpload();
    openPage();
    await screen.findByText(REMINDER);

    fireEvent.click(screen.getByLabelText("Discard the upload of holiday.mp4"));

    expect(screen.queryByText(REMINDER)).toBeNull();
    expect(UploadSessionStore.loadUploadSession(FINGERPRINT)).toBeNull();
  });

  it("test_interruptedUpload_droppedByServer_isNotShown", async () => {
    saveInterruptedUpload();
    received.clear();
    openPage();

    await expect.poll(() => requestsTo("status")).toHaveLength(1);
    await settle();

    expect(screen.queryByText("holiday.mp4")).toBeNull();
  });

  it("test_upload_runningInOtherTab_isNotShown", async () => {
    saveInterruptedUpload();
    const stopOtherTab = UploadSessionStore.holdUploadSession(FINGERPRINT);
    openPage();
    await settle();

    expect(requestsTo("status")).toHaveLength(0);
    expect(screen.queryByText("holiday.mp4")).toBeNull();

    stopOtherTab();
    await lockReleased();
    cleanup();
    openPage();
    expect(await screen.findByText(REMINDER)).toBeTruthy();
  });
});
