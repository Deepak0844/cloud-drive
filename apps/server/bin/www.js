import http from "http";
import mongoose from "mongoose";
import app from "#app";

// Config
import Env from "#config/env.js";

// Constants
import { HealthConfig } from "#constants/generalConstants.js";

// Services
import SocketService from "#services/socketService.js";

// Utils
import HlsSessionUtils from "#utils/hlsSessionUtils.js";
import logger from "#utils/logger.js";

/**
 * Get port from environment and store in Express.
 */
const port = normalizePort(Env.PORT);
app.set("port", port);

/**
 * Create HTTP server.
 */
const server = http.createServer(app);

// Initialize Socket.io
SocketService.init(server);

/**
 * Listen on provided port, on all network interfaces.
 */
server.listen(port);
server.on("error", onError);
server.on("listening", onListening);

process.once("SIGTERM", shutDown); // sent by Docker
process.once("SIGINT", shutDown);

/**
 * Normalize a port into a number, string, or false.
 */
function normalizePort(val) {
  const port = parseInt(val, 10);

  if (isNaN(port)) {
    // named pipe
    return val;
  }

  if (port >= 0) {
    // port number
    return port;
  }

  return false;
}

/**
 * Event listener for HTTP server "error" event.
 */

function onError(error) {
  if (error.syscall !== "listen") {
    throw error;
  }

  const bind = typeof port === "string" ? "Pipe " + port : "Port " + port;

  // handle specific listen errors with friendly messages
  switch (error.code) {
    case "EACCES":
      logger.error(bind + " requires elevated privileges");
      process.exit(1);
      break;
    case "EADDRINUSE":
      logger.error(bind + " is already in use");
      process.exit(1);
      break;
    default:
      throw error;
  }
}

/**
 * Event listener for HTTP server "listening" event.
 */

function onListening() {
  const addr = server.address();
  const bind = typeof addr === "string" ? "pipe " + addr : "port " + addr.port;
  logger.info("Listening on " + bind);
}

/**
 * Stops taking requests, lets the running ones finish, then exits. An upload that is cut off continues
 * after the restart, because the received chunks are kept. Exits in any case, even if the database hangs.
 */

async function shutDown(signal) {
  logger.info(`${signal} received, shutting down`);
  // In development nothing should delay the restart after a code change
  const requestTimeout = Env.NODE_ENV === "production" ? HealthConfig.SHUTDOWN_TIMEOUT_MS : 0;
  setTimeout(() => server.closeAllConnections(), requestTimeout);
  setTimeout(() => {
    logger.error("Shutdown took too long");
    process.exit(1);
  }, requestTimeout + HealthConfig.SHUTDOWN_CLEANUP_MS);

  try {
    await Promise.all([HlsSessionUtils.killAllSessions(), SocketService.close()]);
    await mongoose.disconnect();
    logger.info("Shutdown complete");
  } catch (ex) {
    logger.error("Shutdown failed:", ex);
  }
  process.exit(0);
}
