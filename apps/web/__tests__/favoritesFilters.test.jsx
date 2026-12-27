import { cleanup, render } from "@testing-library/react";
import { MotionGlobalConfig } from "framer-motion";
import React from "react";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";

import PageUrls from "@constants/pageUrls";
import FavoritesPage from "@pages/FavoritesPage";
import baseApi from "@services/api/api";
import { store } from "@store/index";

import { startApiServer } from "./apiServer";

MotionGlobalConfig.skipAnimations = true;

describe("Filters on the Favorites page", () => {
  let server;

  afterEach(async () => {
    cleanup();
    store.dispatch(baseApi.util.resetApiState());
    await server.close();
  });

  it.each(["/files", "/folders"])("test_FavoritesPage_filterChosen_isSentTo_%s", async (list) => {
    server = await startApiServer(() => ({ data: [], pagination: { page: 1, hasNext: false } }));
    render(
      <Provider store={store}>
        <MemoryRouter initialEntries={[`${PageUrls.FavoritesPage}?cat=image&min=1000`]}>
          <FavoritesPage />
        </MemoryRouter>
      </Provider>
    );
    const listRequest = () => server.requests.find((r) => r.split("?")[0].endsWith(list));

    await expect.poll(listRequest).toContain("isFavorite=true");
    expect(listRequest()).toContain("category=image");
    expect(listRequest()).toContain("minSize=1000");
  });
});
