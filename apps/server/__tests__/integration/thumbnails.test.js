import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { jest } from "@jest/globals";
import request from "#test-helpers/request.helper.js";
import sharp from "sharp";

// App
import app from "#app";

// Models
import File from "#models/File.js";

// Services
import FileService from "#services/fileService.js";
import ThumbnailService from "#services/thumbnailService.js";

// Utils
import MediaUtils from "#utils/mediaUtils.js";
import { createJobQueue } from "#utils/jobQueue.js";

// Helpers
import { setupTests, teardownTests, resetTests } from "#test-helpers/db.helper.js";
import { createTestUser, getAuthHeader } from "#test-helpers/auth.helper.js";

const HEIC_PHOTO = path.join(path.dirname(fileURLToPath(import.meta.url)), "../fixtures/photo.heic");

describe("Thumbnails", () => {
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

  async function upload(content, filename) {
    jest.spyOn(ThumbnailService, "prepareThumbnail").mockResolvedValue(); // each test starts without a thumbnail
    const res = await request(app).post("/api/v1/files/upload").set(_authHeader).attach("file", content, filename);
    expect(res.status).toBe(201);
    return res.body.data._id;
  }

  const getPreview = (fileId, query = "") =>
    request(app).get(`/api/v1/files/${fileId}/preview${query}`).set(_authHeader).buffer(true);

  it("test_getThumbnail_manyRequestsAtOnce_createItOnce", async () => {
    const photo = await sharp({
      create: { width: 900, height: 900, channels: 3, noise: { type: "gaussian", mean: 128, sigma: 30 } },
    })
      .jpeg()
      .toBuffer();
    const fileId = await upload(photo, "photo.jpg");
    const generate = jest.spyOn(MediaUtils, "generateImageThumbnail");

    const responses = await Promise.all(Array.from({ length: 6 }, () => getPreview(fileId, "?thumbnail=true")));

    expect(responses.map((res) => res.status)).toEqual(Array(6).fill(200));
    expect(responses.every((res) => res.body.equals(responses[0].body))).toBe(true);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("test_getThumbnail_unusableImage_isNotTriedOnEveryView", async () => {
    const brokenPhoto = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3000)]);
    const fileId = await upload(brokenPhoto, "broken.jpg");
    const generate = jest.spyOn(MediaUtils, "generateImageThumbnail");

    await getPreview(fileId, "?thumbnail=true").expect(202);
    await getPreview(fileId, "?thumbnail=true").expect(202);

    expect(generate).toHaveBeenCalledTimes(1);
  });

  it("test_getThumbnail_plainPhoto_isServed", async () => {
    const whitePage = await sharp({ create: { width: 600, height: 800, channels: 3, background: "white" } })
      .jpeg()
      .toBuffer();
    const fileId = await upload(whitePage, "page.jpg");

    const thumbnail = await getPreview(fileId, "?thumbnail=true").expect(200);

    expect(await sharp(thumbnail.body).metadata()).toMatchObject({ format: "jpeg", width: 300, height: 300 });
  });

  it("test_heicPhoto_thumbnailAndPreview_areJpegs", async () => {
    const fileId = await upload(await fs.promises.readFile(HEIC_PHOTO), "photo.heic");

    const thumbnail = await getPreview(fileId, "?thumbnail=true").expect(200);
    const preview = await getPreview(fileId).expect(200);

    expect(await sharp(thumbnail.body).metadata()).toMatchObject({ format: "jpeg", width: 300, height: 300 });
    expect(await sharp(preview.body).metadata()).toMatchObject({ format: "jpeg", width: 800, height: 600 });
  });

  it("test_prepareThumbnail_newUpload_thumbnailIsReady", async () => {
    const fileId = await upload(await fs.promises.readFile(HEIC_PHOTO), "photo.heic");
    jest.restoreAllMocks();

    await ThumbnailService.prepareThumbnail(_user.id, fileId);

    const generate = jest.spyOn(MediaUtils, "generateImageThumbnail");
    await getPreview(fileId, "?thumbnail=true").expect(200);
    expect(generate).not.toHaveBeenCalled();
  });

  it("test_getThumbnail_fileDeletedMeanwhile_leavesNoThumbnail", async () => {
    const fileId = await upload(await fs.promises.readFile(HEIC_PHOTO), "photo.heic");
    jest.restoreAllMocks();
    const generate = MediaUtils.generateImageThumbnail;
    jest.spyOn(MediaUtils, "generateImageThumbnail").mockImplementation(async (...args) => {
      await generate(...args);
      await File.deleteOne({ _id: fileId });
    });

    await ThumbnailService.prepareThumbnail(_user.id, fileId);

    expect(fs.existsSync(path.join(FileService.getThumbnailDir(_user.id), `${fileId}.jpg`))).toBe(false);
  });

  it("test_createJobQueue_urgentJobs_goFirst", async () => {
    const run = createJobQueue(1);
    const order = [];
    const job = (key) => async () => order.push(key);

    await Promise.all([
      run("running", job("running")),
      run("background1", job("background1")),
      run("background2", job("background2")),
      run("viewer", job("viewer"), { isUrgent: true }),
      run("background2", job("twice"), { isUrgent: true }), // someone opens it while it waits
    ]);

    expect(order).toEqual(["running", "viewer", "background2", "background1"]);
  });

  it("test_createJobQueue_manyJobs_neverRunsMoreThanAllowed", async () => {
    const run = createJobQueue(2);
    const seen = { active: 0, most: 0 };
    const job = async () => {
      seen.active += 1;
      seen.most = Math.max(seen.most, seen.active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      seen.active -= 1;
    };

    await Promise.allSettled([
      run("fails", () => Promise.reject(new Error("x"))),
      ...[1, 2, 3, 4, 5].map((n) => run(`${n}`, job)),
    ]);

    expect(seen).toEqual({ active: 0, most: 2 });
  });
});
