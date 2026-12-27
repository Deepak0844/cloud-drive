import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MotionGlobalConfig } from "framer-motion";
import PropTypes from "prop-types";
import React from "react";
import { Provider } from "react-redux";
import { toast } from "sonner";
import { afterEach, describe, expect, it } from "vitest";

import { UPLOAD_CHUNK_SIZE } from "@shared-constants/constants";
import UploadManager from "@components/files/UploadManager";
import { Toaster } from "@components/ui/sonner";
import { UploadProvider, useUploadDetails } from "@contexts/UploadContext";
import baseApi from "@services/api/api";
import { store } from "@store/index";

import { startApiServer } from "./apiServer";

MotionGlobalConfig.skipAnimations = true;

const SMALL_FILE = new File(["small"], "small.txt", { lastModified: 1 });
const BIG_FILE = new File([new Uint8Array(UPLOAD_CHUNK_SIZE + 1)], "big.bin", { lastModified: 1 });
const NO_SPACE = { status: 403, message: "Storage quota exceeded" };

function AddUploadButton({ file }) {
  const { addUpload } = useUploadDetails();
  return <button onClick={() => addUpload(file, null)}>Add</button>;
}

AddUploadButton.propTypes = { file: PropTypes.instanceOf(File).isRequired };

describe("Messages of a failed upload", () => {
  let server;

  afterEach(async () => {
    toast.dismiss();
    cleanup();
    store.dispatch(baseApi.util.resetApiState());
    localStorage.clear();
    await server.close();
  });

  // `failAt` is the end of the request path that fails; every other request succeeds
  async function upload(file, failAt, fail) {
    server = await startApiServer(({ path }) => {
      if (path.endsWith(failAt)) return fail();
      return { data: { uploadId: "u1", totalChunks: 2 } };
    });
    render(
      <Provider store={store}>
        <Toaster />
        <UploadProvider>
          <AddUploadButton file={file} />
          <UploadManager />
        </UploadProvider>
      </Provider>
    );
    fireEvent.click(screen.getByText("Add"));
    await expect.poll(() => document.querySelector("span.text-destructive"), { timeout: 3000 }).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 200)); // a second message would arrive by now
  }

  const messages = () => [...document.querySelectorAll("[data-sonner-toast] [data-title]")].map((t) => t.textContent);

  it.each([
    ["smallFile", SMALL_FILE, "/files/upload"],
    ["bigFileAtTheEnd", BIG_FILE, "/upload/finalize"],
  ])("test_upload_%s_storageFull_showsOnlyTheStorageMessage", async (_name, file, failAt) => {
    await upload(file, failAt, () => NO_SPACE);

    expect(messages()).toEqual(["Storage quota exceeded"]);
  });

  it.each([
    ["withReason", { status: 400, message: "Invalid chunk upload parameters" }, "Invalid chunk upload parameters"],
    ["withoutReason", { status: 502 }, "The server refused the upload"],
  ])("test_upload_partRefusedByServer_%s_showsItInThePanelOnly", async (_name, reply, expected) => {
    await upload(BIG_FILE, "/upload/chunk", () => reply);

    expect(document.querySelector("span.text-destructive.truncate").textContent).toBe(expected);
    expect(messages()).toEqual([]);
  });

  it("test_upload_partRefusedBecauseStorageIsFull_showsOnlyTheStorageMessage", async () => {
    await upload(BIG_FILE, "/upload/chunk", () => NO_SPACE);

    expect(messages()).toEqual(["Storage quota exceeded"]);
  });

  it.each([
    ["smallFile", SMALL_FILE, "/files/upload"],
    ["partOfBigFile", BIG_FILE, "/upload/chunk"],
    ["bigFileAtTheEnd", BIG_FILE, "/upload/finalize"],
  ])("test_upload_%s_connectionLost_showsNetworkError", async (_name, file, failAt) => {
    await upload(file, failAt, () => server.closeConnections());

    expect(messages()).toEqual(["Network Error"]);
  });

  it("test_message_computerInLightMode_usesTheColorsForDarkBackgrounds", async () => {
    await upload(SMALL_FILE, "/files/upload", () => NO_SPACE);

    expect(document.querySelector("[data-sonner-toaster]").dataset.sonnerTheme).toBe("dark");
  });
});
