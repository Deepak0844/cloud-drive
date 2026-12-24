import request from "supertest";

// App
import app from "#app";

// Models
import Folder from "#models/Folder.js";

// Config
import { dropLegacyFolderNameIndex } from "#config/db.js";

// Helpers
import { setupTests, teardownTests, resetTests } from "#test-helpers/db.helper.js";
import { createTestUser, getAuthHeader } from "#test-helpers/auth.helper.js";

const FOLDERS_URL = "/api/v1/folders";
const FILES_URL = "/api/v1/files";

describe("Folder names and ownership", () => {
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
    await Folder.init();
    user = await createTestUser();
    auth = getAuthHeader(user);
  });

  const create = (name, parent = null) => request(app).post(FOLDERS_URL).set(auth).send({ name, parent });
  const trash = (id) => request(app).delete(`${FOLDERS_URL}/${id}`).set(auth).expect(200);

  it("test_createFolder_nameOfTrashedFolder_succeeds", async () => {
    const first = await create("Docs").expect(201);
    await trash(first.body.data._id);

    await create("Docs").expect(201);
  });

  it("test_restoreFolder_nameTakenMeanwhile_restoresWithNumberedName", async () => {
    const first = await create("Docs").expect(201);
    await trash(first.body.data._id);
    await create("Docs").expect(201);

    await request(app)
      .post("/api/v1/trash/restore")
      .set(auth)
      .send({ items: [{ id: first.body.data._id, type: "folder" }] })
      .expect(200);

    expect((await Folder.findById(first.body.data._id)).name).toBe("Docs (1)");
  });

  it("test_createFolder_duplicateActiveName_returns409", async () => {
    await create("Docs").expect(201);

    const res = await create("Docs").expect(409);

    expect(res.body.message).toBe("An item with this name already exists");
  });

  it("test_copyFolder_twice_createsNumberedCopy", async () => {
    const source = await create("Docs").expect(201);
    const copy = () =>
      request(app).post(`${FOLDERS_URL}/${source.body.data._id}/copy`).set(auth).send({ parentId: null }).expect(200);

    await copy();
    const second = await copy();

    expect(second.body.data.name).toBe("Docs (Copy) (1)");
  });

  it("test_dropLegacyFolderNameIndex_oldIndexPresent_dropsItAndIsRepeatable", async () => {
    await Folder.collection.createIndex(
      { name: 1, user: 1, parent: 1 },
      { name: "name_1_user_1_parent_1", unique: true }
    );

    await dropLegacyFolderNameIndex();
    await dropLegacyFolderNameIndex();

    const names = (await Folder.collection.indexes()).map((index) => index.name);
    expect(names).not.toContain("name_1_user_1_parent_1");
    expect(names).toContain("unique_active_folder_name");
  });

  it("test_destinationFolder_ownedByAnotherUser_isRejectedEverywhere", async () => {
    const owner = await createTestUser({ email: "owner@example.com" });
    const foreign = (await Folder.create({ user: owner._id, name: "Private", parent: null }))._id.toString();
    const folder = (await create("Mine").expect(201)).body.data._id;
    const upload = (folderId) =>
      request(app)
        .post(`${FILES_URL}/upload`)
        .set(auth)
        .field("folderId", folderId)
        .attach("file", Buffer.from("x"), "a.txt");
    const root = await request(app).post(`${FILES_URL}/upload`).set(auth).attach("file", Buffer.from("x"), "a.txt");
    const file = root.body.data._id;
    const post = (url, body) => request(app).post(url).set(auth).send(body);

    const responses = await Promise.all([
      post(`${FOLDERS_URL}/${folder}/move`, { parentId: foreign }),
      post(`${FOLDERS_URL}/${folder}/copy`, { parentId: foreign }),
      post(`${FILES_URL}/${file}/move`, { folderId: foreign }),
      post(`${FILES_URL}/${file}/copy`, { folderId: foreign }),
      upload(foreign),
    ]);

    expect(responses.map((res) => res.status)).toEqual([404, 404, 404, 404, 404]);
  });
});
