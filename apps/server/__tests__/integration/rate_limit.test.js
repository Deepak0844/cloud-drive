import request from "#test-helpers/request.helper.js";

// App
import app from "#app";

// Helpers
import { setupTests, teardownTests, resetTests } from "#test-helpers/db.helper.js";
import { createTestUser, getAuthHeader } from "#test-helpers/auth.helper.js";

const HEALTH_URL = "/api/v1/health";
const FOLDERS_URL = "/api/v1/folders";

describe("Rate limiting", () => {
  beforeAll(async () => {
    await setupTests();
  });

  afterAll(async () => {
    await teardownTests();
  });

  beforeEach(async () => {
    await resetTests();
  });

  it("test_globalLimiter_differentClientsBehindProxy_haveSeparateAllowances", async () => {
    const auth = getAuthHeader(await createTestUser());
    const call = (ip) => request(app).get(FOLDERS_URL).set(auth).set("X-Forwarded-For", ip).expect(200);

    const first = await call("203.0.113.1");
    const second = await call("203.0.113.1");
    const otherClient = await call("203.0.113.2");

    const remaining = (res) => Number(res.headers["ratelimit-remaining"]);
    expect(remaining(second)).toBe(remaining(first) - 1);
    expect(remaining(otherClient)).toBe(remaining(first));
  });

  it("test_globalLimiter_forgedForwardedFor_countsTheRealClient", async () => {
    const auth = getAuthHeader(await createTestUser());
    const call = (forwarded) => request(app).get(FOLDERS_URL).set(auth).set("X-Forwarded-For", forwarded).expect(200);

    const first = await call("1.1.1.1, 203.0.113.9");
    const second = await call("2.2.2.2, 203.0.113.9");

    expect(Number(second.headers["ratelimit-remaining"])).toBe(Number(first.headers["ratelimit-remaining"]) - 1);
  });

  it("test_globalLimiter_healthAndUploads_areNotCounted", async () => {
    const auth = getAuthHeader(await createTestUser());

    const health = await request(app).get(HEALTH_URL).expect(200);
    const upload = await request(app).get("/api/v1/files/upload/status").query({ uploadId: "x" }).set(auth);

    expect(health.headers["ratelimit-limit"]).toBeUndefined();
    expect(upload.headers["ratelimit-limit"]).toBe("40000");
  });
});
