import { rateLimit } from "express-rate-limit";

// Config
import Env from "#config/env.js";

// Constants
import { ErrorMessages } from "#constants/generalConstants.js";
import { HttpStatus } from "@shared-constants/constants";

// Utils
import { AppError } from "#utils/errorUtils.js";

/**
 * Stops someone with a stolen session from guessing the current password. Counts failed requests that
 * contain a password, per user, so a change of the IP address does not help. Place it after `protect`.
 */
const passwordAttemptLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: () => (Env.NODE_ENV === "production" ? 10 : 200),
  keyGenerator: (req) => req.user.id,
  skip: (req) => !req.body.currentPassword,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, _res, next) =>
    next(new AppError(ErrorMessages.TOO_MANY_PASSWORD_ATTEMPTS, HttpStatus.TOO_MANY_REQUESTS)),
});

export default passwordAttemptLimiter;
