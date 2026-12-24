import multer from "multer";

// Constants
import { ErrorMessages } from "#constants/generalConstants.js";
import { HttpStatus } from "@shared-constants/constants";

const MONGO_DUPLICATE_KEY = 11000; // a unique index was violated

/**
 * Custom Error class for operational errors.
 */
export class AppError extends Error {
  /**
   * @param {string} message - Error message
   * @param {number} statusCode - HTTP status code
   * @param {Array<{field: string, message: string}>} [errors=[]] - Field-level errors
   */
  constructor(message, statusCode = 500, errors = []) {
    super(message);
    this.statusCode = statusCode;
    this.status = statusCode; // For compatibility with middlewares looking for .status
    this.isOperational = true;
    this.errors = errors;

    Error.captureStackTrace(this, this.constructor);
  }
}

/**
 * Returns what a client may know about an error. The message of an unexpected error can contain storage
 * paths, so it is replaced and belongs in the log only.
 *
 * @param {Error} err
 * @returns {{status: number, message: string, errors: Array}}
 */
export function toClientError(err) {
  if (err.code === MONGO_DUPLICATE_KEY) {
    return { status: HttpStatus.CONFLICT, message: ErrorMessages.NAME_ALREADY_EXISTS, errors: [] };
  }
  if (err instanceof multer.MulterError) {
    const isTooLarge = err.code === "LIMIT_FILE_SIZE";
    const status = isTooLarge ? HttpStatus.PAYLOAD_TOO_LARGE : HttpStatus.BAD_REQUEST;
    return { status, message: err.message, errors: [] };
  }
  const status = err.status || err.statusCode;
  return status
    ? { status, message: err.message, errors: err.errors || [] }
    : { status: HttpStatus.INTERNAL_SERVER_ERROR, message: ErrorMessages.SERVER_ERROR, errors: [] };
}
