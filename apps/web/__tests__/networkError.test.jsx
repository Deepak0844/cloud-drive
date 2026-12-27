import { cleanup, render } from "@testing-library/react";
import React from "react";
import { toast } from "sonner";
import { afterEach, describe, expect, it } from "vitest";

import { Toaster } from "@components/ui/sonner";
import baseApi from "@services/api/api";
import { authApi } from "@services/api/authApi";
import { quotaApi } from "@services/api/quotaApi";
import { store } from "@store/index";

import { startApiServer } from "./apiServer";

describe("Message for a lost connection", () => {
  let server;

  afterEach(async () => {
    toast.dismiss();
    cleanup();
    store.dispatch(baseApi.util.resetApiState());
    await server.close();
  });

  it("test_errorMiddleware_severalRequestsWithoutConnection_showsOneMessage", async () => {
    server = await startApiServer(() => server.closeConnections());
    render(<Toaster />);

    await Promise.all([
      store.dispatch(authApi.endpoints.getMe.initiate()),
      store.dispatch(quotaApi.endpoints.getQuotaUsage.initiate()),
      store.dispatch(quotaApi.endpoints.getQuotaBreakdown.initiate()),
    ]);
    await expect.poll(() => document.querySelectorAll("[data-sonner-toast]").length).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 200)); // further messages would arrive by now

    expect([...document.querySelectorAll("[data-sonner-toast] [data-title]")].map((t) => t.textContent)).toEqual([
      "Network Error",
    ]);
  });
});
