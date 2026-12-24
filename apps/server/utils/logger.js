import pino from "pino";

// Config
import Env from "#config/env.js";

/**
 * Pino ignores values that follow the message, so logger.error("Failed:", err) would lose the error.
 * This adds them: an error with its stack, anything else as text.
 */
function logMethod(args, method) {
  const [message, detail] = args;
  if (typeof message === "string" && detail instanceof Error) {
    method.call(this, { err: detail }, message);
  } else if (typeof message !== "string" || args.length < 2 || message.includes("%s")) {
    method.apply(this, args);
  } else {
    method.call(this, `${message} ${detail}`);
  }
}

// Logger
const logger = pino({
  hooks: { logMethod },
  transport: {
    target: "pino-pretty",
    options: {
      colorize: true,
      translateTime: "SYS:dd-mm-yyyy HH:MM:ss",
      ignore: "pid,hostname",
    },
  },
  level: Env.LOG_LEVEL,
});

export default logger;
