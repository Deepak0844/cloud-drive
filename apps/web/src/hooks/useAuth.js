// React core & third-party libraries
import { useState } from "react";
import { useNavigate } from "react-router-dom";

// Services (RTK Query hooks)
import { useLoginMutation, useLogoutMutation, useRegisterMutation } from "@services/api/authApi";

// Constants
import PageUrls from "@constants/pageUrls";
import { Roles } from "@shared-constants/constants";

// Utils
import AuthUtils from "@utils/authUtils";
import { TimeUtils } from "@shared-utils/utils";

const ADMIN_ONLY_PAGES = [PageUrls.AdminPage, PageUrls.AdminUsersPage, PageUrls.AdminQuotaPage];

/** The requested page, or the start page if this role can't open it. */
function allowedPage(role, requestedPage) {
  const isAdminOnly = ADMIN_ONLY_PAGES.includes(requestedPage);
  if (role === Roles.ADMIN) {
    return isAdminOnly || requestedPage === PageUrls.SettingsPage ? requestedPage : PageUrls.AdminPage;
  }
  return isAdminOnly ? PageUrls.MyFilesPage : requestedPage;
}

/**
 * The address to open after sign-in. The part after "?", such as the open folder, is kept only for the
 * requested page, and not if another user's session had expired there.
 */
function addressAfterLogin({ pathname: requestedPage, search = "" }) {
  const pathname = allowedPage(AuthUtils.getUserRole(), requestedPage);
  const isSearchKept = pathname === requestedPage && !AuthUtils.isOtherUserThanBefore();
  return { pathname, search: isSearchKept ? search : "" };
}

/**
 * Custom hook for Authentication related actions.
 * Centralizes login, logout, and registration with redirection logic.
 */
export function useAuth() {
  const navigate = useNavigate();

  // Mutations
  const [loginMutation, { isLoading: isLoginLoading, isError: isLoginError, error: loginError }] = useLoginMutation();
  const [logoutMutation, { isLoading: isLogoutLoading, isError: isLogoutError }] = useLogoutMutation();
  const [registerMutation, { isLoading: isRegisterLoading, isError: isRegisterError, error: registerError }] =
    useRegisterMutation();

  const [loginSuccess, setLoginSuccess] = useState(false);

  /**
   * Login Function.
   * On success, shows a toast, waits 1 seconds, then opens the page the user came from, if they can open it.
   */
  async function login(credentials, from = { pathname: PageUrls.MyFilesPage }, options = {}) {
    await loginMutation({ ...credentials, ...options }).unwrap();
    setLoginSuccess(true);
    await TimeUtils.delay(1000);
    navigate(addressAfterLogin(from), { replace: true });
  }

  /**
   * Register Function
   */
  async function register(userData, options = {}) {
    await registerMutation({ ...userData, ...options }).unwrap();
    navigate(PageUrls.LoginPage, { replace: true });
  }

  /**
   * Logout Function
   */
  async function logout() {
    try {
      await logoutMutation().unwrap();
      navigate(PageUrls.LoginPage, { replace: true });
    } catch (_err) {
      // Errors are surfaced via the hook's isLogoutError state
    }
  }

  return {
    login,
    logout,
    register,
    loginSuccess,
    isLoginLoading,
    isLogoutLoading,
    isRegisterLoading,
    isLoginError,
    isLogoutError,
    isRegisterError,
    loginError,
    registerError,
  };
}
