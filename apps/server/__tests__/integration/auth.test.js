import { jest } from "@jest/globals";
import nodemailer from "nodemailer";
import request from "#test-helpers/request.helper.js";

// App
import app from "#app";

// Config
import Env from "#config/env.js";

// Models
import Notification from "#models/Notification.js";
import User from "#models/User.js";

// Services
import EmailService from "#services/emailService.js";

// Helpers
import { setupTests, teardownTests, resetTests } from "#test-helpers/db.helper.js";
import { createTestUser, getAuthHeader } from "#test-helpers/auth.helper.js";

/** Replaces only the mail server, so that the real templates are used. Returns the list the sent emails go to. */
function catchSentEmails() {
  const sent = [];
  jest.spyOn(nodemailer, "createTransport").mockReturnValue({
    sendMail: async (mail) => {
      sent.push(mail);
      return { messageId: "test" };
    },
  });
  return sent;
}

describe("Auth API", () => {
  beforeAll(async () => {
    await setupTests();
  });

  afterAll(async () => {
    await teardownTests();
  });

  beforeEach(async () => {
    await resetTests();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe("POST /api/v1/auth/register", () => {
    it("should register a new user successfully", async () => {
      const userData = {
        name: "Test User",
        email: "test@example.com",
        password: "TestPass@123!",
      };

      const response = await request(app).post("/api/v1/auth/register").send(userData).expect(201);

      expect(response.body.success).toBe(true);
      expect(response.body.data.user).toBeDefined();
      expect(response.body.data.user.email).toBe(userData.email);
      expect(response.body.data.user.name).toBe(userData.name);
      expect(response.body.data.user.role).toBe("USER");
    });

    it("should fail with missing fields", async () => {
      const response = await request(app).post("/api/v1/auth/register").send({ email: "test@example.com" }).expect(400);

      expect(response.body.success).toBe(false);
    });

    it("should fail with password shorter than 12 characters", async () => {
      const response = await request(app)
        .post("/api/v1/auth/register")
        .send({ name: "Test User", email: "test@example.com", password: "Short@1" })
        .expect(400);

      expect(response.body.success).toBe(false);
    });

    it("should fail with password missing complexity requirements", async () => {
      const response = await request(app)
        .post("/api/v1/auth/register")
        .send({ name: "Test User", email: "test@example.com", password: "abcdefghijkl" })
        .expect(400);

      expect(response.body.success).toBe(false);
    });

    it("should fail with existing email", async () => {
      await createTestUser({ email: "test@example.com" });
      const response = await request(app)
        .post("/api/v1/auth/register")
        .send({ name: "Test User", email: "test@example.com", password: "TestPass@123!" })
        .expect(400);

      expect(response.body.success).toBe(false);
    });

    it("test_register_validRequest_sendsEmailWithSettingsLink", async () => {
      const sent = catchSentEmails();

      await request(app)
        .post("/api/v1/auth/register")
        .send({ name: "Test User", email: "test@example.com", password: "Password@123!" })
        .expect(201);

      expect(sent).toHaveLength(1);
      expect(sent[0].html).toContain(`href="${Env.APP_BASE_URL}/settings"`);
      expect(sent[0].html).not.toContain('href="#"');
    });

    it("test_register_validRequest_sendsEmailWithFilesButton", async () => {
      const sent = catchSentEmails();

      await request(app)
        .post("/api/v1/auth/register")
        .send({ name: "Test User", email: "test@example.com", password: "Password@123!" })
        .expect(201);

      expect(sent).toHaveLength(1);
      expect(sent[0].html).toContain(`<a class="button" href="${Env.APP_BASE_URL}/my-files">Go to My Files</a>`);
    });
  });

  describe("POST /api/v1/auth/login", () => {
    let user;
    const password = "TestPass@123!";

    beforeEach(async () => {
      user = await createTestUser({ password });
    });

    it("should login successfully with valid credentials", async () => {
      const response = await request(app).post("/api/v1/auth/login").send({ email: user.email, password }).expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.user).toBeDefined();
    });

    it("should fail with invalid password", async () => {
      const response = await request(app)
        .post("/api/v1/auth/login")
        .send({ email: user.email, password: "wrongpassword" })
        .expect(401);

      expect(response.body.success).toBe(false);
    });

    it("should fail for deactivated account", async () => {
      user.is_active = false;
      await user.save();

      await request(app).post("/api/v1/auth/login").send({ email: user.email, password }).expect(403);
    });
  });

  describe("GET /api/v1/auth/me", () => {
    it("should return current user details", async () => {
      const user = await createTestUser();
      const authHeader = getAuthHeader(user);

      const response = await request(app).get("/api/v1/auth/me").set(authHeader).expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.email).toBe(user.email);
    });

    it("should fail without token", async () => {
      await request(app).get("/api/v1/auth/me").expect(401);
    });
  });

  describe("PUT /api/v1/auth/me", () => {
    const update = (user, body) => request(app).put("/api/v1/auth/me").set(getAuthHeader(user)).send(body);

    it("test_updateProfile_newEmailWithPassword_changesIt", async () => {
      const user = await createTestUser();

      const { body } = await update(user, { email: "new@example.com", currentPassword: "TestPass@123!" }).expect(200);

      expect(body.data.email).toBe("new@example.com");
    });

    it.each([undefined, "WrongPass@123!"])(
      "test_updateProfile_newEmailWithPassword_%s_isRefused",
      async (currentPassword) => {
        const user = await createTestUser();

        const { body } = await update(user, { name: "New name", email: "new@example.com", currentPassword }).expect(
          400
        );

        expect(body.errors[0].field).toBe("currentPassword");
        expect(await User.findById(user._id)).toMatchObject({ email: user.email, name: user.name });
      }
    );

    it("test_updateProfile_newEmail_informsOldAddressAndCancelsResetLink", async () => {
      const user = await createTestUser({ notification_preferences: { security_alerts: false } });
      const resetToken = user.getResetPasswordToken();
      await user.save();
      const sendEmail = jest.spyOn(EmailService, "sendTemplateEmail").mockResolvedValue();

      await update(user, { email: "new@example.com", currentPassword: "TestPass@123!" }).expect(200);
      const recipients = sendEmail.mock.calls.map(([mail]) => mail.email);
      sendEmail.mockRestore();
      await request(app)
        .put("/api/v1/auth/reset-password")
        .send({ token: resetToken, password: "OtherPass@123!" })
        .expect(400);

      expect(recipients).toEqual([user.email]);
    });

    it("test_updateProfile_newEmail_sendsEmailWithoutButton", async () => {
      const user = await createTestUser();
      const sent = catchSentEmails();

      await update(user, { email: "new@example.com", currentPassword: "TestPass@123!" }).expect(200);

      expect(sent).toHaveLength(1);
      expect(sent[0].to).toBe(user.email);
      expect(sent[0].html).toContain("Your account now uses a different email address.");
      expect(sent[0].html).not.toContain('class="button"');
    });

    it("test_updateProfile_manyWrongPasswords_blocksGuessingOnly", async () => {
      const user = await createTestUser();
      const guess = () => update(user, { email: "new@example.com", currentPassword: "WrongPass@123!" });
      const environment = Env.NODE_ENV;
      Env.NODE_ENV = "production"; // tests have a higher limit

      for (let attempt = 0; attempt < 10; attempt++) {
        await guess().expect(400);
      }
      const { body } = await guess().expect(429);
      await update(user, { name: "New name" }).expect(200);
      Env.NODE_ENV = environment;

      expect(body.message).toContain("Too many attempts");
    });

    it("test_updateProfile_sameEmail_needsNoPassword", async () => {
      const user = await createTestUser();

      const { body } = await update(user, { name: "New name", email: user.email.toUpperCase() }).expect(200);

      expect(body.data).toMatchObject({ name: "New name", email: user.email });
    });
  });

  describe("POST /api/v1/auth/logout", () => {
    it("should logout successfully", async () => {
      const user = await createTestUser();
      const authHeader = getAuthHeader(user);

      const response = await request(app).post("/api/v1/auth/logout").set(authHeader).expect(200);

      expect(response.body.success).toBe(true);
    });
  });

  describe("POST /api/v1/auth/refresh", () => {
    it("test_refresh_valid_token: should issue new tokens when refresh cookie is valid", async () => {
      const password = "TestPass@123!";
      const loginRes = await request(app)
        .post("/api/v1/auth/login")
        .send({ email: (await createTestUser({ password })).email, password })
        .expect(200);

      const cookies = loginRes.headers["set-cookie"] ?? [];
      const refreshCookie = cookies.find((c) => c.startsWith("refresh_token="));
      expect(refreshCookie).toBeDefined();

      const refreshRes = await request(app).post("/api/v1/auth/refresh").set("Cookie", refreshCookie).expect(200);

      expect(refreshRes.body.success).toBe(true);
      expect(refreshRes.body.data.user).toBeDefined();

      const newCookies = refreshRes.headers["set-cookie"] ?? [];
      expect(newCookies.some((c) => c.startsWith("token="))).toBe(true);
      expect(newCookies.some((c) => c.startsWith("refresh_token="))).toBe(true);
    });

    it("test_refresh_invalid_token: should return 401 when no refresh cookie is present", async () => {
      const response = await request(app).post("/api/v1/auth/refresh").expect(401);

      expect(response.body.success).toBe(false);
    });
  });

  describe("PUT /api/v1/auth/password", () => {
    it("test_updatePassword_validRequest_sendsEmailWithWorkingButton", async () => {
      const user = await createTestUser();
      const sendEmail = jest.spyOn(EmailService, "sendTemplateEmail").mockResolvedValue();

      await request(app)
        .put("/api/v1/auth/password")
        .set(getAuthHeader(user))
        .send({ currentPassword: "TestPass@123!", newPassword: "NewPass@456!" })
        .expect(200);

      expect(sendEmail).toHaveBeenCalledTimes(1);
      expect(sendEmail.mock.calls[0][0].data.actionUrl).toBe(`${Env.APP_BASE_URL}/forgot-password`);
    });

    it("test_updatePassword_validRequest_showsButtonInEmail", async () => {
      const user = await createTestUser();
      const sent = catchSentEmails();

      await request(app)
        .put("/api/v1/auth/password")
        .set(getAuthHeader(user))
        .send({ currentPassword: "TestPass@123!", newPassword: "NewPass@456!" })
        .expect(200);

      expect(sent).toHaveLength(1);
      expect(sent[0].html).toContain(`<a class="button" href="${Env.APP_BASE_URL}/forgot-password">Reset Password</a>`);
    });
  });

  describe("POST /api/v1/auth/forgot-password", () => {
    it("should send reset email", async () => {
      const user = await createTestUser();
      const sendEmailSpy = jest.spyOn(EmailService, "sendTemplateEmail").mockResolvedValue(true);

      const response = await request(app).post("/api/v1/auth/forgot-password").send({ email: user.email }).expect(200);

      expect(response.body.success).toBe(true);
      expect(sendEmailSpy).toHaveBeenCalled();

      const updatedUser = await User.findOne({ email: user.email }).select("+resetPasswordToken");
      expect(updatedUser.resetPasswordToken).toBeDefined();
    });

    it("should fail for non-existent email", async () => {
      await request(app).post("/api/v1/auth/forgot-password").send({ email: "non@example.com" }).expect(200);
    });
  });

  describe("PUT /api/v1/auth/reset-password", () => {
    it("should reset password with valid token", async () => {
      const user = await createTestUser();
      const resetToken = user.getResetPasswordToken();
      await user.save({ validateBeforeSave: false });

      const response = await request(app)
        .put("/api/v1/auth/reset-password")
        .send({ token: resetToken, password: "NewPass@456!" })
        .expect(200);

      expect(response.body.success).toBe(true);

      // Verify login with new password
      await request(app).post("/api/v1/auth/login").send({ email: user.email, password: "NewPass@456!" }).expect(200);
    });

    it("should fail with invalid token", async () => {
      await request(app)
        .put("/api/v1/auth/reset-password")
        .send({ token: "invalid", password: "newpassword" })
        .expect(400);
    });
  });

  describe("PUT /api/v1/auth/reset-password with a code", () => {
    const NEW_PASSWORD = "NewPass@456!";
    const requestReset = async (user) => {
      const sendEmail = jest.spyOn(EmailService, "sendTemplateEmail").mockResolvedValue();
      await request(app).post("/api/v1/auth/forgot-password").send({ email: user.email }).expect(200);
      const { resetCode, actionUrl } = sendEmail.mock.calls.at(-1)[0].data;
      return { code: resetCode, token: new URL(actionUrl).searchParams.get("token") };
    };
    const reset = (body) =>
      request(app)
        .put("/api/v1/auth/reset-password")
        .set("X-Platform", "mobile")
        .send({ password: NEW_PASSWORD, ...body });
    const wrongCode = (code) => (code === "00000000" ? "00000001" : "00000000");

    it("test_resetPassword_validCode_changesPasswordAndSignsIn", async () => {
      const user = await createTestUser();
      const { code } = await requestReset(user);

      const { body } = await reset({ email: user.email.toUpperCase(), code }).expect(200);

      expect(code).toMatch(/^\d{8}$/);
      expect(body.data.accessToken).toBeDefined();
      expect(body.data.refreshToken).toBeDefined();
      await request(app).post("/api/v1/auth/login").send({ email: user.email, password: NEW_PASSWORD }).expect(200);
    });

    it("test_resetPassword_usedCode_endsCodeAndLink", async () => {
      const user = await createTestUser();
      const { code, token } = await requestReset(user);

      await reset({ email: user.email, code }).expect(200);

      await reset({ email: user.email, code }).expect(400);
      await reset({ token }).expect(400);
    });

    it("test_resetPassword_usedLink_endsCode", async () => {
      const user = await createTestUser();
      const { code, token } = await requestReset(user);

      await reset({ token }).expect(200);

      await reset({ email: user.email, code }).expect(400);
    });

    it("test_resetPassword_newCode_endsOldCode", async () => {
      const user = await createTestUser();
      const first = await requestReset(user);
      const second = await requestReset(user);

      if (first.code !== second.code) {
        await reset({ email: user.email, code: first.code }).expect(400);
      }
      await reset({ email: user.email, code: second.code }).expect(200);
    });

    it("test_resetPassword_fiveWrongCodesAtOnce_refusesRightCodeButNotLink", async () => {
      const user = await createTestUser();
      const { code, token } = await requestReset(user);

      const wrong = await Promise.all(
        Array.from({ length: 5 }, () => reset({ email: user.email, code: wrongCode(code) }))
      );

      expect(wrong.map((res) => res.status)).toEqual([400, 400, 400, 400, 400]);
      await reset({ email: user.email, code }).expect(400);
      await reset({ token }).expect(200);
    });

    it("test_resetPassword_expiredCode_isRefused", async () => {
      const user = await createTestUser();
      const { code } = await requestReset(user);
      await User.updateOne({ _id: user._id }, { resetPasswordExpire: Date.now() - 1000 });

      await reset({ email: user.email, code }).expect(400);
    });

    it("test_resetPassword_codeOfOtherUser_isRefused", async () => {
      const user = await createTestUser();
      const other = await createTestUser({ email: "other@example.com" });
      const { code } = await requestReset(user);
      await User.updateOne(
        { _id: other._id },
        {
          resetPasswordCode: (await User.findById(user._id).select("+resetPasswordCode")).resetPasswordCode,
          resetPasswordCodeAttempts: 0,
          resetPasswordExpire: Date.now() + 60_000,
        }
      );

      await reset({ email: other.email, code }).expect(400);
    });

    it("test_resetPassword_wrongCode_sameAnswerForUnknownAddress", async () => {
      const user = await createTestUser();
      const { code } = await requestReset(user);

      const known = await reset({ email: user.email, code: wrongCode(code) }).expect(400);
      const unknown = await reset({ email: "nobody@example.com", code }).expect(400);

      expect(known.body).toEqual(unknown.body);
      expect(known.body.errors[0].field).toBe("code");
    });

    it("test_resetPassword_deactivatedAccount_isRefused", async () => {
      const user = await createTestUser({ is_active: false });
      const { code } = await requestReset(user);

      await reset({ email: user.email, code }).expect(403);
    });

    it("test_resetPassword_newEmailAddress_cancelsCode", async () => {
      const user = await createTestUser();
      const { code } = await requestReset(user);
      await request(app)
        .put("/api/v1/auth/me")
        .set(getAuthHeader(user))
        .send({ email: "new@example.com", currentPassword: "TestPass@123!" })
        .expect(200);

      await reset({ email: "new@example.com", code }).expect(400);
    });

    it("test_resetPassword_otherDevices_areSignedOut", async () => {
      const user = await createTestUser();
      const login = await request(app)
        .post("/api/v1/auth/login")
        .set("X-Platform", "mobile")
        .send({ email: user.email, password: "TestPass@123!" })
        .expect(200);
      const { code } = await requestReset(user);

      await reset({ email: user.email, code }).expect(200);

      await request(app)
        .post("/api/v1/auth/refresh")
        .set("X-Platform", "mobile")
        .set("X-Refresh-Token", login.body.data.refreshToken)
        .expect(401);
    });

    const waitForNotification = async (user) => {
      for (let attempt = 0; attempt < 40; attempt++) {
        const found = await Notification.findOne({ user: user._id, title: "Password Changed" });
        if (found) {
          return found;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return null;
    };

    it.each(["code", "link"])("test_resetPassword_with_%s_informsOwner", async (proof) => {
      const user = await createTestUser();
      const { code, token } = await requestReset(user);
      EmailService.sendTemplateEmail.mockClear();

      await reset(proof === "code" ? { email: user.email, code } : { token }).expect(200);

      expect(EmailService.sendTemplateEmail).toHaveBeenCalledTimes(1);
      const [mail] = EmailService.sendTemplateEmail.mock.calls[0];
      const resetPage = `${Env.APP_BASE_URL}/forgot-password`;
      expect(mail).toMatchObject({ email: user.email, subject: "Your Cloud Drive password was changed" });
      expect(mail.data.actionUrl).toBe(resetPage);
      expect(mail.plainTextMessage).toContain(resetPage);
      expect(JSON.stringify(mail)).not.toContain(NEW_PASSWORD);
      expect(await waitForNotification(user)).not.toBeNull();
    });

    it("test_resetPassword_securityAlertsOff_stillSendsEmail", async () => {
      const user = await createTestUser({ notification_preferences: { security_alerts: false } });
      const { code } = await requestReset(user);
      EmailService.sendTemplateEmail.mockClear();

      await reset({ email: user.email, code }).expect(200);

      expect(EmailService.sendTemplateEmail).toHaveBeenCalledTimes(1);
    });

    it("test_resetPassword_wrongCode_sendsNoEmail", async () => {
      const user = await createTestUser();
      const { code } = await requestReset(user);
      EmailService.sendTemplateEmail.mockClear();

      await reset({ email: user.email, code: wrongCode(code) }).expect(400);

      expect(EmailService.sendTemplateEmail).not.toHaveBeenCalled();
    });

    it("test_resetPassword_emailFails_stillChangesPassword", async () => {
      const user = await createTestUser();
      const { code } = await requestReset(user);
      EmailService.sendTemplateEmail.mockRejectedValue(new Error("mail server not reachable"));

      await reset({ email: user.email, code }).expect(200);

      await request(app).post("/api/v1/auth/login").send({ email: user.email, password: NEW_PASSWORD }).expect(200);
    });

    it.each([{}, { email: "test@example.com" }, { email: "test@example.com", code: "1234" }])(
      "test_resetPassword_incompleteRequest_%j_isRefused",
      async (body) => {
        await reset(body).expect(400);
      }
    );
  });

  describe("Mobile platform — X-Platform: mobile token delivery", () => {
    const password = "TestPass@123!";

    it("test_login_mobile_platform: should return tokens in body when X-Platform is mobile", async () => {
      const user = await createTestUser({ password });

      const response = await request(app)
        .post("/api/v1/auth/login")
        .set("X-Platform", "mobile")
        .send({ email: user.email, password })
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.accessToken).toBeDefined();
      expect(response.body.data.refreshToken).toBeDefined();
      expect(response.body.data.user).toBeDefined();
    });

    it("test_register_mobile_platform: should return tokens in body when X-Platform is mobile", async () => {
      const response = await request(app)
        .post("/api/v1/auth/register")
        .set("X-Platform", "mobile")
        .send({ name: "Mobile User", email: "mobile@example.com", password: "TestPass@123!" })
        .expect(201);

      expect(response.body.success).toBe(true);
      expect(response.body.data.accessToken).toBeDefined();
      expect(response.body.data.refreshToken).toBeDefined();
    });

    it("test_refresh_mobile_header_token: should accept X-Refresh-Token header and return tokens in body", async () => {
      const user = await createTestUser({ password });

      const loginRes = await request(app)
        .post("/api/v1/auth/login")
        .set("X-Platform", "mobile")
        .send({ email: user.email, password })
        .expect(200);

      const { refreshToken } = loginRes.body.data;

      const response = await request(app)
        .post("/api/v1/auth/refresh")
        .set("X-Platform", "mobile")
        .set("X-Refresh-Token", refreshToken)
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.accessToken).toBeDefined();
      expect(response.body.data.refreshToken).toBeDefined();
    });

    it("test_login_web_contract_unchanged: should not return tokens in body without X-Platform header", async () => {
      const user = await createTestUser({ password });

      const response = await request(app).post("/api/v1/auth/login").send({ email: user.email, password }).expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.accessToken).toBeUndefined();
      expect(response.body.data.refreshToken).toBeUndefined();
      expect(response.body.data.user).toBeDefined();
    });

    it("test_update_password_mobile_platform: should return tokens in body when X-Platform is mobile", async () => {
      const user = await createTestUser({ password });
      const authHeader = getAuthHeader(user);

      const response = await request(app)
        .put("/api/v1/auth/password")
        .set(authHeader)
        .set("X-Platform", "mobile")
        .send({ currentPassword: password, newPassword: "NewPass@456!" })
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.accessToken).toBeDefined();
      expect(response.body.data.refreshToken).toBeDefined();
    });

    it("test_reset_password_mobile_platform: should return tokens in body when X-Platform is mobile", async () => {
      const user = await createTestUser();
      const resetToken = user.getResetPasswordToken();
      await user.save({ validateBeforeSave: false });

      const response = await request(app)
        .put("/api/v1/auth/reset-password")
        .set("X-Platform", "mobile")
        .send({ token: resetToken, password: "NewPass@456!" })
        .expect(200);

      expect(response.body.success).toBe(true);
      expect(response.body.data.accessToken).toBeDefined();
      expect(response.body.data.refreshToken).toBeDefined();
    });
  });
});
