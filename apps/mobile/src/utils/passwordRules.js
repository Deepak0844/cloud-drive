const MIN_LENGTH = 12;
const COMPLEXITY = /^(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()\-_=+[\]{};':"\\|,.<>/?]).+$/;

/**
 * Same rules as the server (schemas/auth.schema.js).
 *
 * @param {string} password
 * @returns {string|null} the reason the password is refused, or null
 */
export function getPasswordError(password) {
  if (password.length < MIN_LENGTH) return `Password must be at least ${MIN_LENGTH} characters`;
  if (!COMPLEXITY.test(password)) {
    return "Password must contain at least one uppercase letter, one number, and one special character";
  }
  return null;
}
