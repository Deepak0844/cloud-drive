import path from "path";
import { fileURLToPath } from "url";
import cors from "cors";
import cookieParser from "cookie-parser";
import express from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import createError from "http-errors";

// Database connection
import connectToDatabase from "#config/db.js";

// Config
import Env from "#config/env.js";

// Constants
import { ErrorMessages } from "#constants/generalConstants.js";
import { HttpStatus } from "@shared-constants/constants";

// Utils
import CronUtils from "#utils/cronUtils.js";
import { toClientError } from "#utils/errorUtils.js";
import HealthUtils from "#utils/healthUtils.js";
import logger from "#utils/logger.js";
import ResponseUtils from "#utils/responseUtils.js";

// Middlewares
import asyncHandler from "#middlewares/asyncHandler.js";
import sanitizeMongo from "#middlewares/sanitizeMongo.js";
import { issueCsrfToken, verifyCsrf } from "#middlewares/csrf.js";

// Routes
import authRoutes from "#routes/authRoutes.js";
import fileRoutes from "#routes/fileRoutes.js";
import folderRoutes from "#routes/folderRoutes.js";
import trashRoutes from "#routes/trashRoutes.js";
import quotaRoutes from "#routes/quotaRoutes.js";
import adminRoutes from "#routes/adminRoutes.js";
import itemRoutes from "#routes/itemRoutes.js";
import notificationRoutes from "#routes/notificationRoutes.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Create Express app
const app = express();

// Resolve req.ip from X-Forwarded-For so rate limits apply per client, not per proxy
app.set("trust proxy", Env.TRUST_PROXY_HOPS);

// Base URL for API routes
const baseUrl = "/api/v1";

// Connect to MongoDB (skip during testing as tests handle their own connection)
if (Env.NODE_ENV !== "test") {
  connectToDatabase().catch(() => process.exit(1)); // Docker starts the server again
}

// Security Middlewares
const isProd = Env.NODE_ENV === "production";
const cspDirectives = {
  ...helmet.contentSecurityPolicy.getDefaultDirectives(),
  "frame-ancestors": isProd ? ["'self'"] : ["'self'", "http://localhost:*"],
};
if (!isProd) {
  cspDirectives["upgrade-insecure-requests"] = null; // allow http only in local dev
}
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    contentSecurityPolicy: { directives: cspDirectives },
  })
);

// CORS — restrict to allowed origins (must come before rate limiter so preflight doesn't consume slots)
const allowedOrigins = Env.ALLOWED_ORIGINS
  ? Env.ALLOWED_ORIGINS.split(",").map((o) => o.trim())
  : ["http://localhost:3000", "http://localhost:9001"];

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (e.g. mobile apps, curl, server-to-server)
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(createError(HttpStatus.FORBIDDEN, `CORS: Origin '${origin}' not allowed`));
      }
    },
    credentials: true,
  })
);

// Rate Limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 3000, // a photo grid alone needs one request per thumbnail
  // Uploads have their own limiter below, and health checks must never be refused
  skip: (req) => req.path.startsWith(`${baseUrl}/files/upload`) || req.path === `${baseUrl}/health`,
  standardHeaders: true, // Return rate limit info in `RateLimit-*` headers
  legacyHeaders: false, // Disable the `X-RateLimit-*` headers
  message: "Too many requests from this IP, please try again after 15 minutes",
});

// Upload specific limiter (much higher limit for chunked uploads)
const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40000, // 10000 chunks per 15 min (allows ~100GB per 15 min at 10MB chunk size)
  standardHeaders: true,
  legacyHeaders: false,
  message: "Upload limit reached, please pause and resume later",
});

// Strict per-IP limiter for login — brute-force protection
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Env.NODE_ENV === "production" ? 10 : 200,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: "Too many login attempts from this IP, please try again after 15 minutes",
});

// Account creation and password resets send email and are common abuse targets
const accountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Env.NODE_ENV === "production" ? 20 : 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: "Too many attempts from this IP, please try again after 15 minutes",
});

// view engine setup
app.set("views", path.join(__dirname, "views"));
app.set("view engine", "pug");

app.use(limiter); // Apply global limiter
app.use(`${baseUrl}/files/upload`, uploadLimiter); // Apply upload-specific limiter
app.use(`${baseUrl}/auth/login`, loginLimiter); // Apply login brute-force limiter
app.use(
  [`${baseUrl}/auth/register`, `${baseUrl}/auth/forgot-password`, `${baseUrl}/auth/reset-password`],
  accountLimiter
);

// Logging Middleware (Pino)
function logRequest(req, res, next) {
  logger.info(`${req.method} ${req.url}`);
  next();
}
app.use(logRequest);

app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());
app.use(sanitizeMongo);
app.get(`${baseUrl}/csrf-token`, issueCsrfToken); // must precede verifyCsrf
app.use(verifyCsrf);
app.use(express.static(path.join(__dirname, "public")));

// Routes
app.use(`${baseUrl}/auth`, authRoutes);
app.use(`${baseUrl}/files`, fileRoutes);
app.use(`${baseUrl}/folders`, folderRoutes);
app.use(`${baseUrl}/trash`, trashRoutes);
app.use(`${baseUrl}/quota`, quotaRoutes);
app.use(`${baseUrl}/admin`, adminRoutes);
app.use(`${baseUrl}/items`, itemRoutes);
app.use(`${baseUrl}/notifications`, notificationRoutes);

// Initialize Cron Jobs (skip during testing)
if (Env.NODE_ENV !== "test") {
  CronUtils.initCronJobs();
}

// Base route
app.get("/", (req, res) => {
  ResponseUtils.success(res, { message: "Cloud Drive API is running", version: "0.0.1" });
});

// Health check endpoint
app.get(
  `${baseUrl}/health`,
  asyncHandler(async (req, res) => {
    const problems = await HealthUtils.findProblems();
    if (problems.length > 0) {
      return res.status(HttpStatus.SERVICE_UNAVAILABLE).json({ status: "error", problems });
    }
    return res.status(HttpStatus.OK).json({ status: "ok", message: "Server is healthy" });
  })
);

// catch 404 and forward to error handler
app.use((_req, _res, next) => {
  next(createError(HttpStatus.NOT_FOUND, ErrorMessages.RESOURCE_NOT_FOUND));
});

// error handler
app.use((err, req, res, _next) => {
  const { status, message, errors } = toClientError(err);
  const summary = `${status} - ${message} - ${req.originalUrl} - ${req.method} - ${req.ip}`;
  if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
    logger.error(summary, err);
  } else {
    logger.warn(summary);
  }

  ResponseUtils.error(res, message, status, errors);
});

export default app;
