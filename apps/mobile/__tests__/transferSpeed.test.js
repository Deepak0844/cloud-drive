import { describe, expect, it } from "vitest";
import { addSample, getSecondsLeft, getSpeed } from "@lib/transferSpeed";

const MB = 1024 * 1024;

describe("transferSpeed", () => {
  it("gives 5 MB/s for 10 MB in 2 seconds", () => {
    const samples = addSample([{ time: 0, bytes: 0 }], { time: 2000, bytes: 10 * MB });
    expect(getSpeed(samples)).toBe(5 * MB);
  });
  it("drops samples older than 5 seconds", () => {
    const samples = addSample([{ time: 0, bytes: 0 }], { time: 5001, bytes: MB });
    expect(samples).toEqual([{ time: 5001, bytes: MB }]);
  });
  it("gives no speed for one sample", () => expect(getSpeed([{ time: 0, bytes: 0 }])).toBeNull());
  it("gives 4 seconds for 20 MB at 5 MB/s", () => expect(getSecondsLeft(5 * MB, 20 * MB)).toBe(4));
  it("gives no time left at speed 0", () => expect(getSecondsLeft(0, MB)).toBeNull());
});
