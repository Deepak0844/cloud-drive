import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MotionGlobalConfig } from "framer-motion";
import React from "react";
import { Provider } from "react-redux";
import { RouterProvider, createMemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Roles } from "@shared-constants/constants";
import PageUrls from "@constants/pageUrls";
import ErrorPage from "@pages/ErrorPage";
import { MainRoutes } from "@routes/MainRoutes";
import { store } from "@store/index";
import AuthUtils from "@utils/authUtils";

import { startApiServer } from "./apiServer";

// Stands for page code that is gone after an update; the test build has no separate code files to remove
vi.mock("@pages/PhotosPage", () => {
  throw new TypeError("Failed to fetch dynamically imported module");
});

// Stands for a slow connection
vi.mock("@pages/TrashPage", async () => {
  await new Promise((resolve) => setTimeout(resolve, 500));
  return { default: () => <p>Trash is open</p> };
});

MotionGlobalConfig.skipAnimations = true;

describe("Opening a page", () => {
  let server;
  let finishUpload;

  beforeEach(async () => {
    const uploadFinished = new Promise((resolve) => {
      finishUpload = resolve;
    });
    server = await startApiServer(async ({ path }) => {
      if (path.endsWith("/files/upload")) await uploadFinished;
      if (path.endsWith("/quota/usage")) return { data: { percentage: 1, used_bytes: 1, quota_bytes: 100 } };
      return { data: [], pagination: { page: 1, hasNext: false } };
    });
    AuthUtils.storeUserInfoInLocalStorage({ id: "u1", name: "Test", email: "test@example.com", role: Roles.USER });
  });

  afterEach(async () => {
    finishUpload();
    cleanup();
    localStorage.clear();
    await server.close();
  });

  function openApp() {
    const router = createMemoryRouter([{ path: "/", errorElement: <ErrorPage />, children: [MainRoutes] }], {
      initialEntries: [PageUrls.MyFilesPage],
    });
    const { container } = render(
      <Provider store={store}>
        <RouterProvider router={router} />
      </Provider>
    );
    return { router, container };
  }

  it("test_MainRoutes_slowPage_showsLoader", async () => {
    const { router, container } = openApp();
    await expect.poll(() => container.querySelector('input[type="file"]'), { timeout: 5000 }).toBeTruthy();

    router.navigate(PageUrls.TrashPage);

    expect(await screen.findByLabelText("Loading page", {}, { timeout: 400 })).toBeTruthy();
    expect(await screen.findByText("Trash is open", {}, { timeout: 3000 })).toBeTruthy();
  }, 15000);

  it("test_MainRoutes_pageCodeMissing_uploadContinuesAndOtherPagesOpen", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); // React reports the error this test causes
    const uploads = () => server.requests.filter((r) => r.startsWith("POST") && r.endsWith("/files/upload"));
    const { router, container } = openApp();
    await expect.poll(() => container.querySelector('input[type="file"]'), { timeout: 5000 }).toBeTruthy();
    fireEvent.change(container.querySelector('input[type="file"]'), {
      target: { files: [new File(["hello"], "hello.txt")] },
    });
    await expect.poll(uploads).toHaveLength(1);

    await router.navigate(PageUrls.PhotosPage);

    expect(await screen.findByText("This page could not be opened")).toBeTruthy();
    expect(screen.getByText("hello.txt")).toBeTruthy();

    await router.navigate(PageUrls.FavoritesPage);
    await expect.poll(() => screen.queryByText("This page could not be opened")).toBeNull();
    finishUpload();
    await expect.poll(() => screen.queryByText("hello.txt"), { timeout: 5000 }).toBeNull(); // removed when done
    expect(uploads()).toHaveLength(1);
  }, 15000);
});
