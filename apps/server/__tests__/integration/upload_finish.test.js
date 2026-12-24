import fs from "fs";
import path from "path";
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

const UPLOAD_URL = "/api/v1/files/upload";
const CHUNKS = [Buffer.alloc(1000, "a"), Buffer.alloc(1000, "b"), Buffer.alloc(500, "c")];
const SIZE = 2500;

describe("Finishing an upload", () => {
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

  const sendChunk = (uploadId, index) =>
    request(app)
      .post(`${UPLOAD_URL}/chunk?uploadId=${uploadId}&chunkIndex=${index}`)
      .set(_authHeader)
      .set("Content-Type", "application/octet-stream")
      .send(CHUNKS[index]);

  async function uploadChunks() {
    const init = await request(app)
      .post(`${UPLOAD_URL}/init`)
      .set(_authHeader)
      .send({ fileName: "notes.txt", fileSize: SIZE, totalChunks: CHUNKS.length })
      .expect(200);
    const { uploadId } = init.body.data;
    for (const index of CHUNKS.keys()) {
      await sendChunk(uploadId, index).expect(200);
    }
    return uploadId;
  }

  const finalize = (uploadId, authHeader = _authHeader) =>
    request(app)
      .post(`${UPLOAD_URL}/finalize`)
      .set(authHeader)
      .send({ uploadId, fileName: "notes.txt", folderId: null, mimeType: "text/plain", totalSize: SIZE });
  const getStatus = (uploadId, authHeader = _authHeader) =>
    request(app).get(`${UPLOAD_URL}/status?uploadId=${uploadId}`).set(authHeader);

  it("test_finalize_replyLostAndRepeated_returnsSameFile", async () => {
    const uploadId = await uploadChunks();

    const first = await finalize(uploadId).expect(201);
    const second = await finalize(uploadId).expect(201);

    expect(second.body.data._id).toBe(first.body.data._id);
    expect(await File.countDocuments()).toBe(1);
    expect((await User.findById(_user._id)).used_bytes).toBe(SIZE);
  });

  it("test_finalize_twoRequestsAtOnce_createOneFile", async () => {
    const uploadId = await uploadChunks();

    const responses = await Promise.all([finalize(uploadId), finalize(uploadId)]);

    expect(responses.map((res) => res.status)).toEqual([201, 201]);
    expect(await File.countDocuments()).toBe(1);
  });

  it("test_finalize_partlyJoinedFileLeftByCrash_isStartedOver", async () => {
    const uploadId = await uploadChunks();
    await fs.promises.writeFile(path.join(FileService.getChunksDir(_user.id), uploadId, "combined.tmp"), "leftover");

    const res = await finalize(uploadId).expect(201);

    const saved = await request(app).get(`/api/v1/files/${res.body.data._id}/download`).set(_authHeader).expect(200);
    expect(saved.text).toBe(Buffer.concat(CHUNKS).toString());
  });

  it("test_getUploadStatus_finishedUpload_returnsFileId", async () => {
    const uploadId = await uploadChunks();
    expect((await getStatus(uploadId).expect(200)).body.data).toMatchObject({
      uploadedChunks: [0, 1, 2],
      fileId: null,
    });

    const { body } = await finalize(uploadId).expect(201);

    expect((await getStatus(uploadId).expect(200)).body.data.fileId).toBe(body.data._id);
  });

  it("test_saveChunk_finishedUpload_isAcceptedAndIgnored", async () => {
    const uploadId = await uploadChunks();
    const first = await finalize(uploadId).expect(201);

    await sendChunk(uploadId, 0).expect(200);
    const again = await finalize(uploadId).expect(201);

    expect(again.body.data._id).toBe(first.body.data._id);
    expect(await File.countDocuments()).toBe(1);
  });

  it("test_finalize_fileInTrash_keepsTrashedFile", async () => {
    const uploadId = await uploadChunks();
    const { body } = await finalize(uploadId).expect(201);
    // As after a crash between saving the file and removing the chunks
    await fs.promises.mkdir(path.join(FileService.getChunksDir(_user.id), uploadId), { recursive: true });
    await File.updateOne({ _id: body.data._id }, { is_deleted: true });
    const { storage_path: storagePath } = await File.findById(body.data._id);
    const before = await fs.promises.readFile(storagePath);

    await getStatus(uploadId).expect(404);
    await sendChunk(uploadId, 0).expect(404);
    await finalize(uploadId).expect(404);

    expect((await fs.promises.readFile(storagePath)).equals(before)).toBe(true);
  });

  it("test_finishedUpload_requestedByAnotherUser_isNotFound", async () => {
    const uploadId = await uploadChunks();
    await finalize(uploadId).expect(201);
    const other = getAuthHeader(await createTestUser({ email: "other@example.com" }));

    await getStatus(uploadId, other).expect(404);
    await finalize(uploadId, other).expect(404);
  });
});
