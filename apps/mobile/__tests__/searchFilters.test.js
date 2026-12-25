import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { filterFolders, presetToRange, toDateRange } from "@screens/search/components/searchFilters";

const DAY_MS = 864e5;

describe("toDateRange", () => {
  it("runs from the start of the first day to the end of the last", () => {
    expect(toDateRange(new Date(2026, 9, 1, 15, 30), new Date(2026, 9, 5, 8, 0))).toEqual({
      startDate: new Date(2026, 9, 1, 0, 0, 0, 0).toISOString(),
      endDate: new Date(2026, 9, 5, 23, 59, 59, 999).toISOString(),
    });
  });

  it("covers a whole day when both days are the same", () => {
    const { startDate, endDate } = toDateRange(new Date(2026, 9, 5, 20, 0), new Date(2026, 9, 5, 8, 0));
    expect(startDate).toBe(new Date(2026, 9, 5).toISOString());
    expect(endDate).toBe(new Date(2026, 9, 5, 23, 59, 59, 999).toISOString());
  });

  it("stays open on the side without a day", () => {
    expect(toDateRange(new Date(2026, 9, 1), null)).toEqual({ startDate: new Date(2026, 9, 1).toISOString() });
    expect(toDateRange(null, new Date(2026, 9, 1))).toEqual({
      endDate: new Date(2026, 9, 1, 23, 59, 59, 999).toISOString(),
    });
  });

  it("refuses an end before the start", () => {
    expect(toDateRange(new Date(2026, 9, 5), new Date(2026, 9, 4))).toBeNull();
  });
});

describe("presetToRange", () => {
  const now = new Date(2026, 9, 5, 12, 0);

  beforeEach(() => vi.useFakeTimers({ now }));
  afterEach(() => vi.useRealTimers());

  it.each([
    ["7d", 7],
    ["30d", 30],
  ])("%s ends now and starts %i days ago", (preset, days) => {
    expect(presetToRange(preset)).toEqual({
      startDate: new Date(now.getTime() - days * DAY_MS).toISOString(),
      endDate: now.toISOString(),
    });
  });

  it("year starts on January 1", () => {
    expect(presetToRange("year")).toEqual({
      startDate: new Date(2026, 0, 1).toISOString(),
      endDate: now.toISOString(),
    });
  });
});

describe("filterFolders", () => {
  const folders = [
    { id: "old", createdAt: new Date(2026, 8, 1).toISOString() },
    { id: "new", createdAt: new Date(2026, 9, 3).toISOString() },
  ];

  it("keeps every folder without filters", () => expect(filterFolders(folders, {})).toEqual(folders));
  it("keeps the folders created in the range", () => {
    expect(filterFolders(folders, toDateRange(new Date(2026, 9, 3), new Date(2026, 9, 3)))).toEqual([folders[1]]);
  });
  it.each([{ category: "image" }, { minSize: 1 }, { maxSize: 1 }])("finds no folder with %o", (filters) => {
    expect(filterFolders(folders, filters)).toEqual([]);
  });
});
