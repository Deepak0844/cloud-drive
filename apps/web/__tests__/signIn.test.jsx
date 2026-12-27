import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MotionGlobalConfig } from "framer-motion";
import React from "react";
import { Provider } from "react-redux";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";

import { Roles } from "@shared-constants/constants";
import PageUrls from "@constants/pageUrls";
import ErrorPage from "@pages/ErrorPage";
import LoginPage from "@pages/LoginPage";
import { MainRoutes } from "@routes/MainRoutes";
import baseApi from "@services/api/api";
import { store } from "@store/index";

import { startApiServer } from "./apiServer";

MotionGlobalConfig.skipAnimations = true;

describe("Signing in from a link", () => {
  let server;

  afterEach(async () => {
    cleanup();
    store.dispatch(baseApi.util.resetApiState());
    localStorage.clear();
    await server.close();
  });

  it.each([
    [Roles.ADMIN, PageUrls.SettingsPage, PageUrls.SettingsPage],
    [Roles.ADMIN, PageUrls.AdminUsersPage, PageUrls.AdminUsersPage],
    [Roles.ADMIN, PageUrls.MyFilesPage, PageUrls.AdminPage],
    [Roles.USER, PageUrls.SettingsPage, PageUrls.SettingsPage],
  ])(
    "test_login_%s_openedLink_%s_opens_%s",
    async (role, link, expectedPage) => {
      const user = { id: "u1", name: "Test", email: "test@example.com", role };
      server = await startApiServer(({ path }) => {
        if (path.endsWith("/auth/login")) return { data: { user } };
        if (path.endsWith("/auth/me")) return { data: user };
        if (path.endsWith("/quota/usage")) return { data: { percentage: 1, used_bytes: 1, quota_bytes: 100 } };
        return { data: [], pagination: { page: 1, hasNext: false } };
      });
      const router = createMemoryRouter(
        [
          {
            path: "/",
            errorElement: <ErrorPage />,
            children: [
              MainRoutes,
              { path: PageUrls.LoginPage, element: <LoginPage /> },
              { path: PageUrls.ErrorPage, element: <ErrorPage /> },
            ],
          },
        ],
        { initialEntries: [link] }
      );
      render(
        <Provider store={store}>
          <RouterProvider router={router} />
        </Provider>
      );

      fireEvent.change(await screen.findByPlaceholderText("email@example.com"), { target: { value: user.email } });
      fireEvent.change(screen.getByPlaceholderText("••••••••"), { target: { value: "TestPass@123!" } });
      fireEvent.click(screen.getByRole("button", { name: "Sign In" }));

      await expect.poll(() => router.state.location.pathname, { timeout: 5000 }).not.toBe(PageUrls.LoginPage);
      expect(router.state.location.pathname).toBe(expectedPage);
    },
    15000
  );
});
