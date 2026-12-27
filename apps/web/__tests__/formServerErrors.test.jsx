import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useFormServerErrors } from "@shared-hooks";

const UNREACHABLE = "The server can't be reached. Check your connection and try again.";

describe("useFormServerErrors", () => {
  afterEach(cleanup);

  it.each([
    ["phone app without a connection", { status: "NETWORK_ERROR", data: "Network Error" }, UNREACHABLE],
    ["web app without a connection", { status: undefined, data: "Network Error" }, UNREACHABLE],
    ["server stopped behind the proxy", { status: 502, data: "<html>502 Bad Gateway</html>" }, UNREACHABLE],
    ["message of the server", { status: 401, data: { message: "Invalid credentials" } }, "Invalid credentials"],
    ["plain text of the server", { status: 429, data: "Too many requests" }, "Too many requests"],
  ])("test_useFormServerErrors_%s", (_name, error, message) => {
    const setError = vi.fn();

    renderHook(() => useFormServerErrors(error, setError, { fallbackField: "password" }));

    expect(setError).toHaveBeenCalledExactlyOnceWith("password", { type: "server", message });
  });
});
