import request from "#test-helpers/request.helper.js";

// App
import app from "#app";

// Models
import File from "#models/File.js";

// Helpers
import { setupTests, teardownTests, resetTests } from "#test-helpers/db.helper.js";
import { createTestUser, getAuthHeader } from "#test-helpers/auth.helper.js";

const FILES_URL = "/api/v1/files";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF");

const collect = (stream, done) => {
  const parts = [];
  stream.on("data", (part) => parts.push(part));
  stream.on("end", () => done(null, Buffer.concat(parts)));
};

describe("File delivery", () => {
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

  const upload = (name, buffer, contentType) =>
    request(app)
      .post(`${FILES_URL}/upload`)
      .set(auth)
      .attach("file", buffer, { filename: name, contentType })
      .expect(201);

  it("test_getFilePreview_pdf_returnsDocumentInline", async () => {
    const file = (await upload("doc.pdf", PDF, "application/pdf")).body.data;

    const res = await request(app)
      .get(`${FILES_URL}/${file._id}/preview`)
      .set(auth)
      .buffer(true)
      .parse(collect)
      .expect(200);

    expect(res.headers["content-type"]).toBe("application/pdf");
    expect(res.headers["content-disposition"]).toBe("inline");
    expect(res.body.equals(PDF)).toBe(true);
  });

  it("test_getRecentFiles_pageAndSearch_areApplied", async () => {
    for (let i = 0; i < 5; i++) {
      await upload(`note${i}.txt`, Buffer.from(`note ${i}`), "text/plain");
    }
    const files = await File.find({ user: user._id });
    await Promise.all(
      files.map((f, i) => File.updateOne({ _id: f._id }, { last_opened_at: new Date(1e12 + i * 1000) }))
    );
    const recent = async (query) =>
      (await request(app).get(`${FILES_URL}/recent`).query(query).set(auth).expect(200)).body.data.map((f) => f.name);

    const pages = [await recent({ pg: 1, ps: 2 }), await recent({ pg: 2, ps: 2 }), await recent({ pg: 3, ps: 2 })];

    expect(pages.map((page) => page.length)).toEqual([2, 2, 1]);
    expect(new Set(pages.flat()).size).toBe(5);
    expect(await recent({ search: "note3" })).toEqual(["note3.txt"]);
  });

  describe("ZIP form download with cookies", () => {
    let cookies;
    let csrfToken;
    let payload;

    beforeEach(async () => {
      const file = (await upload("a.txt", Buffer.from("hello"), "text/plain")).body.data;
      payload = JSON.stringify({ items: [{ type: "file", id: file._id }] });
      const login = await request(app)
        .post("/api/v1/auth/login")
        .send({ email: user.email, password: "TestPass@123!" })
        .expect(200);
      const csrf = await request(app).get("/api/v1/csrf-token").expect(200);
      csrfToken = csrf.body.data.csrfToken;
      cookies = [...login.headers["set-cookie"], ...csrf.headers["set-cookie"]];
    });

    const submit = (fields) =>
      request(app).post(`${FILES_URL}/bulk-download`).set("Cookie", cookies).type("form").send(fields);

    it("test_downloadAsZip_formWithCsrfField_returnsZip", async () => {
      const res = await submit({ payload, _csrf: csrfToken }).buffer(true).parse(collect).expect(200);

      expect(res.body.subarray(0, 2).toString()).toBe("PK");
    });

    it("test_downloadAsZip_missingOrWrongCsrfField_returns403", async () => {
      await submit({ payload }).expect(403);
      await submit({ payload, _csrf: "f".repeat(csrfToken.length) }).expect(403);
    });
  });
});
