// Native modules
import crypto from "crypto";

// Models
import RefreshSession from "#models/RefreshSession.js";
import User from "#models/User.js";

// Constants
import { CookieConfig } from "#constants/generalConstants.js";

// A client that sends two refreshes at once (app and native uploader), or loses a response, may
// reuse the token it just rotated. Within this window that is normal; after it, it means theft.
const REUSE_GRACE_MS = 60 * 1000;

const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");
const newExpiry = () => new Date(Date.now() + CookieConfig.REFRESH_MAX_AGE_MS);

/**
 * Starts a session for one device.
 *
 * @param {string} userId
 * @param {string} family
 * @returns {Promise<string>} The plain refresh token
 */
async function createSession(userId, family = crypto.randomUUID()) {
  const token = crypto.randomBytes(40).toString("hex");
  await RefreshSession.create({
    user: userId,
    family,
    token_hash: hashToken(token),
    expires_at: newExpiry(),
  });
  return token;
}

/**
 * Swaps a refresh token for a new one.
 *
 * @param {string} token
 * @returns {Promise<{ userId: string, token: string }|null>} null when the token is not valid
 */
async function rotateSession(token) {
  const hash = hashToken(token);
  const nextToken = crypto.randomBytes(40).toString("hex");

  const session = await RefreshSession.findOneAndUpdate(
    { token_hash: hash, expires_at: { $gt: new Date() } },
    {
      token_hash: hashToken(nextToken),
      previous_token_hash: hash,
      rotated_at: new Date(),
      expires_at: newExpiry(),
    }
  );
  if (session) {
    return { userId: session.user, token: nextToken };
  }

  const reused = await RefreshSession.findOne({
    previous_token_hash: hash,
    expires_at: { $gt: new Date() },
  });
  if (reused) {
    if (Date.now() - reused.rotated_at.getTime() <= REUSE_GRACE_MS) {
      return {
        userId: reused.user,
        token: await createSession(reused.user, reused.family),
      };
    }
    await RefreshSession.deleteMany({ family: reused.family });
    return null;
  }

  // Tokens issued before sessions existed are stored on the user. Accept each one once.
  const user = await User.findOneAndUpdate(
    { refreshToken: hash, refreshTokenExpire: { $gt: new Date() } },
    { $unset: { refreshToken: 1, refreshTokenExpire: 1 } }
  );
  return user ? { userId: user._id, token: await createSession(user._id) } : null;
}

/** Signs out the device holding this token. */
async function revokeByToken(token) {
  const hash = hashToken(token);
  const session = await RefreshSession.findOne({
    $or: [{ token_hash: hash }, { previous_token_hash: hash }],
  });
  if (session) {
    await RefreshSession.deleteMany({ family: session.family });
  }
  await User.updateOne({ refreshToken: hash }, { $unset: { refreshToken: 1, refreshTokenExpire: 1 } });
}

/** Signs out every device, for example after a password change. */
async function revokeAllForUser(userId) {
  await RefreshSession.deleteMany({ user: userId });
  await User.updateOne({ _id: userId }, { $unset: { refreshToken: 1, refreshTokenExpire: 1 } });
}

const RefreshSessionService = {
  createSession,
  rotateSession,
  revokeByToken,
  revokeAllForUser,
};

export default RefreshSessionService;
