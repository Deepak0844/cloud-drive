import { useState } from "react";

// Lib
import haptics from "@lib/haptics";

const EMPTY = { isSelecting: false, items: {} };

/**
 * Multi-select state of a list of files and folders. Selecting an item starts the selection mode and deselecting the
 * last one ends it; `start` opens the mode with nothing selected.
 *
 * @returns {{ selected: { id: string, type: "file"|"folder" }[], isSelecting: boolean,
 *   isSelected: (id: string) => boolean, toggle: (item: object) => void, start: () => void, clear: () => void }}
 */
export function useItemSelection() {
  const [{ isSelecting, items }, setSelection] = useState(EMPTY);

  function toggle({ id, type }) {
    haptics.selection();
    setSelection((prev) => {
      const { [id]: existing, ...others } = prev.items;
      const next = existing ? others : { ...prev.items, [id]: { id, type: type === "folder" ? "folder" : "file" } };
      return { isSelecting: Object.keys(next).length > 0, items: next };
    });
  }

  return {
    selected: Object.values(items),
    isSelecting,
    isSelected: (id) => Boolean(items[id]),
    toggle,
    start: () => setSelection({ ...EMPTY, isSelecting: true }),
    clear: () => setSelection(EMPTY),
  };
}
