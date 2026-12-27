import { describe, expect, it } from "vitest";

import ChunkUploadUtils from "@utils/chunkUploadUtils";

describe("getSingleFileProgress", () => {
  // The browser counts the whole request, which is a little bigger than the file
  it.each([
    ["nothingSent", { loaded: 0, total: 1200 }, 1000, { percent: 0, fileBytes: 0 }],
    ["halfSent", { loaded: 600, total: 1200 }, 1000, { percent: 50, fileBytes: 600 }],
    ["everythingSent", { loaded: 1200, total: 1200 }, 1000, { percent: 99, fileBytes: 1000 }],
    ["tinyFile", { loaded: 192, total: 192 }, 10, { percent: 99, fileBytes: 10 }],
    ["emptyFile", { loaded: 182, total: 182 }, 0, { percent: 99, fileBytes: 0 }],
  ])("test_getSingleFileProgress_%s", (_name, sent, fileSize, expected) => {
    expect(ChunkUploadUtils.getSingleFileProgress(sent, fileSize)).toEqual(expected);
  });
});
