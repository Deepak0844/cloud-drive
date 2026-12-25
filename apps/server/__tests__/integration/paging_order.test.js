import request from "#test-helpers/request.helper.js";

// App
import app from "#app";

// Models
import File from "#models/File.js";
import Folder from "#models/Folder.js";

// Helpers
import { setupTests, teardownTests, resetTests } from "#test-helpers/db.helper.js";
import { createTestUser, getAuthHeader } from "#test-helpers/auth.helper.js";

const API_URL = "/api/v1";
const PAGE_SIZE = 10;
const SAME_MOMENT = new Date("2026-01-01T00:00:00Z");

// Items moved, restored or deleted together share one timestamp
describe("Order of items with equal timestamps", () => {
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
    user = await createTestUser();
    auth = getAuthHeader(user);
  });

  const timestamps = { createdAt: SAME_MOMENT, updatedAt: SAME_MOMENT };

  // Inserted in reverse _id order, so only an explicit _id sort returns them in _id order
  async function insertReversed(model, count, fields) {
    const docs = Array.from({ length: count }, (_, i) => ({
      ...new model({ user: user._id, name: `item-${i}`, ...fields(i) }).toObject(),
      ...timestamps,
    }));
    await model.collection.insertMany([...docs].reverse());
    return docs.map((doc) => String(doc._id));
  }

  const fileFields = (extra) => (i) => ({
    original_name: `item-${i}`,
    extension: "txt",
    mime_type: "text/plain",
    size_bytes: 1,
    storage_path: `/missing/${i}`,
    ...extra,
  });

  async function readIds(url, key) {
    const pages = [];
    for (const pg of [1, 2, 3]) {
      const res = await request(app).get(`${API_URL}${url}`).query({ pg, ps: PAGE_SIZE }).set(auth).expect(200);
      pages.push(...(key ? res.body.data[key] : res.body.data).map((item) => String(item._id)));
    }
    return pages;
  }

  it("test_getFiles_equalTimestamps_ordersById", async () => {
    const ids = await insertReversed(File, 25, fileFields());
    expect(await readIds("/files")).toEqual([...ids].reverse());
  });

  it("test_getFolderContents_equalTimestamps_ordersFilesAndFoldersById", async () => {
    const fileIds = await insertReversed(File, 15, fileFields());
    const folderIds = await insertReversed(Folder, 12, () => ({}));
    const url = "/folders/root/contents?sortBy=updatedAt&sortOrder=desc";
    expect(await readIds(url, "folders")).toEqual(folderIds);
    expect(await readIds(url, "files")).toEqual(fileIds);
  });

  it("test_getTrashItems_equalTimestamps_ordersFilesById", async () => {
    const trashed = { is_deleted: true, deleted_directly: true, deleted_at: SAME_MOMENT };
    const ids = await insertReversed(File, 25, fileFields(trashed));
    expect(await readIds("/trash", "files")).toEqual([...ids].reverse());
  });

  it("test_getFolderContents_sixtyFolders_returnsPagingAtTopLevel", async () => {
    await insertReversed(Folder, 60, () => ({}));
    const { body } = await request(app).get(`${API_URL}/folders/root/contents?pg=1&ps=50`).set(auth).expect(200);
    expect(Object.keys(body.data).sort()).toEqual(["files", "folders"]);
    expect(body.data.folders).toHaveLength(50);
    expect(body.pagination).toMatchObject({ page: 1, total: 60, hasNext: true });
  });

  it("test_getTrashItems_sixtyFiles_returnsPagingAtTopLevel", async () => {
    const trashed = { is_deleted: true, deleted_directly: true, deleted_at: SAME_MOMENT };
    await insertReversed(File, 60, fileFields(trashed));
    const { body } = await request(app).get(`${API_URL}/trash?pg=1&ps=50`).set(auth).expect(200);
    expect(Object.keys(body.data).sort()).toEqual(["files", "folders"]);
    expect(body.data.files).toHaveLength(50);
    expect(body.pagination).toMatchObject({ page: 1, total: 60, hasNext: true });
  });
});
