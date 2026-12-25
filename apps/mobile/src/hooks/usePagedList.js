import { useMemo } from "react";

// Utils
import { PagingUtils } from "@shared-utils/utils";

/**
 * Turns an infinite query into the props a FlatList or SectionList needs.
 *
 * @param {object} query  Result of an RTK Query useXxxInfiniteQuery hook
 * @param {string} key  Name of the array on each page
 * @returns {{ items: object[], loadMore: () => void }}
 */
export function usePagedList(query, key = "items") {
  const { data, isFetching, hasNextPage, fetchNextPage } = query;
  const items = useMemo(() => PagingUtils.flattenPages(data, key), [data, key]);

  function loadMore() {
    if (hasNextPage && !isFetching) fetchNextPage();
  }

  return { items, loadMore };
}
