// Models
import User from "#models/User.js";

// Services
import EmailService from "#services/emailService.js";
import NotificationService from "#services/notificationService.js";
import RefreshSessionService from "#services/refreshSessionService.js";

// Config
import config from "#config/env.js";

// Constants
import { ErrorMessages, NotificationMessages, AUTH_COOKIE_NAME, CookieConfig } from "#constants/generalConstants.js";
import { HttpStatus, Roles, NotificationTypes } from "@shared-constants/constants";

// Utils
import { AppError } from "#utils/errorUtils.js";
import CryptoUtils from "#utils/cryptoUtils.js";
import SecurityUtils from "#utils/securityUtils.js";
import logger from "#utils/logger.js";
import { clearRefreshCookie } from "#utils/authUtils.js";
import { sendSecurityEmail } from "#utils/securityEmailUtils.js";

// ─── Service Functions ────────────────────────────────────────────────────────

async function register(name, email, password) {
  const userExists = await User.findOne({ email });
  if (userExists) {
    throw new AppError(ErrorMessages.USER_ALREADY_EXISTS, HttpStatus.BAD_REQUEST, [
      { field: "email", message: ErrorMessages.USER_ALREADY_EXISTS },
    ]);
  }

  const { wrappedKey } = CryptoUtils.generateAndWrapUserKey();

  const user = await User.create({ name, email, password, encryption_key_wrapped: wrappedKey });

  EmailService.sendTemplateEmail({
    email: user.email,
    subject: NotificationMessages.WELCOME_SUBJECT,
    templateName: "welcome-email",
    plainTextMessage: `Welcome to Cloud Drive, ${user.name}! We're excited to have you on board.`,
    data: { userName: user.name, actionUrl: `${config.APP_BASE_URL}/my-files` },
  }).catch((err) => logger.error("[Welcome Email] Failed:", err));

  return user;
}

async function login(email, password, req) {
  const user = await User.findOne({ email }).select("+password");
  if (!user || !(await user.matchPassword(password))) {
    throw new AppError(ErrorMessages.INVALID_CREDENTIALS, HttpStatus.UNAUTHORIZED, [
      { field: "email", message: ErrorMessages.INVALID_CREDENTIALS },
      { field: "password", message: ErrorMessages.INVALID_CREDENTIALS },
    ]);
  }

  if (!user.is_active) {
    throw new AppError(ErrorMessages.ACCOUNT_DEACTIVATED, HttpStatus.FORBIDDEN);
  }

  sendSecurityEmail(
    user,
    NotificationMessages.NEW_LOGIN_TITLE,
    NotificationMessages.NEW_LOGIN_BODY,
    "login",
    SecurityUtils.getSessionMetadata(req)
  );

  NotificationService.createNotification(
    user._id,
    NotificationTypes.SECURITY_ALERT,
    "New Login Detected",
    "A new login was detected on your account. If this wasn't you, please change your password immediately."
  ).catch(() => {});

  return user;
}

async function getMe(userId, role) {
  const userDoc = await User.findById(userId);
  const user = userDoc.toObject();

  if (role !== Roles.ADMIN) {
    return user;
  }

  const { quota_bytes: _quota, used_bytes: _used, ...adminView } = user;
  return adminView;
}

async function assertCurrentPassword(userWithPassword, currentPassword = "") {
  if (!(await userWithPassword.matchPassword(currentPassword))) {
    throw new AppError(ErrorMessages.INCORRECT_PASSWORD, HttpStatus.BAD_REQUEST, [
      { field: "currentPassword", message: ErrorMessages.INCORRECT_PASSWORD },
    ]);
  }
}

/** Tells the owner that the password or address was changed. Not optional: a thief could switch it off first. */
function sendAccountChangeEmail(user, title, message, action = { actionUrl: null, actionLabel: null }) {
  EmailService.sendTemplateEmail({
    email: user.email,
    subject: title,
    templateName: "security-alert",
    plainTextMessage: message,
    data: {
      userName: user.name,
      alertTitle: title,
      alertMessage: message,
      alertType: "security",
      session: null,
      ...action,
    },
  }).catch((ex) => logger.error("[Account Email] Failed:", ex));
}

/** Tells the owner that the password was changed, in the settings or by a reset, and how to get the account back. */
function informAboutNewPassword(user) {
  NotificationService.createNotification(
    user._id,
    NotificationTypes.SECURITY_ALERT,
    "Password Changed",
    "Your account password was just changed. If this wasn't you, please contact support immediately."
  ).catch(() => {});

  const resetPage = `${config.APP_BASE_URL}/forgot-password`;
  sendAccountChangeEmail(
    user,
    "Your Cloud Drive password was changed",
    `The password of your account was just changed, and your devices have to sign in again. If this wasn't you, set a new password right away: ${resetPage}`,
    { actionUrl: resetPage, actionLabel: "Reset Password" }
  );
}

/**
 * Changes the profile. A new email address needs the current password: whoever controls the address can
 * reset the password. The old address is told about the change, and a reset link sent to it stops working.
 */
async function updateProfile(user, fields, currentPassword) {
  const isNewEmail = fields.email !== undefined && fields.email.toLowerCase() !== user.email;
  if (isNewEmail) {
    await assertCurrentPassword(await User.findById(user._id).select("+password"), currentPassword);
  }

  const changes = isNewEmail
    ? {
        $set: fields,
        $unset: {
          resetPasswordToken: "",
          resetPasswordExpire: "",
          resetPasswordCode: "",
          resetPasswordCodeAttempts: "",
        },
      }
    : { $set: fields };
  const updated = await User.findByIdAndUpdate(user._id, changes, { new: true, runValidators: true });
  if (isNewEmail) {
    sendAccountChangeEmail(user, NotificationMessages.EMAIL_CHANGED_TITLE, NotificationMessages.EMAIL_CHANGED_BODY);
  }
  return updated;
}

async function updatePassword(userId, currentPassword, newPassword, user) {
  const userWithPassword = user || (await User.findById(userId).select("+password"));

  await assertCurrentPassword(userWithPassword, currentPassword);

  userWithPassword.password = newPassword;
  await userWithPassword.save();
  await RefreshSessionService.revokeAllForUser(userWithPassword._id);

  informAboutNewPassword(userWithPassword);

  return userWithPassword;
}

async function forgotPassword(email) {
  const user = await User.findOne({ email });

  // Return silently to prevent email enumeration
  if (!user) {
    return null;
  }

  const resetToken = user.getResetPasswordToken();
  const resetCode = user.getResetPasswordCode();
  await user.save({ validateBeforeSave: false });

  const resetUrl = `${config.APP_BASE_URL}/reset-password?token=${resetToken}`;

  try {
    await EmailService.sendTemplateEmail({
      email: user.email,
      subject: "Reset your Cloud Drive password",
      templateName: "security-alert",
      plainTextMessage: `You requested a password reset. Visit the following link to reset your password: ${resetUrl}. In the phone app, enter this code instead: ${resetCode}. Both expire in 10 minutes. If you did not request this, please ignore this email.`,
      data: {
        userName: user.name,
        alertTitle: "Password Reset Request",
        alertMessage:
          "We received a request to reset the password for your Cloud Drive account. Click the button below to choose a new password. This link will expire in 10 minutes.",
        alertType: "security",
        actionUrl: resetUrl,
        resetCode,
        actionLabel: "Reset Password",
        session: null,
      },
    });
  } catch (ex) {
    logger.error("[ForgotPassword] Email send failed:", ex);
    user.clearPasswordReset();
    await user.save({ validateBeforeSave: false });
    throw new AppError(ErrorMessages.EMAIL_NOT_SENT, HttpStatus.INTERNAL_SERVER_ERROR);
  }
}

/** Sets a new password. The user proves the request with the token of the link, or with address and code. */
async function resetPassword({ token, email, code }, password) {
  const user = token ? await User.findByResetToken(token) : await User.findByResetCode(email, code);
  if (!user) {
    throw token
      ? new AppError(ErrorMessages.INVALID_TOKEN, HttpStatus.BAD_REQUEST)
      : new AppError(ErrorMessages.INVALID_RESET_CODE, HttpStatus.BAD_REQUEST, [
          { field: "code", message: ErrorMessages.INVALID_RESET_CODE },
        ]);
  }

  if (!user.is_active) {
    throw new AppError(ErrorMessages.ACCOUNT_DEACTIVATED, HttpStatus.FORBIDDEN);
  }

  user.password = password;
  user.clearPasswordReset();
  await user.save();
  await RefreshSessionService.revokeAllForUser(user._id);
  informAboutNewPassword(user);

  return user;
}

async function refreshAccessToken(plainToken) {
  if (!plainToken) {
    throw new AppError(ErrorMessages.INVALID_TOKEN, HttpStatus.UNAUTHORIZED);
  }

  const session = await RefreshSessionService.rotateSession(plainToken);
  const user = session && (await User.findById(session.userId));

  if (!user) {
    throw new AppError(ErrorMessages.INVALID_TOKEN, HttpStatus.UNAUTHORIZED);
  }

  if (user.is_active === false) {
    throw new AppError(ErrorMessages.ACCOUNT_DEACTIVATED, HttpStatus.FORBIDDEN);
  }

  return { user, refreshToken: session.token };
}

async function revokeRefreshToken(token) {
  try {
    await RefreshSessionService.revokeByToken(token);
  } catch (ex) {
    logger.error("[Auth] Failed to clear refresh token from DB:", ex);
  }
}

function clearAuthCookie(res) {
  res.clearCookie(AUTH_COOKIE_NAME, { httpOnly: CookieConfig.HTTP_ONLY, sameSite: CookieConfig.SAME_SITE });
  clearRefreshCookie(res);
}

function buildProfileUpdate(body) {
  const { name, email, notification_preferences } = body;
  const update = {};

  if (name !== undefined) {
    update.name = name;
  }
  if (email !== undefined) {
    update.email = email;
  }

  if (notification_preferences) {
    if (notification_preferences.email_notifications !== undefined) {
      update["notification_preferences.email_notifications"] = notification_preferences.email_notifications;
    }
    if (notification_preferences.storage_alerts !== undefined) {
      update["notification_preferences.storage_alerts"] = notification_preferences.storage_alerts;
    }
    if (notification_preferences.security_alerts !== undefined) {
      update["notification_preferences.security_alerts"] = notification_preferences.security_alerts;
    }
  }

  return update;
}

const AuthService = {
  register,
  login,
  getMe,
  updateProfile,
  updatePassword,
  forgotPassword,
  resetPassword,
  refreshAccessToken,
  revokeRefreshToken,
  clearAuthCookie,
  buildProfileUpdate,
  sendSecurityEmail,
};

export default AuthService;
