// Db
import itemsRepository from "@db/repositories/itemsRepository";

// Store
import { ErrorActions } from "@redux-slices/errorSlice";

// Pages already written. RTK Query keeps the same page object until that page is loaded again.
const _savedPages = new WeakSet();

/**
 * onQueryStarted handler that saves each newly loaded page for offline browsing.
 *
 * @param {(item: object) => object} toRow
 */
export function savePagesOffline(toRow) {
  return async (_arg, { queryFulfilled, dispatch }) => {
    let pages;
    try {
      ({ pages } = (await queryFulfilled).data);
    } catch {
      // query failed — already surfaced by the global ErrorHandler via customBaseQuery
      return;
    }
    try {
      const newPages = pages.filter((page) => !_savedPages.has(page));
      const rows = newPages.flatMap((page) => page.items.map(toRow));
      if (rows.length > 0) await itemsRepository.upsertItems(rows);
      newPages.forEach((page) => _savedPages.add(page));
    } catch {
      dispatch(ErrorActions.setError({ errorInfo: { message: "Failed to save files for offline use" } }));
    }
  };
}
