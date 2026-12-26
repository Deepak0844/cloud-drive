import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import crypto from "crypto";

// Config
import Env from "#config/env.js";

// Constants
import { Roles } from "@shared-constants/constants";
import { BCRYPT_COST } from "#constants/generalConstants.js";

const RESET_CODE_LENGTH = 8;
const MAX_RESET_CODE_ATTEMPTS = 5;

// The code is short, so it is hashed with a server secret: a plain hash could be reversed by trying all codes
function hashResetCode(userId, code) {
  return crypto.createHmac("sha256", Env.JWT_SECRET).update(`${userId}:${code}`).digest("hex");
}

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Name is required"],
      trim: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: {
      type: String,
      required: true,
      minlength: 12,
      select: false,
    },
    role: {
      type: String,
      enum: Object.values(Roles),
      default: Roles.USER,
    },
    is_active: {
      type: Boolean,
      default: true,
    },
    quota_bytes: {
      type: Number,
      default: Env.DEFAULT_QUOTA_BYTES,
      min: 0,
    },
    used_bytes: {
      type: Number,
      default: 0,
      min: 0,
    },
    push_tokens: [
      {
        type: String,
      },
    ],
    notification_preferences: {
      email_notifications: { type: Boolean, default: true },
      storage_alerts: { type: Boolean, default: true },
      security_alerts: { type: Boolean, default: true },
    },
    preferences: {},
    encryption_key_wrapped: {
      type: String,
      select: false,
    },
    resetPasswordToken: { type: String, select: false },
    resetPasswordExpire: { type: Date, select: false },
    resetPasswordCode: { type: String, select: false },
    resetPasswordCodeAttempts: { type: Number, select: false },
    // Issued before RefreshSession existed; only read, once, to move the device to a session
    refreshToken: {
      type: String,
      select: false,
    },
    refreshTokenExpire: {
      type: Date,
      select: false,
    },
  },
  { timestamps: true }
);

// Encrypt password using bcrypt
userSchema.pre("save", async function () {
  if (!this.isModified("password")) {
    return;
  }

  const salt = await bcrypt.genSalt(BCRYPT_COST);
  this.password = await bcrypt.hash(this.password, salt);
});

// Sign JWT and return
userSchema.methods.getSignedJwtToken = function () {
  return jwt.sign({ id: this._id }, Env.JWT_SECRET, {
    expiresIn: Env.JWT_EXPIRES_IN,
  });
};

// Match user entered password to hashed password in database
userSchema.methods.matchPassword = function (enteredPassword) {
  return bcrypt.compare(enteredPassword, this.password);
};

// Generate and hash password token
userSchema.methods.getResetPasswordToken = function () {
  // Generate token
  const resetToken = crypto.randomBytes(20).toString("hex");

  // Hash token and set to resetPasswordToken field
  this.resetPasswordToken = crypto.createHash("sha256").update(resetToken).digest("hex");

  // Set expire
  this.resetPasswordExpire = Date.now() + 10 * 60 * 1000; // 10 minutes

  return resetToken;
};

// Find user by plain reset password token
userSchema.statics.findByResetToken = function (resetToken) {
  // Hash token
  const hashedToken = crypto.createHash("sha256").update(resetToken).digest("hex");

  // Find user and check expiry
  return this.findOne({
    resetPasswordToken: hashedToken,
    resetPasswordExpire: { $gt: Date.now() },
  });
};

// Generate the code for the phone app. Expires together with the token, so call it after getResetPasswordToken
userSchema.methods.getResetPasswordCode = function () {
  const code = String(crypto.randomInt(10 ** RESET_CODE_LENGTH)).padStart(RESET_CODE_LENGTH, "0");
  this.resetPasswordCode = hashResetCode(this._id, code);
  this.resetPasswordCodeAttempts = 0;
  return code;
};

// Make the reset link and the code invalid
userSchema.methods.clearPasswordReset = function () {
  this.resetPasswordToken = undefined;
  this.resetPasswordExpire = undefined;
  this.resetPasswordCode = undefined;
  this.resetPasswordCodeAttempts = undefined;
};

// Find user by email address and plain reset code
userSchema.statics.findByResetCode = async function (email, code) {
  // Counted before the comparison and in one step, so requests sent at the same time get no extra attempts
  const user = await this.findOneAndUpdate(
    {
      email,
      resetPasswordExpire: { $gt: Date.now() },
      resetPasswordCodeAttempts: { $lt: MAX_RESET_CODE_ATTEMPTS },
    },
    { $inc: { resetPasswordCodeAttempts: 1 } },
    { new: true }
  ).select("+resetPasswordCode");
  if (!user) {
    return null;
  }

  const expected = Buffer.from(user.resetPasswordCode, "hex");
  const actual = Buffer.from(hashResetCode(user._id, code), "hex");
  return crypto.timingSafeEqual(expected, actual) ? user : null;
};

export default mongoose.model("User", userSchema);
