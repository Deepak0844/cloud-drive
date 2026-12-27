// Constants
import { STORAGE_KEYS } from "@shared-constants/constants";

// Utils
import { LocalStorageUtils } from "@shared-utils/utils";

const LAST_USER_ID_KEY = "lastUserId";

/**
 * Authentication and Authorization related Utilities.
 * With cookie-based auth the JWT lives in an HttpOnly cookie managed by the
 * browser — it is never accessible to JavaScript. Only the user's profile
 * object is stored in localStorage for UI purposes (role, name, etc.).
 */

function isUserAuthenticated() {
  // Cookie validity is enforced by the server on every request.
  // On the client side, we infer the session is alive if the user object exists.
  // If the cookie has expired the next API call returns 401 and the error
  // middleware clears the session and redirects to login.
  const user = LocalStorageUtils.get(STORAGE_KEYS.USER);
  return !!user;
}

/**
 * Stores the logged-in user's profile in localStorage (for UI use only — NOT the token).
 */
function storeUserInfoInLocalStorage(data) {
  const { name, role, email, _id, id } = data.user || data;
  const user = {
    id: _id || id,
    name,
    role,
    email,
  };
  if (user && user.id) {
    LocalStorageUtils.set(STORAGE_KEYS.USER, user);
  }
}

function clearSession() {
  const userId = getUserId();
  // Kept for this tab only, to recognise at the next sign-in whether the same user is back
  if (userId) sessionStorage.setItem(LAST_USER_ID_KEY, userId);
  LocalStorageUtils.remove(STORAGE_KEYS.USER);
}

/**
 * Checks if the signed-in user is not the one whose session ended in this tab before.
 */
function isOtherUserThanBefore() {
  const lastUserId = sessionStorage.getItem(LAST_USER_ID_KEY);
  return lastUserId !== null && lastUserId !== getUserId();
}

/**
 * Returns the current user's role from localStorage, or null if not found.
 */
function getUserRole() {
  const user = LocalStorageUtils.get(STORAGE_KEYS.USER);
  return user?.role ?? null;
}

/**
 * Returns the current user's id from localStorage, or null if not found.
 */
function getUserId() {
  const user = LocalStorageUtils.get(STORAGE_KEYS.USER);
  return user?.id ?? null;
}

/**
 * Checks if the current user has the given role.
 */
function isRole(role) {
  return getUserRole() === role;
}

const AuthUtils = {
  isUserAuthenticated,
  storeUserInfoInLocalStorage,
  clearSession,
  getUserRole,
  isOtherUserThanBefore,
  isRole,
};

export default AuthUtils;
