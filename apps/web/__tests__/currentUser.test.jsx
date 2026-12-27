import { cleanup, renderHook } from "@testing-library/react";
import React from "react";
import { Provider } from "react-redux";
import { afterEach, describe, expect, it } from "vitest";

import { Roles } from "@shared-constants/constants";
import { useCurrentUser } from "@hooks/useCurrentUser";
import baseApi from "@services/api/api";
import { store } from "@store/index";

import { startApiServer } from "./apiServer";

describe("useCurrentUser", () => {
  let server;

  afterEach(async () => {
    cleanup();
    store.dispatch(baseApi.util.resetApiState());
    await server.close();
  });

  it("test_useCurrentUser_signedIn_returnsTheProfileFromTheServer", async () => {
    server = await startApiServer(() => ({ data: { _id: "u1", name: "New Name", role: Roles.ADMIN } }));
    const { result } = renderHook(() => useCurrentUser(), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

    await expect.poll(() => result.current.user?.name).toBe("New Name");
    expect(result.current.isAdmin).toBe(true);
  });
});
