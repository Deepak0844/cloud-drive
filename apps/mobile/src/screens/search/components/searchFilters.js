// Server category enum (file.schema.js getFilesSchema).
export const FILE_CATEGORIES = [
  { key: "image", label: "Images" },
  { key: "video", label: "Videos" },
  { key: "audio", label: "Audio" },
  { key: "document", label: "Documents" },
  { key: "archive", label: "Archives" },
  { key: "other", label: "Other" },
];

export const DATE_PRESETS = [
  { key: "7d", label: "Last 7 days", days: 7 },
  { key: "30d", label: "Last 30 days", days: 30 },
  { key: "year", label: "This year", days: null },
];

/** `datePreset` of a range the user picked in the calendar. */
export const OWN_RANGE = "own";

export function presetToRange(presetKey) {
  const now = new Date();
  if (presetKey === "year") {
    return { startDate: new Date(now.getFullYear(), 0, 1).toISOString(), endDate: now.toISOString() };
  }
  const preset = DATE_PRESETS.find((p) => p.key === presetKey);
  if (!preset?.days) return {};
  return {
    startDate: new Date(now.getTime() - preset.days * 864e5).toISOString(),
    endDate: now.toISOString(),
  };
}

/**
 * Turns two picked days into the range the server expects, from the start of the first day to the end of the last, in
 * the time zone of the phone. One of them may be missing for a range that is open on that side.
 *
 * @param {Date|null} from
 * @param {Date|null} to
 * @returns {{ startDate?: string, endDate?: string } | null} null if the last day is before the first
 */
export function toDateRange(from, to) {
  const start = from && new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const end = to && new Date(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59, 999);
  if (start && end && end < start) return null;
  return { ...(start && { startDate: start.toISOString() }), ...(end && { endDate: end.toISOString() }) };
}

/**
 * GET /folders searches by name and tag only, so the date range is applied here. A folder has no file type and no
 * size: with one of these filters no folder matches, as on the web.
 *
 * @param {object[]} folders
 * @param {{ category?: string, minSize?: number, maxSize?: number, startDate?: string, endDate?: string }} filters
 * @returns {object[]}
 */
export function filterFolders(folders, { category, minSize, maxSize, startDate, endDate }) {
  if (category || minSize || maxSize) return [];
  return folders.filter(({ createdAt }) => {
    const created = new Date(createdAt);
    return (!startDate || created >= new Date(startDate)) && (!endDate || created <= new Date(endDate));
  });
}
