import {
  ArrowDownAZ,
  ArrowDownWideNarrow,
  ArrowUpAZ,
  ArrowUpNarrowWide,
  CalendarArrowDown,
  CalendarArrowUp,
} from "lucide-react-native";

// `query` sorts on the server: with paging, only the server sees the whole folder
export const SORT_MODES = [
  { key: "date-desc", label: "Newest", Icon: CalendarArrowDown, query: { sortBy: "updatedAt", sortOrder: "desc" } },
  { key: "date-asc", label: "Oldest", Icon: CalendarArrowUp, query: { sortBy: "updatedAt", sortOrder: "asc" } },
  { key: "name-asc", label: "A–Z", Icon: ArrowDownAZ, query: { sortBy: "name", sortOrder: "asc" } },
  { key: "name-desc", label: "Z–A", Icon: ArrowUpAZ, query: { sortBy: "name", sortOrder: "desc" } },
  { key: "size-desc", label: "Largest", Icon: ArrowDownWideNarrow, query: { sortBy: "size", sortOrder: "desc" } },
  { key: "size-asc", label: "Smallest", Icon: ArrowUpNarrowWide, query: { sortBy: "size", sortOrder: "asc" } },
];

/** Sorts items read from the offline cache. */
export function sortItems(items, sortKey) {
  const sorted = [...items];
  switch (sortKey) {
    case "date-asc":
      return sorted.sort((a, b) => new Date(a.updatedAt ?? 0) - new Date(b.updatedAt ?? 0));
    case "name-asc":
      return sorted.sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
    case "name-desc":
      return sorted.sort((a, b) => (b.name ?? "").localeCompare(a.name ?? ""));
    // Folders have no size and stay in the order of their names, as on the server
    case "size-desc":
      return sorted.sort((a, b) => (b.size ?? 0) - (a.size ?? 0) || (a.name ?? "").localeCompare(b.name ?? ""));
    case "size-asc":
      return sorted.sort((a, b) => (a.size ?? 0) - (b.size ?? 0) || (a.name ?? "").localeCompare(b.name ?? ""));
    case "date-desc":
    default:
      return sorted.sort((a, b) => new Date(b.updatedAt ?? 0) - new Date(a.updatedAt ?? 0));
  }
}
