import { cleanup, render, screen } from "@testing-library/react";
import { MotionGlobalConfig } from "framer-motion";
import React from "react";
import { Provider } from "react-redux";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";

import { Roles } from "@shared-constants/constants";
import PageUrls from "@constants/pageUrls";
import ErrorPage from "@pages/ErrorPage";
import { MainRoutes } from "@routes/MainRoutes";
import baseApi from "@services/api/api";
import { store } from "@store/index";
import AuthUtils from "@utils/authUtils";

import { startApiServer } from "./apiServer";

MotionGlobalConfig.skipAnimations = true;

describe("Settings page", () => {
  let server;

  afterEach(async () => {
    cleanup();
    store.dispatch(baseApi.util.resetApiState());
    localStorage.clear();
    await server.close();
  });

  async function openSettings(role) {
    const user = { id: "u1", name: "Test", email: "test@example.com", role };
    server = await startApiServer(({ path }) => {
      if (path.endsWith("/auth/me")) return { data: user };
      if (path.endsWith("/quota/usage")) return { data: { percentage: 1, used_bytes: 1, quota_bytes: 100 } };
      return { data: [], pagination: { page: 1, hasNext: false } };
    });
    AuthUtils.storeUserInfoInLocalStorage(user);
    const router = createMemoryRouter(
      [
        {
          path: "/",
          errorElement: <ErrorPage />,
          children: [MainRoutes, { path: PageUrls.ErrorPage, element: <ErrorPage /> }],
        },
      ],
      { initialEntries: [PageUrls.SettingsPage] }
    );
    render(
      <Provider store={store}>
        <RouterProvider router={router} />
      </Provider>
    );
  }

  it("test_SettingsPage_admin_opensWithoutStorage", async () => {
    await openSettings(Roles.ADMIN);

    expect(await screen.findByText("Change Password", {}, { timeout: 5000 })).toBeTruthy();
    expect(await screen.findByDisplayValue("test@example.com")).toBeTruthy();
    expect(screen.getByText("Security Alerts")).toBeTruthy();
    expect(screen.queryByText("Storage Alerts")).toBeNull();
    expect(screen.queryByText("Storage Overview")).toBeNull();
    expect(server.requests.filter((r) => r.includes("/quota/"))).toEqual([]);
  }, 15000);

  it("test_SettingsPage_admin_isLastInMenu", async () => {
    await openSettings(Roles.ADMIN);

    const links = await screen.findAllByRole("link", {}, { timeout: 5000 });

    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      PageUrls.AdminPage,
      PageUrls.AdminUsersPage,
      PageUrls.AdminQuotaPage,
      PageUrls.SettingsPage,
    ]);
  }, 15000);

  it("test_SettingsPage_user_showsStorage", async () => {
    await openSettings(Roles.USER);

    expect(await screen.findByText("Storage Overview", {}, { timeout: 5000 })).toBeTruthy();
    expect(await screen.findByText("Request Quota Increase")).toBeTruthy();
    expect(screen.getByText("Storage Alerts")).toBeTruthy();
  }, 15000);
});
