import { expect, it } from "vitest";

import { ThrottleUtils } from "@shared-utils/utils";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

it("test_batchCalls_burst_runsOnceNowAndOnceLater", async () => {
  const calls = [];
  const batched = ThrottleUtils.batchCalls((values) => calls.push(values), 50);

  batched(["files"]);
  batched(["files", "quota"]);
  batched(["quota"]);
  expect(calls).toEqual([["files"]]);

  await wait(80);
  expect(calls).toEqual([["files"], ["files", "quota"]]);

  await wait(80);
  batched(["files"]);
  expect(calls).toHaveLength(3);
});
