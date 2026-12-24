import mongoose from "mongoose";
import request from "#test-helpers/request.helper.js";

// App
import app from "#app";

// Models
import File from "#models/File.js";
import Folder from "#models/Folder.js";

// Helpers
import { setupTests, teardownTests, resetTests } from "#test-helpers/db.helper.js";
import { createTestUser, getAuthHeader } from "#test-helpers/auth.helper.js";

describe("List queries", () => {
  let _user;
  let _authHeader;

  beforeAll(async () => {
    await setupTests();
    await File.init(); // builds the indexes
  });

  afterAll(async () => {
    await teardownTests();
  });

  beforeEach(async () => {
    await resetTests();
    _user = await createTestUser();
    _authHeader = getAuthHeader(_user);
  });

  const createFile = (index, values = {}) =>
    File.create({
      user: _user._id,
      name: `${index}.jpg`,
      original_name: `${index}.jpg`,
      mime_type: "image/jpeg",
      category: "image",
      size_bytes: 1,
      storage_path: "none",
      encryption_iv: "00",
      ...values,
    });
  const createFolder = (name, values = {}) =>
    Folder.create({ user: _user._id, name, parent: null, path: "/", ...values });

  it("test_getFolderContents_itemCount_countsDirectActiveChildren", async () => {
    const full = await createFolder("full");
    await createFolder("sub", { parent: full._id });
    await createFile(1, { folder: full._id });
    await createFile(2, { folder: full._id });
    await createFile(3, { folder: full._id, is_deleted: true });
    await createFolder("empty");

    const res = await request(app).get("/api/v1/folders/root/contents").set(_authHeader).expect(200);

    expect(res.body.data.folders.map(({ name, itemCount }) => [name, itemCount])).toEqual([
      ["empty", 0],
      ["full", 3],
    ]);
  });

  it("test_getTrashItems_itemCount_countsDeletedChildren", async () => {
    const trashed = await createFolder("trashed", { is_deleted: true, deleted_directly: true });
    await createFile(1, { folder: trashed._id, is_deleted: true });

    const res = await request(app).get("/api/v1/trash").set(_authHeader).expect(200);

    expect(res.body.data.folders[0].itemCount).toBe(1);
  });

  it.each([
    ["photos", { category: "image" }, "-createdAt -_id"],
    ["recent", {}, "-last_opened_at -_id"],
  ])("test_indexes_%s_readsOnlyTheRequestedPage", async (_name, filter, sort) => {
    await Promise.all(Array.from({ length: 30 }, (_, index) => createFile(index)));

    const { executionStats } = await File.find({
      user: new mongoose.Types.ObjectId(_user.id),
      is_deleted: false,
      ...filter,
    })
      .sort(sort)
      .limit(5)
      .explain("executionStats");

    expect(executionStats.totalDocsExamined).toBe(5);
  });
});
