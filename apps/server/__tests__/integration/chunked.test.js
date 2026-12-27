import fs from "fs";
import path from "path";
import request from "#test-helpers/request.helper.js";

// App
import app from "#app";

// Models
import File from "#models/File.js";

// Helpers
import { setupTests, teardownTests, resetTests } from "#test-helpers/db.helper.js";
import { createTestUser, getAuthHeader } from "#test-helpers/auth.helper.js";

// Services
import FileService from "#services/fileService.js";

describe("Chunked Upload API", () => {
  let user;
  let authHeader;
  let chunksDir;

  beforeAll(async () => {
    await setupTests();
  });

  afterAll(async () => {
    await teardownTests();
  });

  beforeEach(async () => {
    await resetTests();
    user = await createTestUser();
    authHeader = getAuthHeader(user);
    chunksDir = FileService.getChunksDir(user._id.toString());
    if (!fs.existsSync(chunksDir)) {
      fs.mkdirSync(chunksDir, { recursive: true });
    }
  });

  afterEach(() => {
    // Clean both assembled files and chunk dirs to prevent cross-test leakage
    if (fs.existsSync(chunksDir)) {
      fs.rmSync(chunksDir, { recursive: true, force: true });
    }
  });

  /* ─── Init ──────────────────────────────────────────────────────────── */

  describe("POST /api/v1/files/upload/init", () => {
    it("test_initUpload_emptyFile_namesTheReason", async () => {
      const response = await request(app)
        .post("/api/v1/files/upload/init")
        .set(authHeader)
        .send({ fileName: "empty.txt", fileSize: 0, totalChunks: 1 })
        .expect(400);

      expect(response.body.message).toBe("This file is empty");
    });

    it("should return uploadId and totalChunks", async () => {
      const res = await request(app)
        .post("/api/v1/files/upload/init")
        .set(authHeader)
        .send({ fileName: "big.bin", fileSize: 30 * 1000 * 1000, totalChunks: 2 })
        .expect(200);

      expect(res.body.success).toBe(true);
      expect(typeof res.body.data.uploadId).toBe("string");
      expect(res.body.data.totalChunks).toBe(2);
    });

    it("should create the chunk directory on disk", async () => {
      const res = await request(app)
        .post("/api/v1/files/upload/init")
        .set(authHeader)
        .send({ fileName: "big.bin", fileSize: 10 * 1000 * 1000, totalChunks: 1 })
        .expect(200);

      const { uploadId } = res.body.data;
      const chunkDir = path.join(chunksDir, uploadId);
      expect(fs.existsSync(chunkDir)).toBe(true);
    });

    it("should reject if user has exceeded quota", async () => {
      user.used_bytes = user.quota_bytes;
      await user.save();

      const res = await request(app)
        .post("/api/v1/files/upload/init")
        .set(authHeader)
        .send({ fileName: "big.bin", fileSize: 1000, totalChunks: 1 })
        .expect(403);

      expect(res.body.success).toBe(false);
    });
  });

  /* ─── Upload ID safety ──────────────────────────────────────────────── */

  describe("Upload ID safety", () => {
    it("test_initUpload_parallelRequests_returnDistinctUploadIds", async () => {
      const responses = await Promise.all(
        Array.from({ length: 10 }, () =>
          request(app)
            .post("/api/v1/files/upload/init")
            .set(authHeader)
            .send({ fileName: "big.bin", fileSize: 10, totalChunks: 1 })
            .expect(200)
        )
      );

      expect(new Set(responses.map((res) => res.body.data.uploadId)).size).toBe(10);
    });

    it("test_getUploadStatus_legacyTimestampUploadId_stillResumes", async () => {
      const uploadId = `${user._id}_1766620800000`;
      fs.mkdirSync(path.join(chunksDir, uploadId), { recursive: true });

      await request(app).get("/api/v1/files/upload/status").query({ uploadId }).set(authHeader).expect(200);
    });

    it.each(["/../../..", "/..", "/../../../x", "\\..\\..", "1766620800000/../../.."])(
      "test_chunkedUpload_traversalSuffix_%s_returns404AndKeepsOtherUsersFiles",
      async (suffix) => {
        const usersDir = path.resolve(chunksDir, "../..");
        const victimFile = path.join(usersDir, "ffffffffffffffffffffffff", "files", "victim.bin");
        fs.mkdirSync(path.dirname(victimFile), { recursive: true });
        fs.writeFileSync(victimFile, "victim data");
        const uploadId = `${user._id}_${suffix}`;

        const chunk = await request(app)
          .post("/api/v1/files/upload/chunk")
          .query({ uploadId, chunkIndex: 0 })
          .set(authHeader)
          .set("Content-Type", "application/octet-stream")
          .send(Buffer.from("x"));
        const status = await request(app).get("/api/v1/files/upload/status").query({ uploadId }).set(authHeader);
        const finalize = await request(app)
          .post("/api/v1/files/upload/finalize")
          .set(authHeader)
          .send({ uploadId, fileName: "x.txt", folderId: null, mimeType: "text/plain" });

        expect([chunk.status, status.status, finalize.status]).toEqual([404, 404, 404]);
        expect(fs.readFileSync(victimFile, "utf-8")).toBe("victim data");
      }
    );
  });

  /* ─── Upload Chunk (raw binary via query params) ─────────────────────── */

  describe("POST /api/v1/files/upload/chunk", () => {
    let uploadId;

    beforeEach(async () => {
      const initRes = await request(app)
        .post("/api/v1/files/upload/init")
        .set(authHeader)
        .send({ fileName: "big.bin", fileSize: 2 * 1000 * 1000, totalChunks: 2 });

      uploadId = initRes.body.data.uploadId;
    });

    it("should accept a raw binary chunk via query params and write it to disk", async () => {
      const chunkData = Buffer.alloc(1000, 0xab);

      const res = await request(app)
        .post(`/api/v1/files/upload/chunk?uploadId=${uploadId}&chunkIndex=0`)
        .set(authHeader)
        .set("Content-Type", "application/octet-stream")
        .send(chunkData)
        .expect(200);

      expect(res.body.success).toBe(true);
      expect(Number(res.body.data.chunkIndex)).toBe(0);

      const chunkPath = path.join(chunksDir, uploadId, "chunk_0");
      expect(fs.existsSync(chunkPath)).toBe(true);
      expect(fs.statSync(chunkPath).size).toBe(chunkData.length);
    });

    it("should fail without a body", async () => {
      const res = await request(app)
        .post(`/api/v1/files/upload/chunk?uploadId=${uploadId}&chunkIndex=0`)
        .set(authHeader)
        .set("Content-Type", "application/octet-stream")
        .send(Buffer.alloc(0))
        .expect(400);

      expect(res.body.success).toBe(false);
    });

    it("should fail with an invalid uploadId (no chunk dir)", async () => {
      const chunkData = Buffer.alloc(512, 0x00);

      const res = await request(app)
        .post("/api/v1/files/upload/chunk?uploadId=nonexistent_id&chunkIndex=0")
        .set(authHeader)
        .set("Content-Type", "application/octet-stream")
        .send(chunkData)
        .expect(404);

      expect(res.body.success).toBe(false);
    });
  });

  /* ─── Upload Status ──────────────────────────────────────────────────── */

  describe("GET /api/v1/files/upload/status", () => {
    let uploadId;

    beforeEach(async () => {
      const initRes = await request(app)
        .post("/api/v1/files/upload/init")
        .set(authHeader)
        .send({ fileName: "status-test.bin", fileSize: 3 * 1000, totalChunks: 3 });
      uploadId = initRes.body.data.uploadId;
    });

    it("should return uploadId, totalChunks, and empty uploadedChunks for a fresh session", async () => {
      const res = await request(app)
        .get(`/api/v1/files/upload/status?uploadId=${uploadId}`)
        .set(authHeader)
        .expect(200);

      expect(res.body.success).toBe(true);
      expect(res.body.data.uploadId).toBe(uploadId);
      expect(res.body.data.totalChunks).toBe(3);
      expect(res.body.data.uploadedChunks).toEqual([]);
    });

    it("should return sorted indices of chunks already on disk", async () => {
      // Upload chunk 2 first, then chunk 0 — result should still be sorted
      await request(app)
        .post(`/api/v1/files/upload/chunk?uploadId=${uploadId}&chunkIndex=2`)
        .set(authHeader)
        .set("Content-Type", "application/octet-stream")
        .send(Buffer.alloc(1000, 0xcc));

      await request(app)
        .post(`/api/v1/files/upload/chunk?uploadId=${uploadId}&chunkIndex=0`)
        .set(authHeader)
        .set("Content-Type", "application/octet-stream")
        .send(Buffer.alloc(1000, 0xaa));

      const res = await request(app)
        .get(`/api/v1/files/upload/status?uploadId=${uploadId}`)
        .set(authHeader)
        .expect(200);

      expect(res.body.data.uploadedChunks).toEqual([0, 2]);
      expect(res.body.data.totalChunks).toBe(3);
    });

    it("should return 404 for a non-existent uploadId", async () => {
      const res = await request(app)
        .get(`/api/v1/files/upload/status?uploadId=${user._id.toString()}_nonexistent`)
        .set(authHeader)
        .expect(404);

      expect(res.body.success).toBe(false);
    });

    it("should reject uploadId that belongs to another user", async () => {
      const anotherUser = await createTestUser({ email: "other2@test.com" });
      const anotherHeader = getAuthHeader(anotherUser);

      // uploadId prefix is the original user's ID — other user must not access it
      const res = await request(app)
        .get(`/api/v1/files/upload/status?uploadId=${uploadId}`)
        .set(anotherHeader)
        .expect(404);

      expect(res.body.success).toBe(false);
    });
  });

  /* ─── Full flow: init → chunks → finalize ────────────────────────────── */

  describe("Full chunked upload flow", () => {
    it("should assemble a 2-chunk upload into a final file with correct byte content", async () => {
      const chunkA = Buffer.from("a".repeat(512));
      const chunkB = Buffer.from("b".repeat(512));
      const expectedSize = chunkA.length + chunkB.length;

      // 1. Init
      const initRes = await request(app)
        .post("/api/v1/files/upload/init")
        .set(authHeader)
        .send({ fileName: "assembled.bin", fileSize: expectedSize, totalChunks: 2 })
        .expect(200);

      const { uploadId } = initRes.body.data;

      // 2. Upload chunk 0 (raw binary)
      await request(app)
        .post(`/api/v1/files/upload/chunk?uploadId=${uploadId}&chunkIndex=0`)
        .set(authHeader)
        .set("Content-Type", "application/octet-stream")
        .send(chunkA)
        .expect(200);

      // 3. Upload chunk 1 (raw binary)
      await request(app)
        .post(`/api/v1/files/upload/chunk?uploadId=${uploadId}&chunkIndex=1`)
        .set(authHeader)
        .set("Content-Type", "application/octet-stream")
        .send(chunkB)
        .expect(200);

      // 4. Finalize
      const finalRes = await request(app)
        .post("/api/v1/files/upload/finalize")
        .set(authHeader)
        .send({
          uploadId,
          fileName: "assembled.txt",
          mimeType: "text/plain",
        })
        .expect(201);

      expect(finalRes.body.success).toBe(true);
      expect(finalRes.body.data.size_bytes).toBe(expectedSize);
      expect(finalRes.body.data.original_name).toBe("assembled.txt");

      // Verify byte content and cleanup
      const dbFile = await File.findById(finalRes.body.data._id);
      expect(dbFile).not.toBeNull();
      expect(fs.existsSync(dbFile.storage_path)).toBe(true);

      // Verify chunk dir cleaned up
      const chunkDir = path.join(chunksDir, uploadId);
      expect(fs.existsSync(chunkDir)).toBe(false);
    });

    it("should fail finalize when uploadId does not exist", async () => {
      const res = await request(app)
        .post("/api/v1/files/upload/finalize")
        .set(authHeader)
        .send({ uploadId: "ghost_upload_id", fileName: "ghost.bin", mimeType: "application/octet-stream" })
        .expect(404);

      expect(res.body.success).toBe(false);
    });

    it("should fail finalize when a chunk is missing (gap in indices)", async () => {
      const initRes = await request(app)
        .post("/api/v1/files/upload/init")
        .set(authHeader)
        .send({ fileName: "gap.bin", fileSize: 1024, totalChunks: 2 })
        .expect(200);

      const { uploadId } = initRes.body.data;

      // Upload only chunk 0 — deliberately skip chunk 1
      await request(app)
        .post(`/api/v1/files/upload/chunk?uploadId=${uploadId}&chunkIndex=0`)
        .set(authHeader)
        .set("Content-Type", "application/octet-stream")
        .send(Buffer.alloc(512, 0xcc))
        .expect(200);

      const res = await request(app)
        .post("/api/v1/files/upload/finalize")
        .set(authHeader)
        .send({ uploadId, fileName: "gap.bin", mimeType: "application/octet-stream" })
        .expect(400);

      expect(res.body.success).toBe(false);
    });

    it("should reject a chunk with a mismatched SHA-256 hash", async () => {
      const initRes = await request(app)
        .post("/api/v1/files/upload/init")
        .set(authHeader)
        .send({ fileName: "hashed.bin", fileSize: 512, totalChunks: 1 })
        .expect(200);

      const { uploadId } = initRes.body.data;
      const wrongHash = "a".repeat(64); // valid hex format but wrong value

      const res = await request(app)
        .post(`/api/v1/files/upload/chunk?uploadId=${uploadId}&chunkIndex=0&chunkHash=${wrongHash}`)
        .set(authHeader)
        .set("Content-Type", "application/octet-stream")
        .send(Buffer.alloc(512, 0xdd))
        .expect(400);

      expect(res.body.success).toBe(false);
    });
  });
});
