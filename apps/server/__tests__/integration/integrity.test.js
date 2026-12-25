import crypto from "crypto";
import fs from "fs";
import { jest } from "@jest/globals";
import mongoose from "mongoose";
import request from "#test-helpers/request.helper.js";

// App
import app from "#app";

// Models
import File from "#models/File.js";
import User from "#models/User.js";

// Services
import FileService from "#services/fileService.js";

// Utils
import CryptoUtils from "#utils/cryptoUtils.js";

// Helpers
import { setupTests, teardownTests, resetTests } from "#test-helpers/db.helper.js";
import { createTestUser, getAuthHeader } from "#test-helpers/auth.helper.js";

const MB = 1024 * 1024;
const LARGE = 20 * MB; // above IntegrityConfig.CHECK_FIRST_MAX_BYTES

describe("Integrity of stored files", () => {
  let _user;
  let _authHeader;

  beforeAll(async () => {
    await setupTests();
  });

  afterAll(async () => {
    await teardownTests();
  });

  beforeEach(async () => {
    await resetTests();
    _user = await createTestUser();
    _authHeader = getAuthHeader(_user);
  });

  async function storeVideo(content) {
    const { encryption_key_wrapped: wrappedKey } = await User.findById(_user._id).select("+encryption_key_wrapped");
    const key = CryptoUtils.unwrapUserKey(wrappedKey);
    const iv = CryptoUtils.generateFileIv();
    const _id = new mongoose.Types.ObjectId();
    const storagePath = FileService.getPhysicalFilePath(_user.id, _id.toString(), ".mp4");
    await fs.promises.writeFile(`${storagePath}.plain`, content);
    const integrityHmac = await CryptoUtils.encryptFile(key, iv, `${storagePath}.plain`, storagePath);
    return File.create({
      _id,
      user: _user._id,
      name: "clip.mp4",
      original_name: "clip.mp4",
      mime_type: "video/mp4",
      extension: "mp4",
      category: "video",
      size_bytes: content.length,
      storage_path: storagePath,
      encryption_iv: iv.toString("hex"),
      integrity_hmac: integrityHmac,
      metadata: { codec: "h264" },
    });
  }

  async function damage(file) {
    const handle = await fs.promises.open(file.storage_path, "r+");
    await handle.write(Buffer.from("damaged"), 0, 7, 1000);
    await handle.close();
  }

  const getPart = (file) =>
    request(app).get(`/api/v1/files/${file.id}/preview`).set(_authHeader).set("Range", "bytes=100-199");
  const download = (file) => request(app).get(`/api/v1/files/${file.id}/download`).set(_authHeader).buffer(true);

  it("test_preview_unchangedFile_isCheckedOnlyOnce", async () => {
    const content = crypto.randomBytes(MB);
    const file = await storeVideo(content);
    const verify = jest.spyOn(CryptoUtils, "verifyFileHmac");

    const first = await getPart(file).expect(206);
    await getPart(file).expect(206);

    expect(first.body.equals(content.subarray(100, 200))).toBe(true);
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it("test_preview_smallFileDamagedLater_isRefused", async () => {
    const file = await storeVideo(crypto.randomBytes(MB));
    await getPart(file).expect(206);

    await damage(file);

    await getPart(file).expect(500);
  });

  it("test_preview_largeDamagedFile_isRefusedAfterBackgroundCheck", async () => {
    const file = await storeVideo(crypto.randomBytes(LARGE));
    await damage(file);

    const statuses = [];
    while (statuses.at(-1) !== 500 && statuses.length < 100) {
      statuses.push((await getPart(file)).status);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    expect(statuses[0]).toBe(206);
    expect(statuses.at(-1)).toBe(500);
  });

  it("test_download_largeFile_arrivesComplete", async () => {
    const content = crypto.randomBytes(LARGE + 5);
    const file = await storeVideo(content);

    const res = await download(file).expect(200);

    expect(res.body.equals(content)).toBe(true);
  });

  it("test_download_stoppedDownload_continuesWithTheRest", async () => {
    const content = crypto.randomBytes(MB);
    const file = await storeVideo(content);
    const { headers } = await download(file).expect(200);

    for (const version of [headers.etag, headers["last-modified"]]) {
      const res = await download(file).set("Range", "bytes=700001-").set("If-Range", version).expect(206);
      expect(res.headers["content-range"]).toBe(`bytes 700001-${MB - 1}/${MB}`);
      expect(res.body.equals(content.subarray(700001))).toBe(true);
    }
  });

  it("test_download_partOfAnotherVersionOrPastTheEnd_sendsTheWholeFile", async () => {
    const content = crypto.randomBytes(MB);
    const file = await storeVideo(content);

    const changed = await download(file).set("Range", "bytes=700001-").set("If-Range", '"other"').expect(200);
    const pastEnd = await download(file).set("Range", `bytes=${MB}-`).expect(200);

    expect(changed.body.equals(content)).toBe(true);
    expect(pastEnd.body.equals(content)).toBe(true);
  });

  it("test_download_largeDamagedFile_neverArrivesComplete", async () => {
    const file = await storeVideo(crypto.randomBytes(LARGE));
    await damage(file);

    await expect(download(file)).rejects.toThrow("aborted");
    await download(file).expect(500); // refused from now on
  });

  it("test_download_unreadableFile_reportsError", async () => {
    const file = await storeVideo(crypto.randomBytes(MB));
    await File.updateOne({ _id: file._id }, { integrity_hmac: null });
    await fs.promises.chmod(file.storage_path, 0);

    await download(file).expect(500);
  });
});
