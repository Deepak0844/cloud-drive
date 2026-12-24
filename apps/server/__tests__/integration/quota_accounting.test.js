import request from "#test-helpers/request.helper.js";

// App
import app from "#app";

// Models
import File from "#models/File.js";
import User from "#models/User.js";

// Services
import FileService from "#services/fileService.js";

// Helpers
import { setupTests, teardownTests, resetTests } from "#test-helpers/db.helper.js";
import { createTestUser, getAuthHeader } from "#test-helpers/auth.helper.js";

const FILES_URL = "/api/v1/files";

describe("Quota accounting", () => {
  let user;
  let auth;

  beforeAll(async () => {
    await setupTests();
  });

  afterAll(async () => {
    await teardownTests();
  });

  beforeEach(async () => {
    await resetTests();
  });

  beforeEach(async () => {
    user = await createTestUser();
    auth = getAuthHeader(user);
  });

  const usedBytes = async () => (await User.findById(user._id)).used_bytes;
  const init = (fileSize, totalChunks) =>
    request(app).post(`${FILES_URL}/upload/init`).set(auth).send({ fileName: "big.bin", fileSize, totalChunks });
  const sendChunk = (uploadId, chunkIndex, size) =>
    request(app)
      .post(`${FILES_URL}/upload/chunk`)
      .query({ uploadId, chunkIndex })
      .set(auth)
      .set("Content-Type", "application/octet-stream")
      .send(Buffer.alloc(size, 1));

  async function uploadFiles(count) {
    for (let i = 0; i < count; i++) {
      await request(app)
        .post(`${FILES_URL}/upload`)
        .set(auth)
        .attach("file", Buffer.alloc(1000, 65 + i), `q${i}.txt`)
        .expect(201);
    }
  }

  it("test_emptyTrash_manyFiles_returnsUsageToZero", async () => {
    await uploadFiles(20);
    const files = await File.find({ user: user._id });
    await Promise.all(files.map((file) => request(app).delete(`${FILES_URL}/${file._id}`).set(auth).expect(200)));

    await request(app).delete("/api/v1/trash/empty").set(auth).expect(200);

    expect(await usedBytes()).toBe(0);
  });

  it("test_recalculateUsedBytes_trashedFile_stillCounts", async () => {
    await uploadFiles(2);
    const [file] = await File.find({ user: user._id });
    await request(app).delete(`${FILES_URL}/${file._id}`).set(auth).expect(200);

    expect(await FileService.recalculateUsedBytes(user._id.toString())).toBe(2000);
  });

  it("test_uploadChunk_beyondDeclaredSizeOrCount_returns400", async () => {
    const { uploadId } = (await init(1, 1).expect(200)).body.data;

    await sendChunk(uploadId, 0, 5000).expect(400);
    await sendChunk(uploadId, 1, 1).expect(400);
  });

  it("test_uploadChunk_realClientSizes_areAccepted", async () => {
    const chunkSize = 1000;
    const { uploadId } = (await init(2 * chunkSize + 1, 3).expect(200)).body.data;

    await sendChunk(uploadId, 0, chunkSize).expect(200);
    await sendChunk(uploadId, 1, chunkSize).expect(200);
    await sendChunk(uploadId, 2, 1).expect(200);
  });

  it("test_initUpload_otherActiveUploadFillsQuota_returns403", async () => {
    await User.updateOne({ _id: user._id }, { quota_bytes: 10_000 });
    await init(8000, 2).expect(200);

    await init(8000, 2).expect(403);
  });
});
