import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MotionGlobalConfig } from "framer-motion";
import React from "react";
import { Provider } from "react-redux";
import { Outlet, RouterProvider, createBrowserRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";

import { Roles } from "@shared-constants/constants";
import NavigationSetter from "@components/common/NavigationSetter";
import PageUrls from "@constants/pageUrls";
import ErrorPage from "@pages/ErrorPage";
import LoginPage from "@pages/LoginPage";
import { MainRoutes } from "@routes/MainRoutes";
import baseApi from "@services/api/api";
import { store } from "@store/index";
import AuthUtils from "@utils/authUtils";

import { startApiServer } from "./apiServer";

MotionGlobalConfig.skipAnimations = true;

const OPEN_FOLDER = `${PageUrls.MyFilesPage}?folder=f1`;

function Root() {
  return (
    <>
      <NavigationSetter />
      <Outlet />
    </>
  );
}

describe("Signing in after the session expired", () => {
  let server;

  afterEach(async () => {
    cleanup();
    store.dispatch(baseApi.util.resetApiState());
    localStorage.clear();
    sessionStorage.clear();
    await server.close();
  });

  it.each([
    [Roles.USER, Roles.USER, PageUrls.SettingsPage, PageUrls.SettingsPage],
    [Roles.ADMIN, Roles.ADMIN, PageUrls.AdminUsersPage, PageUrls.AdminUsersPage],
    [Roles.ADMIN, Roles.USER, PageUrls.AdminUsersPage, PageUrls.MyFilesPage],
    [Roles.USER, Roles.USER, OPEN_FOLDER, OPEN_FOLDER],
    [Roles.USER, Roles.USER, OPEN_FOLDER, PageUrls.MyFilesPage, "otherUser"],
    [Roles.USER, Roles.USER, OPEN_FOLDER, OPEN_FOLDER, "u1", "redirectedByThePageGuard"],
    [Roles.USER, Roles.USER, OPEN_FOLDER, PageUrls.MyFilesPage, "otherUser", "redirectedByThePageGuard"],
  ])(
    "test_login_expiredSessionOf_%s_nowSigningIn_%s_openedPage_%s_opens_%s",
    async (oldRole, newRole, openedPage, expectedPage, oldId = "u1", redirectedBy = "") => {
      const user = { id: "u1", name: "Test", email: "test@example.com", role: newRole };
      let isSignedIn = false;
      server = await startApiServer(({ path }) => {
        if (path.endsWith("/auth/login")) {
          isSignedIn = true;
          return { data: { user } };
        }
        if (!isSignedIn) return { status: 401 };
        if (path.endsWith("/auth/me")) return { data: user };
        if (path.endsWith("/quota/usage")) return { data: { percentage: 1, used_bytes: 1, quota_bytes: 100 } };
        return { data: [], pagination: { page: 1, hasNext: false } };
      });
      AuthUtils.storeUserInfoInLocalStorage({ ...user, id: oldId, role: oldRole });
      if (redirectedBy) AuthUtils.clearSession(); // the guard is the one that finds no user
      window.history.pushState({}, "", openedPage);
      const router = createBrowserRouter([
        {
          path: "/",
          element: <Root />,
          errorElement: <ErrorPage />,
          children: [
            MainRoutes,
            { path: PageUrls.LoginPage, element: <LoginPage /> },
            { path: PageUrls.ErrorPage, element: <ErrorPage /> },
          ],
        },
      ]);
      render(
        <Provider store={store}>
          <RouterProvider router={router} />
        </Provider>
      );

      await screen.findByPlaceholderText("email@example.com", {}, { timeout: 5000 });
      fireEvent.change(screen.getByPlaceholderText("email@example.com"), { target: { value: user.email } });
      fireEvent.change(screen.getByPlaceholderText("••••••••"), { target: { value: "TestPass@123!" } });
      fireEvent.click(screen.getByRole("button", { name: "Sign In" }));

      await expect.poll(() => window.location.pathname, { timeout: 5000 }).not.toBe(PageUrls.LoginPage);
      expect(window.location.pathname + window.location.search).toBe(expectedPage);
      router.dispose();
    },
    15000
  );
});
