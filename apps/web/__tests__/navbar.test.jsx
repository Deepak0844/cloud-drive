import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Navbar from "@components/layout/Navbar";
import { store } from "@store/index";

import { startApiServer } from "./apiServer";

describe("Navbar", () => {
  let server;

  beforeEach(async () => {
    server = await startApiServer(() => ({ data: [], pagination: { page: 1, hasNext: false } }));
  });

  afterEach(async () => {
    cleanup();
    await server.close();
  });

  it("test_Navbar_phone_menuButtonHasIconAndOpensMenu", () => {
    const setDrawerVisible = vi.fn();
    render(
      <Provider store={store}>
        <MemoryRouter>
          <Navbar isMobile setDrawerVisible={setDrawerVisible} />
        </MemoryRouter>
      </Provider>
    );

    const button = screen.getByRole("button", { name: "Open menu" });
    fireEvent.click(button);

    expect(button.querySelector("svg")).toBeTruthy();
    expect(setDrawerVisible).toHaveBeenCalledWith(true);
  });
});
