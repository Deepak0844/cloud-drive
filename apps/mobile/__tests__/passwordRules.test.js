import { describe, expect, it } from "vitest";

import { getPasswordError } from "@utils/passwordRules";

describe("getPasswordError", () => {
  it("accepts a password the server accepts", () => expect(getPasswordError("Longenough1!")).toBeNull());

  it("refuses 11 characters", () => expect(getPasswordError("Longenoug1!")).toMatch(/at least 12/));

  it.each(["longenough1!", "Longenough!!", "Longenough11"])("refuses %s", (password) =>
    expect(getPasswordError(password)).toMatch(/uppercase letter, one number/)
  );
});
