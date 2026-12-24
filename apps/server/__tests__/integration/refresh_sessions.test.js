import request from "#test-helpers/request.helper.js";
import { jest } from "@jest/globals";

// App
import app from "#app";

// Models
import RefreshSession from "#models/RefreshSession.js";
import User from "#models/User.js";

// Helpers
import { setupTests, teardownTests, resetTests } from "#test-helpers/db.helper.js";
import { createTestUser, getAuthHeader } from "#test-helpers/auth.helper.js";

import crypto from "crypto";

const AUTH_URL = "/api/v1/auth";
const PASSWORD = "TestPass@123!";

const refresh = (token) =>
  request(app).post(`${AUTH_URL}/refresh`).set("X-Platform", "mobile").set("X-Refresh-Token", token);

async function login() {
  const res = await request(app)
    .post(`${AUTH_URL}/login`)
    .set("X-Platform", "mobile")
    .send({ email: "test@example.com", password: PASSWORD })
    .expect(200);
  return res.body.data;
}

describe("Refresh sessions", () => {
  beforeAll(async () => {
    await setupTests();
  });

  afterAll(async () => {
    await teardownTests();
  });

  beforeEach(async () => {
    await resetTests();
  });

  it("test_refresh_twoDevices_bothStaySignedIn", async () => {
    await createTestUser();
    const phone = await login();
    const laptop = await login();

    await refresh(phone.refreshToken).expect(200);
    await refresh(laptop.refreshToken).expect(200);
  });

  it("test_refresh_twoRequestsAtOnce_bothSucceed", async () => {
    await createTestUser();
    const { refreshToken } = await login();

    const responses = await Promise.all([refresh(refreshToken), refresh(refreshToken)]);

    expect(responses.map((res) => res.status)).toEqual([200, 200]);
  });

  it("test_refresh_oldTokenAfterGracePeriod_revokesThatLoginOnly", async () => {
    await createTestUser();
    const stolen = await login();
    const other = await login();
    const rotated = (await refresh(stolen.refreshToken).expect(200)).body.data;
    await RefreshSession.updateMany({ rotated_at: { $ne: null } }, { rotated_at: new Date(Date.now() - 120_000) });

    await refresh(stolen.refreshToken).expect(401);
    await refresh(rotated.refreshToken).expect(401);
    await refresh(other.refreshToken).expect(200);
  });

  it("test_logout_oneDevice_keepsOtherDeviceSignedIn", async () => {
    await createTestUser();
    const phone = await login();
    const laptop = await login();

    await request(app)
      .post(`${AUTH_URL}/logout`)
      .set("X-Platform", "mobile")
      .set("X-Refresh-Token", phone.refreshToken);

    await refresh(phone.refreshToken).expect(401);
    await refresh(laptop.refreshToken).expect(200);
  });

  it("test_logout_slowDatabase_removesSessionBeforeReplying", async () => {
    await createTestUser();
    const { refreshToken } = await login();
    const findOne = RefreshSession.findOne.bind(RefreshSession);
    // The real query, only slower: an early reply would otherwise be caught by chance only
    jest.spyOn(RefreshSession, "findOne").mockImplementationOnce(async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return findOne(...args);
    });

    await request(app)
      .post(`${AUTH_URL}/logout`)
      .set("X-Platform", "mobile")
      .set("X-Refresh-Token", refreshToken)
      .expect(200);

    expect(await RefreshSession.countDocuments()).toBe(0);
  });

  it("test_updatePassword_revokesEveryOtherDevice", async () => {
    await createTestUser();
    const phone = await login();
    const laptop = await login();

    const res = await request(app)
      .put(`${AUTH_URL}/password`)
      .set("X-Platform", "mobile")
      .set("Authorization", `Bearer ${phone.accessToken}`)
      .send({ currentPassword: PASSWORD, newPassword: "NewPass@456!" })
      .expect(200);

    await refresh(laptop.refreshToken).expect(401);
    await refresh(res.body.data.refreshToken).expect(200);
  });

  it("test_refresh_tokenIssuedBeforeSessions_worksOnce", async () => {
    const user = await createTestUser();
    const token = "legacy-token";
    await User.updateOne(
      { _id: user._id },
      {
        refreshToken: crypto.createHash("sha256").update(token).digest("hex"),
        refreshTokenExpire: new Date(Date.now() + 60_000),
      }
    );

    await refresh(token).expect(200);
    await refresh(token).expect(401);
  });

  it("test_getMe_pendingPasswordReset_doesNotReturnResetTokenHash", async () => {
    const user = await createTestUser();
    user.getResetPasswordToken();
    await user.save();

    const res = await request(app).get(`${AUTH_URL}/me`).set(getAuthHeader(user)).expect(200);

    expect(res.body.data.resetPasswordToken).toBeUndefined();
  });

  it("test_resetPassword_usedToken_cannotBeUsedAgain", async () => {
    const user = await createTestUser();
    const token = user.getResetPasswordToken();
    await user.save();
    const reset = () => request(app).put(`${AUTH_URL}/reset-password`).send({ token, password: "NewPass@456!" });

    await reset().expect(200);
    await reset().expect(400);
  });
});
